# Evidências RB-089 — Vercel Toolbar Off

## Intent

Badge no Chrome = **Vercel Toolbar** (Comments / floating menu), não “tuba”.

## Projeto `boopay`

| Campo | Antes | Depois |
| --- | --- | --- |
| `enablePreviewFeedback` | `null` (Default / on) | `false` (Off) |
| `enableProductionFeedback` | `null` (Default) | `false` (Off) |
| `VERCEL_PREVIEW_FEEDBACK_ENABLED` | ausente | `0` (prod/preview/dev) |

Fonte: [`project-settings.json`](./project-settings.json) (GET após PATCH + POST env).

## Repo

- Sem `@vercel/toolbar` em `web/package.json`.
- Script: `node scripts/vercel-disable-toolbar.mjs`
- HTML anônimo de produção: sem script `vercel.live`.

## Screenshot

[`landing-sem-toolbar.png`](./landing-sem-toolbar.png) — https://boopay.vercel.app/ (Chrome headless, 1280×800). Sem Vercel Toolbar / “versão tuba” no canto.

## Como conferir no Chrome

1. Abrir https://boopay.vercel.app/ (e um preview).
2. Sem extensão Vercel: toolbar não deve injetar.
3. Com extensão: se ainda aparecer, Preferences → Start Hidden / Disable for Session, ou desinstalar a extensão — o projeto já está Off.
