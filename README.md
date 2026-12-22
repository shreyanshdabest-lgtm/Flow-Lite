# FlowLite

FlowLite is a lightweight, local-first visual workflow automation platform. Connect triggers, actions, logic branches, schedules, and manifest-validated plugins without cloud subscriptions or complex infrastructure.

## Runtime Architecture

In this container environment (Node.js 22 with built-in `node:sqlite`, Python 3.11 without `pip`), FlowLite runs as a unified, zero-external-service full-stack application on port `3000`:

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4 (dark & light themes), `@xyflow/react` visual workflow builder, Zustand state management, React Router navigation, Recharts activity chart, and Lucide icons.
- **Backend & Automation Engine**: Express + WebSocket (`ws`) server (`server.ts`), persistent SQLite database (`node:sqlite` at `./data/flowlite.db`), dependency-order async execution engine (`backend/engine.ts`), persistent cron/interval scheduler (`backend/scheduler.ts`), encrypted credential vault (`backend/security.ts`), and manifest-validated plugin loader (`backend/plugins.ts`).

> **Note**: If you prefer deploying the backend separately as Python FastAPI + APScheduler, the REST & WebSocket contract documented in the in-app **Documentation** page is fully decoupled from the React frontend.

## Features

- **Visual Workflow Builder**: Drag-and-drop canvas, searchable node palette (Triggers, Actions, Logic, Utilities, Plugins), named branching handles, inline editing, undo/redo, auto-save, JSON export, validation, and live WebSocket execution overlay.
- **Real Execution Engine**: Topological sorting, conditional branching (`If / Else`, `Switch`), skipped branch propagation, retries, timeouts, cancellation, and structured redacted JSON logs.
- **Safe Expression Evaluator**: Custom recursive-descent parser in `shared/safeExpression.ts` (zero `eval()` or `new Function()`), blocking prototype traversal.
- **Persistent Scheduler**: Once, every minute, hourly, daily, weekly, and custom 5-field cron expressions stored in SQLite with timezone support.
- **Integrations**: Local Filesystem (sandboxed to `./data/workspace`), HTTP/REST API, Webhooks (`/api/webhooks/:workflowId`), Email SMTP, Discord Webhook, Telegram Bot API, and GitHub API.
- **Plugin Marketplace**: Manifest-validated plugins (`plugins/example-plugin/manifest.json`) requiring explicit user permission consent before enabling.
- **8 Working Templates**: Organize Downloads, Monitor Website, Discord File Alert, Backup Workspace File, Batch Rename Files, Periodic API Check, Scheduled Daily Reminder, and Monitor GitHub Repository.

## Scripts

```bash
npm run dev     # Start full-stack dev server (Express + WebSocket + Vite) on port 3000
npm run build   # Build production frontend bundle to dist/
npm test        # Run automated unit tests via Node's built-in test runner
npm run lint    # Type-check with TypeScript
```

## Environment Variables

See `.env.example` for optional configuration (`FLOWLITE_DB_PATH`, `FLOWLITE_WORKSPACE_DIR`, `FLOWLITE_SECRET_KEY`, `FLOWLITE_ALLOWED_ORIGINS`, `FLOWLITE_WEBHOOK_SECRET`).

## License

MIT License — see [LICENSE](./LICENSE).
