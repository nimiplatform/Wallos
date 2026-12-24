# Wallos — Open-Source Subscription Tracker

Wallos is the full upstream PHP + SQLite3 personal subscription and recurring bill tracker packaged locally for your PC. Manage subscriptions, multi-currency conversions, categories, household members, payment methods, renewal calendars, statistics, and backups against a real local SQLite database (`wallos.db`) owned by your Nimi Desktop profile — no cloud server or external account required.

## First Steps

1. **Open your subscription workspace immediately** — On first launch, Wallos initializes its SQLite database through upstream Wallos migrations, creates a local single-user profile (`login_disabled = 1`), and opens directly into your tracker with zero sign-in wall. You can re-enable password login or 2FA at any time in **Admin** and **Profile**.
2. **Add your recurring subscriptions** — Click **New subscription** to record price, currency, billing cycle (`Daily`, `Weekly`, `Monthly`, `Yearly`, or `One-time`), renewal date, category, payment method, household payer, notes, and custom logos.
3. **Inspect your Calendar and Stats** — Switch to **Calendar** to view upcoming renewals by month and export `.ics` schedules, or open **Stats** to review monthly/yearly spending breakdowns, payment method totals, and budget usage.
4. **Customize currencies, categories & backups** — Open **Settings** to configure currencies, exchange rates, display options, and themes, or export and restore full SQLite + logo backups from **Admin** and **Profile**.

## Optional Subscription Copilot (Nimi Runtime)

Click the floating **Subscription Copilot** button (or press `Alt+S`) whenever you want on-demand AI auditing or ezBookkeeping ledger handoff routed through your connected Nimi PC:

- **AI Subscription Auditor (`auditor` slot)** — Reads your live active and inactive subscriptions directly from Wallos's local SQLite database to flag overlapping services, unused spend, and annual-billing savings opportunities without configuring an upstream OpenAI or Ollama API key.
- **Record Renewals in ezBookkeeping** — Pick any live subscription from your Wallos SQLite database, verify the payment date, and record a reviewed expense directly into a connected ezBookkeeping ledger over Nimi's `io.github.nimiplatform.ezbookkeeping.ledger.v1` integration (`ledger.record_transaction`).

If Nimi is not connected or the `auditor` slot is not configured yet, requesting AI generation opens Nimi Center to guide setup while leaving all local Wallos data untouched.

## Cross-App Subscriptions Integration

When connected to Nimi Runtime, Wallos registers the local integration provider `io.github.nimiplatform.wallos.subscriptions.v1` (**Wallos subscriptions on this PC**) backed directly by Wallos's live SQLite database. Permitted Nimi Apps can invoke:

- `subscriptions.list_upcoming` — Read upcoming active subscriptions, renewal dates, currencies, and normalized main-currency totals within a requested day window.

Operations are granted individually in Nimi Home, never replayed automatically, and Wallos unregisters automatically whenever your session disconnects or is revoked.

## Data & Privacy

- All subscriptions, currencies, exchange rates, categories, payment methods, household members, settings, uploaded logos, and PHP sessions are stored locally inside your Nimi Host profile under `wallos-data/db/wallos.db`, `wallos-data/images/uploads/logos/`, and `wallos-data/sessions/`.
- Wallos's embedded PHP server binds exclusively to `127.0.0.1` and requires a per-process host secret header from the supervising Electron host.
- Only the live subscription summary and prompt you explicitly submit inside **Subscription Copilot** are sent to your configured Nimi Runtime model.

## Limitations

- Wallos runs as a native desktop Nimi App with an embedded PHP 8.5 + SQLite3 runtime and is not published as a browser-only hosted Web app.
- Optional upstream integrations that talk to external services (Fixer exchange-rate API, SMTP/Telegram/Discord/ntfy/Gotify/Pushover/webhook notifications, OIDC SSO, and remote logo search) are inactive by default unless you configure them inside Wallos Settings or Admin.

## Help & Upstream Project

- [Nimi fork](https://github.com/nimiplatform/Wallos) · [Report an issue](https://github.com/nimiplatform/nimi/issues)
- Upstream Wallos project (GPL-3.0): https://github.com/ellite/Wallos
