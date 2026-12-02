#!/usr/bin/env python3
"""control-boopay — launch, doctor, drive, and clean disposable Boopay verify runs.

Usage (from repo root):
  python .cursor/skills/verify-boopay/helpers/control_boopay.py launch
  python .cursor/skills/verify-boopay/helpers/control_boopay.py doctor
  python .cursor/skills/verify-boopay/helpers/control_boopay.py browser goto --url http://127.0.0.1:3000
  python .cursor/skills/verify-boopay/helpers/control_boopay.py browser click --css ".intent-card" --nth 0
  python .cursor/skills/verify-boopay/helpers/control_boopay.py browser wait --css ".kit-card" --timeout 20000
  python .cursor/skills/verify-boopay/helpers/control_boopay.py browser screenshot --path <file>
  python .cursor/skills/verify-boopay/helpers/control_boopay.py browser aria --path <file>
  python .cursor/skills/verify-boopay/helpers/control_boopay.py api get --path /health
  python .cursor/skills/verify-boopay/helpers/control_boopay.py stop
"""

from __future__ import annotations

import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[4]
ART_ROOT = REPO / ".test-artifacts" / "verify-boopay"
# Next.js 16 blocks cross-origin HMR for 127.0.0.1 when the dev server
# advertises localhost; chat/fetch then stalls. Prefer localhost for web.
DEFAULT_API = "http://127.0.0.1:3333"
DEFAULT_WEB = "http://localhost:3000"


def run_id() -> str:
    return os.environ.get("BOOPAY_VERIFY_RUN_ID") or "default"


def run_dir(rid: str | None = None) -> Path:
    path = ART_ROOT / (rid or run_id())
    path.mkdir(parents=True, exist_ok=True)
    (path / "evidence").mkdir(parents=True, exist_ok=True)
    return path


def meta_path(rid: str | None = None) -> Path:
    return run_dir(rid) / "instance.json"


def load_meta(rid: str | None = None) -> dict:
    path = meta_path(rid)
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def save_meta(data: dict, rid: str | None = None) -> None:
    meta_path(rid).write_text(json.dumps(data, indent=2), encoding="utf-8")


def http_get(url: str, timeout: float = 3.0) -> tuple[int, str]:
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            return resp.status, body
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        return exc.code, body
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(f"request_failed:{url}:{exc}") from exc


def wait_url(url: str, timeout: float = 45.0) -> None:
    deadline = time.time() + timeout
    last = ""
    while time.time() < deadline:
        try:
            status, body = http_get(url, timeout=2.0)
            if status < 500:
                return
            last = f"status={status}"
        except Exception as exc:  # noqa: BLE001
            last = str(exc)
        time.sleep(0.4)
    raise RuntimeError(f"timeout_waiting:{url}:{last}")


def pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        if os.name == "nt":
            out = subprocess.check_output(
                ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
                text=True,
                stderr=subprocess.DEVNULL,
            )
            return str(pid) in out
        os.kill(pid, 0)
        return True
    except Exception:  # noqa: BLE001
        return False


def kill_pid(pid: int) -> None:
    if not pid_alive(pid):
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        time.sleep(0.5)
        if pid_alive(pid):
            os.kill(pid, signal.SIGKILL)


def cmd_launch(_: argparse.Namespace) -> int:
    rid = run_id()
    meta = load_meta(rid)
    if meta.get("api_pid") and pid_alive(int(meta["api_pid"])):
        print(json.dumps({"ok": False, "error": "already_running", "runId": rid, **meta}))
        return 2

    api_port = int(os.environ.get("BOOPAY_VERIFY_API_PORT", "3333"))
    web_port = int(os.environ.get("BOOPAY_VERIFY_WEB_PORT", "3000"))
    api_url = f"http://127.0.0.1:{api_port}"
    web_url = f"http://localhost:{web_port}"

    # Refuse to steal a foreign listener on the verify ports.
    for label, url in (("api", f"{api_url}/health"), ("web", web_url)):
        try:
            status, _ = http_get(url, timeout=1.5)
            if status < 500 and not (meta.get("api_pid") and pid_alive(int(meta.get("api_pid", 0)))):
                print(
                    json.dumps(
                        {
                            "ok": False,
                            "error": "port_owned_by_foreign_process",
                            "surface": label,
                            "url": url,
                            "hint": "Stop the foreign instance or set BOOPAY_VERIFY_API_PORT / BOOPAY_VERIFY_WEB_PORT",
                        }
                    )
                )
                return 3
        except Exception:  # noqa: BLE001
            pass

    db_file = run_dir(rid) / "verify.db"
    if db_file.exists():
        db_file.unlink()
    db_file.write_bytes(b"")
    db_url = "file:" + str(db_file).replace("\\", "/")

    env = os.environ.copy()
    env["DATABASE_URL"] = db_url
    env.setdefault("BOOPAY_ADMIN_TOKEN", "a" * 40)
    env.setdefault("BOOPAY_CREDENTIAL_KEY", "ab" * 32)  # 64 hex chars = 32 bytes
    env["PORT"] = str(api_port)
    env["BOOPAY_API_URL"] = api_url
    # Chat has a deterministic Groq guardrail when GROQ_API_KEY is absent.

    npx_bin = "npx.cmd" if os.name == "nt" else "npx"
    migrate = subprocess.run(
        [npx_bin, "prisma", "migrate", "deploy"],
        cwd=str(REPO),
        env=env,
        capture_output=True,
        text=True,
    )
    if migrate.returncode != 0:
        print(json.dumps({"ok": False, "error": "migrate_failed", "stderr": migrate.stderr[-2000:]}))
        return 4

    npx = "npx.cmd" if os.name == "nt" else "npx"
    npm = "npm.cmd" if os.name == "nt" else "npm"
    log_dir = run_dir(rid)
    api_log = open(log_dir / "api.log", "w", encoding="utf-8")
    web_log = open(log_dir / "web.log", "w", encoding="utf-8")

    api_proc = subprocess.Popen(
        [npx, "tsx", "src/server.ts"],
        cwd=str(REPO),
        env=env,
        stdout=api_log,
        stderr=subprocess.STDOUT,
        shell=False,
    )
    web_env = env.copy()
    web_proc = subprocess.Popen(
        [npm, "--prefix", "web", "run", "dev", "--", "-p", str(web_port)],
        cwd=str(REPO),
        env=web_env,
        stdout=web_log,
        stderr=subprocess.STDOUT,
        shell=False,
    )

    try:
        wait_url(f"{api_url}/health", 45)
        wait_url(web_url, 60)
        # Ready means usable: session endpoint returns a conversationId.
        status, body = http_get(f"{api_url}/api/session")
        sess = json.loads(body)
        if status != 200 or not sess.get("conversationId"):
            raise RuntimeError("session_not_ready")
    except Exception as exc:  # noqa: BLE001
        kill_pid(api_proc.pid)
        kill_pid(web_proc.pid)
        print(json.dumps({"ok": False, "error": "launch_not_ready", "detail": str(exc)}))
        return 5

    data = {
        "ok": True,
        "runId": rid,
        "apiPid": api_proc.pid,
        "webPid": web_proc.pid,
        "apiUrl": api_url,
        "webUrl": web_url,
        "databaseUrl": db_url,
        "evidenceDir": str(run_dir(rid) / "evidence"),
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    # Keep snake aliases for doctor compatibility.
    data["api_pid"] = api_proc.pid
    data["web_pid"] = web_proc.pid
    save_meta(data, rid)
    print(json.dumps(data))
    return 0


def cmd_doctor(_: argparse.Namespace) -> int:
    rid = run_id()
    meta = load_meta(rid)
    if not meta:
        print(json.dumps({"ok": False, "error": "no_instance_meta", "runId": rid}))
        return 1
    api_pid = int(meta.get("api_pid") or meta.get("apiPid") or 0)
    web_pid = int(meta.get("web_pid") or meta.get("webPid") or 0)
    api_url = meta.get("apiUrl") or DEFAULT_API
    web_url = meta.get("webUrl") or DEFAULT_WEB
    issues: list[str] = []
    if not pid_alive(api_pid):
        issues.append("api_pid_dead")
    if not pid_alive(web_pid):
        issues.append("web_pid_dead")
    try:
        status, body = http_get(f"{api_url}/health")
        if status != 200 or '"status":"ok"' not in body.replace(" ", ""):
            issues.append("api_health_bad")
    except Exception as exc:  # noqa: BLE001
        issues.append(f"api_health_error:{exc}")
    try:
        status, body = http_get(f"{api_url}/api/session")
        sess = json.loads(body)
        if status != 200 or not sess.get("conversationId"):
            issues.append("session_unusable")
    except Exception as exc:  # noqa: BLE001
        issues.append(f"session_error:{exc}")
    try:
        status, _ = http_get(web_url)
        if status >= 500:
            issues.append("web_unhealthy")
    except Exception as exc:  # noqa: BLE001
        issues.append(f"web_error:{exc}")

    result = {
        "ok": not issues,
        "runId": rid,
        "apiPid": api_pid,
        "webPid": web_pid,
        "apiUrl": api_url,
        "webUrl": web_url,
        "databaseUrl": meta.get("databaseUrl"),
        "evidenceDir": meta.get("evidenceDir"),
        "issues": issues,
    }
    print(json.dumps(result))
    return 0 if result["ok"] else 1


def browser_meta_path(rid: str | None = None) -> Path:
    return run_dir(rid) / "browser.json"


def cmd_stop(_: argparse.Namespace) -> int:
    rid = run_id()
    meta = load_meta(rid)
    bmeta = {}
    bpath = browser_meta_path(rid)
    if bpath.exists():
        bmeta = json.loads(bpath.read_text(encoding="utf-8"))
    if not meta and not bmeta:
        print(json.dumps({"ok": True, "note": "nothing_to_stop", "runId": rid}))
        return 0
    for key in ("api_pid", "apiPid", "web_pid", "webPid"):
        if meta.get(key):
            kill_pid(int(meta[key]))
    if bmeta.get("serverPid"):
        kill_pid(int(bmeta["serverPid"]))
    if bpath.exists():
        bpath.unlink()
    # Keep evidence/; drop only process bookkeeping that would confuse doctor.
    if meta:
        meta["stoppedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        meta["api_pid"] = 0
        meta["web_pid"] = 0
        meta["apiPid"] = 0
        meta["webPid"] = 0
        save_meta(meta, rid)
    print(json.dumps({"ok": True, "runId": rid, "evidenceDir": (meta or {}).get("evidenceDir")}))
    return 0


def cmd_api(args: argparse.Namespace) -> int:
    meta = load_meta()
    base = meta.get("apiUrl") or DEFAULT_API
    url = base.rstrip("/") + args.path
    if args.method.upper() == "GET":
        status, body = http_get(url)
    else:
        data = None if args.body is None else args.body.encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            method=args.method.upper(),
            headers={"Content-Type": "application/json"} if data is not None else {},
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            status = resp.status
            body = resp.read().decode("utf-8", errors="replace")
    print(json.dumps({"status": status, "body": body}))
    return 0 if status < 400 else 1


def ensure_browser():
    """Connect to a persistent Chromium server so separate CLI invocations share one page."""
    from playwright.sync_api import sync_playwright

    rid = run_id()
    bpath = browser_meta_path(rid)
    pw = sync_playwright().start()
    if bpath.exists():
        info = json.loads(bpath.read_text(encoding="utf-8"))
        try:
            browser = pw.chromium.connect(info["wsEndpoint"])
            contexts = browser.contexts
            if contexts and contexts[0].pages:
                return pw, browser, contexts[0].pages[0]
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            return pw, browser, context.new_page()
        except Exception:  # noqa: BLE001
            if info.get("serverPid"):
                kill_pid(int(info["serverPid"]))
            bpath.unlink(missing_ok=True)

    server = pw.chromium.launch_server(headless=True)
    # launch_server returns a BrowserServer with ws_endpoint
    ws = server.ws_endpoint
    browser = pw.chromium.connect(ws)
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    # Best-effort pid capture is OS-specific; store endpoint for reconnect.
    bpath.write_text(
        json.dumps({"wsEndpoint": ws, "serverPid": getattr(server, "process", None) and getattr(server.process, "pid", None)}),
        encoding="utf-8",
    )
    # Keep server object alive via module never GC in this process; other processes reconnect by ws.
    # Detach: do not stop server on this process exit.
    try:
        server.process  # noqa: B018 — attribute probe
    except Exception:  # noqa: BLE001
        pass
    # Prevent Playwright from closing the server when this short-lived CLI exits by
    # not calling server.close(); the OS keeps the child until stop kills it.
    os.environ["BOOPAY_VERIFY_BROWSER_WS"] = ws
    return pw, browser, page


def cmd_browser(args: argparse.Namespace) -> int:
    meta = load_meta()
    web_url = meta.get("webUrl") or DEFAULT_WEB
    pw, browser, page = ensure_browser()
    action = args.browser_action
    try:
        if action == "goto":
            page.goto(args.url or web_url, wait_until="domcontentloaded")
            page.wait_for_selector(".intent-card, .kit-card, .checkout-steps, .tracking-events", timeout=20000)
            print(json.dumps({"ok": True, "url": page.url, "title": page.title()}))
            return 0
        if action == "click":
            loc = page.locator(args.css)
            if args.has_text:
                loc = page.locator(args.css, has_text=args.has_text)
            if args.nth is not None:
                loc = loc.nth(args.nth)
            loc.click(timeout=args.timeout)
            print(json.dumps({"ok": True, "clicked": args.css, "nth": args.nth, "hasText": args.has_text}))
            return 0
        if action == "fill":
            page.locator(args.css).fill(args.value, timeout=args.timeout)
            print(json.dumps({"ok": True, "filled": args.css}))
            return 0
        if action == "check":
            page.locator(args.css).check(timeout=args.timeout)
            print(json.dumps({"ok": True, "checked": args.css}))
            return 0
        if action == "wait":
            page.wait_for_selector(args.css, timeout=args.timeout)
            count = page.locator(args.css).count()
            print(json.dumps({"ok": True, "css": args.css, "count": count}))
            return 0
        if action == "count":
            count = page.locator(args.css).count()
            print(json.dumps({"ok": True, "css": args.css, "count": count}))
            return 0
        if action == "press":
            page.keyboard.press(args.key)
            print(json.dumps({"ok": True, "key": args.key}))
            return 0
        if action == "screenshot":
            path = Path(args.path)
            path.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(path), full_page=True)
            print(json.dumps({"ok": True, "path": str(path.resolve())}))
            return 0
        if action == "aria":
            path = Path(args.path)
            path.parent.mkdir(parents=True, exist_ok=True)
            snapshot = page.locator("body").aria_snapshot()
            path.write_text(snapshot, encoding="utf-8")
            print(json.dumps({"ok": True, "path": str(path.resolve()), "chars": len(snapshot)}))
            return 0
        if action == "text":
            text = page.locator(args.css).inner_text(timeout=args.timeout)
            print(json.dumps({"ok": True, "css": args.css, "text": text}))
            return 0
        print(json.dumps({"ok": False, "error": f"unknown_browser_action:{action}"}))
        return 1
    finally:
        # Do NOT browser.close() — that tears down the shared launch_server.
        # Dropping the driver leaves the daemon's Chromium and pages intact.
        try:
            pw.stop()
        except Exception:  # noqa: BLE001
            pass


def cmd_drive_feature(args: argparse.Namespace) -> int:
    """Run one mapped feature recipe in a single Playwright process (authoritative proof path)."""
    meta = load_meta()
    if not meta:
        print(json.dumps({"ok": False, "error": "no_instance_meta"}))
        return 1
    web_url = meta.get("webUrl") or DEFAULT_WEB
    evidence = Path(meta["evidenceDir"]) / args.feature
    evidence.mkdir(parents=True, exist_ok=True)

    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        if args.feature == "add-kit-to-bag":
            page.goto(web_url, wait_until="domcontentloaded")
            page.wait_for_selector(".intent-card", timeout=20000)
            assert page.locator(".intent-card").count() == 4
            page.locator(".intent-card").nth(1).click()
            page.wait_for_selector(".kit-card", timeout=25000)
            page.locator(".kit-card .button-primary").first.click()
            page.wait_for_selector(".kit-lines .kit-line", timeout=15000)
            lines = page.locator(".kit-lines .kit-line").count()
            assert lines >= 1, f"expected bag lines, got {lines}"
            page.screenshot(path=str(evidence / "bag.png"), full_page=True)
            (evidence / "bag.aria.txt").write_text(page.locator("body").aria_snapshot(), encoding="utf-8")
            print(json.dumps({"ok": True, "feature": args.feature, "bagLines": lines, "evidence": str(evidence)}))
            browser.close()
            return 0
        if args.feature == "welcome-intents":
            page.goto(web_url, wait_until="domcontentloaded")
            page.wait_for_selector(".intent-card", timeout=20000)
            assert page.locator(".brand-plate img").count() >= 1
            assert page.locator(".intent-card").count() == 4
            page.screenshot(path=str(evidence / "welcome.png"), full_page=True)
            (evidence / "welcome.aria.txt").write_text(page.locator("body").aria_snapshot(), encoding="utf-8")
            print(json.dumps({"ok": True, "feature": args.feature, "evidence": str(evidence)}))
            browser.close()
            return 0
        print(json.dumps({"ok": False, "error": f"unknown_feature:{args.feature}"}))
        browser.close()
        return 1


def cmd_browser_start(_: argparse.Namespace) -> int:
    """Start a detached Chromium server so later `browser` commands share one page."""
    rid = run_id()
    bpath = browser_meta_path(rid)
    if bpath.exists():
        info = json.loads(bpath.read_text(encoding="utf-8"))
        if info.get("serverPid") and pid_alive(int(info["serverPid"])):
            print(json.dumps({"ok": True, "already": True, **info}))
            return 0

    daemon = REPO / ".cursor" / "skills" / "verify-boopay" / "helpers" / "browser_daemon.py"
    log = open(run_dir(rid) / "browser-daemon.log", "w", encoding="utf-8")
    creationflags = 0
    if os.name == "nt":
        creationflags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS  # type: ignore[attr-defined]
    proc = subprocess.Popen(
        [sys.executable, str(daemon), str(bpath)],
        cwd=str(REPO),
        stdout=log,
        stderr=subprocess.STDOUT,
        creationflags=creationflags,
        start_new_session=(os.name != "nt"),
    )
    deadline = time.time() + 30
    while time.time() < deadline:
        if bpath.exists():
            info = json.loads(bpath.read_text(encoding="utf-8"))
            if info.get("wsEndpoint"):
                info["serverPid"] = info.get("serverPid") or proc.pid
                bpath.write_text(json.dumps(info), encoding="utf-8")
                print(json.dumps({"ok": True, **info}))
                return 0
        time.sleep(0.2)
    print(json.dumps({"ok": False, "error": "browser_daemon_timeout", "pid": proc.pid}))
    return 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="control-boopay")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("launch")
    sub.add_parser("doctor")
    sub.add_parser("stop")
    sub.add_parser("browser-start")

    api = sub.add_parser("api")
    api.add_argument("--method", default="GET")
    api.add_argument("--path", required=True)
    api.add_argument("--body", default=None)

    drive = sub.add_parser("drive-feature")
    drive.add_argument("feature", choices=["add-kit-to-bag", "welcome-intents"])

    browser = sub.add_parser("browser")
    browser.add_argument(
        "browser_action",
        choices=["goto", "click", "fill", "check", "wait", "count", "press", "screenshot", "aria", "text"],
    )
    browser.add_argument("--url")
    browser.add_argument("--css")
    browser.add_argument("--nth", type=int)
    browser.add_argument("--has-text")
    browser.add_argument("--value")
    browser.add_argument("--key")
    browser.add_argument("--path")
    browser.add_argument("--timeout", type=int, default=15000)
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.cmd == "launch":
        return cmd_launch(args)
    if args.cmd == "doctor":
        return cmd_doctor(args)
    if args.cmd == "stop":
        return cmd_stop(args)
    if args.cmd == "browser-start":
        return cmd_browser_start(args)
    if args.cmd == "api":
        return cmd_api(args)
    if args.cmd == "browser":
        return cmd_browser(args)
    if args.cmd == "drive-feature":
        return cmd_drive_feature(args)
    return 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)}))
        raise SystemExit(1)
