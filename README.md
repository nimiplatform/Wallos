> **Independent Nimi adaptation** of [ellite/Wallos](https://github.com/ellite/Wallos)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# Wallos (Nimi Native Desktop App)

Real upstream [Wallos](https://github.com/ellite/Wallos) (`v6.2.0`, PHP 8.3+ + SQLite3) packaged as a local-first Nimi `native` Electron App.

## Architecture

- **`upstream-wallos/`**: Unmodified upstream Wallos PHP + SQLite3 application (`b0267137`).
- **`src-electron/`**: Supervising Electron host (`main.ts`, `preload.cts`), embedded loopback PHP + SQLite3 runtime manager (`backend.ts`), host-key-gated PHP router & first-boot initializer (`wallos-router.php`, `wallos-bootstrap.php`), and Nimi `integration.provide` companion (`subscriptions-companion.ts` providing `io.github.nimiplatform.wallos.subscriptions.v1`).
- **`src-nimi/`**: Non-intrusive `<nimi-shell>` sibling bootstrap (`shell-bootstrap.ts`) and on-demand **Subscription Copilot** modal (`overlay.ts`, `subscription-copilot.ts`) providing:
  - AI Subscription Auditor (`auditor` slot via `text.generate`) grounded in live SQLite subscriptions
  - Cross-app `ezBookkeeping` expense recording (`io.github.nimiplatform.ezbookkeeping.ledger.v1` / `ledger.record_transaction`) with strict fail-closed `preferredTargetRef` binding
- **Isolated OS Storage**: Mutable Wallos data (`db/wallos.db`, `images/uploads/logos/`, `.tmp/`, `sessions/`, `php.ini`) lives inside Electron `userData/wallos-data/` scoped to the Nimi host profile.

## Development & Verification

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm run build:electron
pnpm run test:app
pnpm exec nimi-app check
```

## License

GNU General Public License v3.0 or later (`GPL-3.0-or-later`). See [LICENSE](LICENSE).
