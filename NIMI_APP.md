# Wallos

Track recurring subscriptions, multi-currency bills, renewal dates, and 12-month cashflow projections—completely local-first with zero account wall.

## What you can do today

- **Manage subscriptions right away**: Open directly into a realistic starter portfolio covering streaming, cloud storage, productivity, gym, domain renewals, and lifetime purchases—or add, edit, pause/reactivate, and delete your own subscriptions immediately.
- **Normalize cycles and currencies**: Compare daily, weekly, monthly, quarterly, and yearly subscriptions in your preferred main currency (`USD`, `EUR`, `GBP`, `JPY`, and more) with editable exchange rates and optional monthly-equivalent pricing.
- **Inspect your Renewal Calendar**: Browse any month to see exact renewal dates (preserving Wallos end-of-month billing-day clamping), per-day and per-month totals due, and export recurring schedules to `.ics` iCalendar files.
- **Review Spending Analytics**: Explore active cost per month/year/day, category, payment method, and household member splits, currency exposure, and a 12-month projected cashflow chart highlighting peak renewal months.
- **Use Nimi AI on demand**:
  - **AI Subscription Auditor**: Open the auditor drawer to analyze active subscriptions for overlapping services, annual-billing savings, and unused spend, or describe a new subscription in plain language to generate a structured draft ready to save in one click.
- **Record renewals in ezBookkeeping**: Click **Record in ezBookkeeping** on any subscription to send a reviewed expense entry directly to a running ezBookkeeping ledger through Nimi local app integration.

## Setup and sign-in

- No sign-in or Nimi PC connection is required to track subscriptions, switch currencies, browse the calendar, inspect analytics, or export/import JSON, CSV, or `.ics` backups.
- Connecting to Nimi PC is requested only on demand when you run the **AI Subscription Auditor** (`auditor` text slot) or click **Record in ezBookkeeping**. Model configuration is managed in Nimi Center, and cross-app integration permissions are managed under Nimi Home Integrations.

## Data and storage

- Subscriptions, household members, categories, payment methods, exchange rates, monthly budget, and display preferences are stored locally in your browser's `localStorage` so your tracker stays private and available offline.
- No third-party analytics, telemetry, external Fixer API keys, or self-hosted PHP/SQLite servers are required.
- When you run an AI audit or quick-add parse, only the subscription details or text you submit are sent through your chosen Nimi Runtime model.

## Limits and help

- Built-in exchange rates are editable locally for offline reliability; live external FX polling is not bundled.
- Recording to ezBookkeeping requires ezBookkeeping to be open in Nimi with integration permission granted.
- Adapted from the GPL-3.0-licensed [Wallos](https://github.com/ellite/Wallos) project by Henrique (`ellite`) and contributors. Report Nimi adaptation issues at [nimiplatform/wallos](https://github.com/nimiplatform/wallos/issues).
