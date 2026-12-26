# KDJ Lighthouse

A personal dashboard for stocks, expenses, schedules, and notes — all in one place.

**[kdj-lighthouse.pages.dev](https://kdj-lighthouse.pages.dev)**

This is a personal project. It is not a public service, and the data behind it is private.

## Features

- **Home** — weather, calendar, upcoming events, and portfolio trends
- **Stocks** — holdings, current vs. target weights, returns, exchange rates, reports, and transaction history
- **Assets** — net worth tracking, savings goals, and long-term projections
- **Schedule** — calendar and kanban views with drag-and-drop
- **Expenses** — monthly budget tracking with category breakdowns
- **Notes** — a Notion-style block editor for journals, work logs, and project notes
- **Admin** — usage stats, health checks, change history, and point-in-time restore

Everything supports dark/light themes and works on mobile.

## Tech Stack

- **Frontend** — vanilla HTML/CSS/JS, no framework, hand-rolled SVG charts
- **Backend** — Cloudflare Pages with a Worker handling the API and auth
- **Database** — Cloudflare D1 (SQLite)
- **Auth** — WebAuthn passkeys, implemented directly in the Worker. No passwords.

## How It Works

Pushing to `main` deploys automatically via Cloudflare Pages. Server source code lives in `src/worker/` and is bundled with esbuild (`npm run build`) into `public/_worker.js`, which serves both static assets and the API. The build output directory is `public`, and the D1 binding (`DB`) and secrets are managed in the Cloudflare project settings — nothing sensitive lives in this repo.

Every write is recorded as a snapshot in a history table, so any change can be rolled back from the admin page.

## Development

```bash
npm run build   # bundle src/worker/ -> public/_worker.js
npm test        # build + run all tests
npm run dev     # build + local dev server (wrangler pages dev public)
npm run deploy  # build + deploy to Cloudflare Pages
```

## License

Personal project. No license is granted.
