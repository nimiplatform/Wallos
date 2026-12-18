# Wallos (Nimi App)

Local-first personal subscription and recurring bill tracker adapted from [ellite/Wallos](https://github.com/ellite/Wallos) (upstream baseline `v6.2.0`, commit `b026713`, licensed under GPL-3.0 — see `LICENSE.md`).

## Overview

This Nimi adaptation replaces the upstream PHP/NGINX/Docker/SQLite server stack with a local-first React + TypeScript + Vite + Tailwind v4 client (`managed-web` + `web` carriers, `access_mode: guest-preview`, port `4443`) while preserving Wallos's visual language, billing-cycle normalization, end-of-month renewal schedule clamping, multi-currency conversion, renewal calendar, 12-month spending projection, and AI subscription auditing workflow.

## Nimi Capabilities

- **On-demand AI Subscription Auditor** (`ai_slots`: `auditor` / `text.generate`): analyzes active subscriptions for overlaps, unused spend, and annual-billing savings, and parses natural-language subscription descriptions into structured drafts.
- **Cross-app `integration.consume`**: sends individual subscription renewals directly to `ezBookkeeping` via `io.github.nimiplatform.ezbookkeeping.ledger.v1` (`ledger.record_transaction`).
- **Non-intrusive shell**: `<nimi-shell>` mounts as an empty sibling of `#root` with zero permanent Nimi chrome and no startup runtime prompts. Local `localStorage` data is preserved across transient disconnects.

## Development Commands

```bash
pnpm install
pnpm run sync
pnpm run test:app
pnpm run build
pnpm run build:web
pnpm run check
pnpm run pack
```
