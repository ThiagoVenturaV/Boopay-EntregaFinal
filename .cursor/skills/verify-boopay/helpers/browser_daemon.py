#!/usr/bin/env python3
"""Hold a Playwright Chromium launch_server open for control_boopay browser commands."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: browser_daemon.py <browser.json>", file=sys.stderr)
        return 2
    out = Path(sys.argv[1])
    out.parent.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        server = p.chromium.launch_server(headless=True)
        browser = p.chromium.connect(server.ws_endpoint)
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()
        payload = {
            "wsEndpoint": server.ws_endpoint,
            "serverPid": None,
            "ready": True,
        }
        # Prefer OS pid of this daemon; stop kills it and the server child.
        payload["serverPid"] = __import__("os").getpid()
        out.write_text(json.dumps(payload), encoding="utf-8")
        # Keep page referenced so the context stays warm.
        _ = page
        while True:
            time.sleep(3600)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
