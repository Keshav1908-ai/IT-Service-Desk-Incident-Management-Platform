# Relay Service Desk — IT Service Desk & Incident Management Platform

Relay is an enterprise-style IT Service Management (ITSM) platform. Employees use it to report incidents and request IT support. Support engineers, team leads and administrators use it to run the whole incident lifecycle: intake, prioritisation, assignment, investigation, SLA tracking, escalation, resolution, closure and reporting.

It runs entirely on a local machine. You need **Python, Node.js and MySQL**. You do not need Docker, a cloud account or any paid service.

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4, shadcn/ui-style components on Radix primitives, Framer Motion, Recharts, Lucide icons, React Router, TanStack Query, React Hook Form, Zod |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2 ORM, Pydantic v2, JWT (PyJWT), bcrypt, WebSockets |
| Database | MySQL 8 (utf8mb4), Alembic migrations |
| Background work | Scheduler for SLA monitoring and escalation, embedded in the API process or run standalone |
| Quality | Pytest (unit and integration), Vitest (frontend unit), Playwright (end-to-end) |

---

## Table of contents

1. [Feature overview](#1-feature-overview)
2. [Roles and permissions](#2-roles-and-permissions)
3. [Architecture](#3-architecture)
4. [Project structure](#4-project-structure)
5. [Prerequisites](#5-prerequisites)
6. [Installation and setup](#6-installation-and-setup)
7. [Running the application](#7-running-the-application)
8. [Demo accounts and seed data](#8-demo-accounts-and-seed-data)
9. [How the core engines work](#9-how-the-core-engines-work)
10. [REST API reference](#10-rest-api-reference)
11. [Configuration reference](#11-configuration-reference)
12. [Testing](#12-testing)
13. [Security model](#13-security-model)
14. [Troubleshooting](#14-troubleshooting)
15. [Known limitations](#15-known-limitations)

---

## 1. Feature overview

### Ticket and incident management
- Structured ticket intake: title, description, category and subcategory, impact, urgency, affected department, affected system or service, preferred contact method and attachments.
- Unique identifiers in the form `INC-YYYY-NNNN`. A row-locked per-year sequence keeps them gap-free when tickets are created concurrently.
- Ten lifecycle statuses: Open, Acknowledged, Assigned, In Progress, Pending Requester, Pending External Dependency, Escalated, Resolved, Closed, Reopened. Every status change is checked against an **explicit transition ruleset**.
- Ticket list with search (ID, title, service), filters (status, priority, category, engineer, team, department, creation date, escalated, breached, recurring), sorting (latest activity, SLA deadline, priority, number), pagination, and bulk assign and bulk priority actions for authorised users.
- Table view and a **Kanban board**. Drag-and-drop only offers columns the backend says are valid transitions for the current user.
- Ticket workspace: description, conversation, internal notes, activity timeline, escalation history, attachments, resolution notes, satisfaction rating, a live SLA panel, and **context-sensitive actions**. The backend calculates which actions each user may take; the frontend only renders them.

### Prioritisation, SLA and escalation
- Priority is calculated from an **Impact × Urgency matrix** (P1 Critical to P4 Low). Authorised staff can override it. Every override requires a reason and is written to the audit log.
- Configurable **SLA policies** per priority, each with a first-response target and a resolution target.
- **Business calendars**: working days, working hours, time zone, holidays and 24×7 mode. Deadlines are calculated in business time, not raw calendar hours.
- The SLA clock **pauses** in configurable "pending" statuses and **resumes** by shifting the deadline by the paused business time.
- SLA states: On Track, Approaching Deadline, At Risk, Breached, Completed Within SLA (Met) and Paused. They are shown as countdowns and a burn-down "fuse" bar in tables, cards and the ticket workspace.
- Escalation thresholds are configurable (for example 75% warns the engineer, 90% notifies the team lead, a breach escalates to managers). Each rule fires **once per SLA cycle**, enforced by a database unique constraint.
- Automation rules: auto-assignment on creation, unacknowledged-ticket alerts, long-running critical incidents, and repeatedly reopened tickets.

### Assignment engine
- Routes each ticket to its category's default support team.
- Picks an engineer by skill match (category expertise), then active workload and recency, using a configurable **least-loaded** or **round-robin** strategy.
- Skips inactive, deactivated and "unavailable" engineers and anyone at the configured capacity cap.
- If nobody is eligible, the ticket stays in the **unassigned queue** and the team lead is notified.

### Collaboration and notifications
- Public comments, internal notes visible to staff only (enforced in the backend), engineer-to-engineer discussion and file attachments.
- When a requester replies to a ticket in *Pending Requester*, the ticket automatically resumes *In Progress*.
- In-app notification centre with an unread count, mark as read, mark all as read, and history.
- **Real-time updates over WebSockets**: new notifications show as toasts, and lists, dashboards and open tickets refresh themselves. If the socket drops, the app falls back to polling and reconnects with back-off.

### Analytics, reporting and recurring incidents
- Dashboards for each role (Administrator, IT Manager, Support Engineer, Employee), all calculated from live database records. Nothing is hardcoded.
- KPIs compare against the previous period. Charts cover volume trend, priority, category, status and department distribution, SLA compliance trend, monthly resolution trend, engineer workload and team SLA performance.
- Date ranges: last 7, 30 or 90 days, or a custom range.
- Seven reports (incident volume, SLA compliance, engineer performance, department, priority, resolution time and recurring incidents), each with filters, charts and **CSV export**. Exports are protected against spreadsheet formula injection.
- **Recurring incident detection** uses normalised text and keyword (Jaccard) similarity over titles and descriptions, plus category, affected service and a configurable time window. This is a transparent lexical heuristic, not an AI model.

### Administration and governance
- User management: create, edit, deactivate, assign roles, reset passwords, manage team memberships and engineer skills. Includes search, filters, sorting and pagination.
- Support teams with team leads and members; categories and subcategories with default routing teams.
- SLA policies, business calendars and holidays, escalation thresholds, automation rules and system settings.
- **Append-only audit log**: who, what, before and after values, IP address and metadata. Searchable by text, user, action, ticket and date. Passwords and tokens are never written to logs.

### UX details
- Command palette and global search (`Ctrl/⌘ + K`), keyboard shortcuts, collapsible sidebar that adapts to the user's role, breadcrumbs, and light and dark themes (dark mode is designed separately, not inverted).
- Skeleton loading states, empty states that suggest the next step, toast feedback, confirmation dialogs, error boundaries and clear API error messages.
- Responsive layout from desktop down to mobile.

---

## 2. Roles and permissions

Authorisation is enforced **in the backend on every protected endpoint**. The frontend hides what a user cannot do, but it never replaces the backend checks.

| Capability | Employee | Engineer | Manager / Team lead | Admin |
|---|:-:|:-:|:-:|:-:|
| Create tickets, comment, attach, track own tickets | ✓ | ✓ | ✓ | ✓ |
| Reopen own resolved tickets, rate support | ✓ | ✓ | ✓ | ✓ |
| View team queue and assigned tickets | | ✓ | ✓ | ✓ |
| View all tickets in the organisation | | | ✓ | ✓ |
| Acknowledge, investigate, pend, resolve | | assigned only | ✓ | ✓ |
| Self-assign from queue, decline assignment | | ✓ | ✓ | ✓ |
| Assign and reassign to anyone, bulk actions | | | ✓ | ✓ |
| Override priority (with reason) | | assigned only | ✓ | ✓ |
| Escalate | | ✓ | ✓ | ✓ |
| Read and write internal notes | | ✓ | ✓ | ✓ |
| SLA monitoring, workload, recurring incidents, reports | | | ✓ | ✓ |
| Manage support teams | | | ✓ | ✓ |
| Users, categories, SLA policies, calendars, automation, settings | | | | ✓ |
| Audit log | | | | ✓ |
| Delete tickets | | | | ✓ |

Permissions live in the `roles`, `permissions` and `role_permissions` tables. The default mapping is in `backend/app/core/permissions.py`. Ticket-level rules (who may act on a given ticket in its current status) are in `backend/app/services/access.py`.

---

## 3. Architecture

```
┌────────────────────────────┐        ┌───────────────────────────────────────────────┐
│  React SPA (Vite :5173)    │  /api  │  FastAPI (:8000)                              │
│  ─ TanStack Query cache    │ ─────► │  api/v1 routers  (validation, auth, RBAC)     │
│  ─ React Router            │  proxy │        │                                      │
│  ─ WebSocket client  ◄─────┼────────┤  services/  (all business logic)              │
└────────────────────────────┘   ws   │   ticket · lifecycle · access · priority      │
                                      │   sla · assignment · escalation · recurring   │
                                      │   notification · realtime · audit · analytics │
                                      │        │                                      │
                                      │  SQLAlchemy ORM ──► MySQL 8 (Alembic)          │
                                      │        ▲                                      │
                                      │  workers/scheduler (SLA & escalation loop)    │
                                      └───────────────────────────────────────────────┘
```

Key design decisions:

- **Service layer.** Routers only parse input, resolve the current user and call services. Business rules such as transitions, SLA maths and assignment exist in exactly one place.
- **Explicit state machine.** `services/lifecycle.py` holds the transition table. Every status change, including automated escalations, goes through `set_status()`, which also handles SLA pause and resume and writes the activity record.
- **Backend-computed actions.** Ticket responses include `available_actions` and `allowed_transitions`, so the UI never re-implements permission logic.
- **Post-commit realtime.** Notifications and ticket-change events are queued on the database session and pushed over WebSockets only **after the transaction commits**, so clients never see rolled-back data.
- **Time handling.** All timestamps are stored as UTC. Business-calendar maths uses the calendar's IANA time zone. `utcnow()` can be frozen. The seed generator and the tests use this to replay realistic histories through the real service layer.

---

## 4. Project structure

```
.
├── README.md
├── database/
│   └── create_database.sql          # MySQL database + user bootstrap
├── backend/
│   ├── requirements.txt
│   ├── alembic.ini
│   ├── .env.example
│   ├── app/
│   │   ├── main.py                  # app factory, middleware, routers, scheduler lifespan
│   │   ├── core/                    # config, security (JWT/bcrypt), permissions, enums,
│   │   │                            # structured logging with redaction, exception handlers
│   │   ├── database/
│   │   │   ├── connection.py        # engine, session, declarative base
│   │   │   ├── types.py             # UTC datetime type + freezable clock
│   │   │   ├── bootstrap.py         # idempotent reference data
│   │   │   └── migrations/          # Alembic env + versions
│   │   ├── models/                  # SQLAlchemy models (27 tables)
│   │   ├── schemas/                 # Pydantic request/response models
│   │   ├── api/
│   │   │   ├── deps.py              # auth, RBAC, pagination, date ranges, rate limiting
│   │   │   └── v1/                  # auth, users, tickets, dashboards (+analytics), sla,
│   │   │                            # notifications (+websocket), reports, teams,
│   │   │                            # automation (+settings, recurring, search), audit
│   │   ├── services/                # business logic (see Architecture)
│   │   └── workers/                 # scheduler.py, escalation_worker.py
│   ├── scripts/seed.py              # demonstration data generator
│   └── tests/                       # pytest suite
└── frontend/
    ├── package.json
    ├── vite.config.ts               # dev server + /api proxy (HTTP and WebSocket)
    ├── playwright.config.ts
    ├── e2e/                         # Playwright end-to-end tests
    └── src/
        ├── main.tsx, App.tsx        # providers + routes
        ├── index.css                # design tokens (light/dark), Tailwind v4 theme
        ├── lib/                     # api client, auth, theme, realtime, types, utils
        ├── components/
        │   ├── ui/                  # design-system primitives (button, dialog, select…)
        │   ├── layout/              # sidebar, top bar, command palette, notifications
        │   └── charts/              # Recharts wrappers
        └── pages/                   # dashboard, tickets, admin and operations pages
```

---

## 5. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Python | 3.11 or newer (developed on 3.12) | `python --version` |
| Node.js | 20 or newer (developed on 24) | `node --version` |
| npm | 10 or newer | `npm --version` |
| MySQL Server | 8.0 or newer | `mysql --version`, or check that the `MySQL80` service is running on Windows |

On Windows the `mysql` client may not be on `PATH`. It is usually in `C:\Program Files\MySQL\MySQL Server 8.0\bin`. MySQL Workbench works as well.

---

## 6. Installation and setup

All commands start from the repository root unless noted. Commands are shown for **Windows (PowerShell)**, with macOS and Linux equivalents where they differ.

### 6.1 Create the MySQL database

```powershell
# Windows (adjust the path if MySQL is installed elsewhere)
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p -e "source database/create_database.sql"

# macOS / Linux
mysql -u root -p < database/create_database.sql
```

This creates the `itsm_db` database (utf8mb4) and a local user `itsm_user` with password `itsm_password`. To use different credentials, edit the script and `DATABASE_URL` together.

### 6.2 Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1            # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

copy .env.example .env                  # macOS/Linux: cp .env.example .env
# then edit .env: set SECRET_KEY (and DATABASE_URL if you changed credentials)
python -c "import secrets; print(secrets.token_urlsafe(64))"   # generates a SECRET_KEY

alembic upgrade head                    # creates all tables
python -m scripts.seed                  # loads demonstration data (~1 minute)
```

To wipe and reseed later, run `python -m scripts.seed --reset`.

### 6.3 Frontend

```powershell
cd frontend
npm install
npm run e2e:install                     # downloads Chromium; only needed for end-to-end tests
```

The npm scripts call each tool through `node node_modules/...` rather than the `node_modules/.bin` shims. This is deliberate: on Windows, the `.cmd` shims break when the project path contains `&` (as `IT Service Desk & Incident Management Platform` does). Prefer `npm run <script>` over `npx <tool>` for the same reason.

No frontend `.env` is needed. The Vite dev server proxies `/api` (HTTP and WebSocket) to `http://localhost:8000`. To proxy to a different backend, set `VITE_BACKEND_URL`.

---

## 7. Running the application

Use two terminals.

```powershell
# Terminal 1 — API (also runs the embedded SLA/escalation scheduler)
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 8000
```

```powershell
# Terminal 2 — web app
cd frontend
npm run dev
```

| Service | Address |
|---|---|
| Web application | http://localhost:5173 |
| REST API | http://localhost:8000/api/v1 |
| Swagger UI | http://localhost:8000/docs |
| ReDoc | http://localhost:8000/redoc |
| Health check | http://localhost:8000/api/health |
| MySQL | localhost:3306 |

**Scheduler options**

- By default (`SCHEDULER_ENABLED=true`) the API process runs an SLA and escalation pass every `SCHEDULER_INTERVAL_SECONDS`.
- To run it as a separate worker instead, set `SCHEDULER_ENABLED=false` and run `python -m app.workers.scheduler`.
- For a single pass, for example from a cron job or Task Scheduler, run `python -m app.workers.scheduler --once`.
- Administrators can also trigger a pass from the API with `POST /api/v1/sla/run-checks`.

**Production-style build of the frontend**

```powershell
cd frontend
npm run build      # type-checks and outputs to frontend/dist
npm run preview    # serves the build on :4173 (proxy still applies in dev only)
```

---

## 8. Demo accounts and seed data

> All seeded records are **demonstration data**. Every account uses the reserved `demo.example.com` domain, and the UI shows a "demo environment" banner while `demo_mode` is enabled in Settings.

Password for every account: **`Demo@12345`**

| Role | Email | Name | Notes |
|---|---|---|---|
| Administrator | `admin@demo.example.com` | Alex Morgan | Full access |
| IT Manager | `priya.raman@demo.example.com` | Priya Raman | Leads Service Desk and Security Operations |
| IT Manager | `marcus.bell@demo.example.com` | Marcus Bell | Leads Infrastructure & Network and Applications & Data |
| Engineer | `daniel.okafor@demo.example.com` | Daniel Okafor | Service Desk |
| Engineer | `liam.carter@demo.example.com` | Liam Carter | Service Desk + Infrastructure |
| Engineer | `sofia.lindqvist@demo.example.com` | Sofia Lindqvist | Infrastructure & Network |
| Engineer | `hiro.tanaka@demo.example.com` | Hiro Tanaka | Applications & Data |
| Engineer | `elena.petrova@demo.example.com` | Elena Petrova | Security Operations + Service Desk |
| Employee | `grace.liu@demo.example.com` | Grace Liu | Finance |
| Employee | `omar.haddad@demo.example.com` | Omar Haddad | Finance |
| Employee | `hannah.schmidt@demo.example.com` | Hannah Schmidt | Human Resources |
| Employee | `carlos.mendes@demo.example.com` | Carlos Mendes | Sales |
| Employee | `aisha.bello@demo.example.com` | Aisha Bello | Sales |
| Employee | `tom.fischer@demo.example.com` | Tom Fischer | Marketing |
| Employee | `yuki.sato@demo.example.com` | Yuki Sato | Marketing |
| Employee | `noah.williams@demo.example.com` | Noah Williams | Engineering |
| Employee | `isabel.rossi@demo.example.com` | Isabel Rossi | Legal |
| Employee | `ethan.brooks@demo.example.com` | Ethan Brooks | Customer Success |
| Employee | `mei.chen@demo.example.com` | Mei Chen | Operations |
| Employee | `ravi.kapoor@demo.example.com` | Ravi Kapoor | Customer Success |

**What the seed creates**

- 20 users: 1 admin, 2 managers, 5 engineers and 12 employees, across 8 departments.
- 4 support teams, each with a lead, members and engineer skills.
- 10 categories with subcategories and default routing teams.
- 2 business calendars (Mon–Fri 09:00–18:00 with holidays, and 24×7) and 4 SLA policies.
- 4 escalation thresholds and 4 automation rules.
- About **58 tickets** spread over the last 90 days and across every priority and status. Each one is **replayed through the real service layer under a simulated clock**, so assignments, comments, internal notes, pauses, resolutions, closures, reopenings, ratings, SLA warnings and breaches, escalations, notifications and audit entries are all genuine output of the platform's own logic.
- 3 recurring-incident patterns (VPN drops, Outlook sync failures, ERP report timeouts) found by the detection engine.

**Default SLA policies**

| Priority | First response | Resolution | Calendar |
|---|--:|--:|---|
| P1 Critical | 15 min | 4 h | 24×7 |
| P2 High | 30 min | 8 h | Business hours |
| P3 Medium | 4 h | 24 h | Business hours |
| P4 Low | 8 h | 72 h | Business hours |

---

## 9. How the core engines work

### 9.1 Priority matrix

| Impact \ Urgency | High | Medium | Low |
|---|---|---|---|
| **High** | P1 Critical | P2 High | P3 Medium |
| **Medium** | P2 High | P3 Medium | P4 Low |
| **Low** | P3 Medium | P4 Low | P4 Low |

The calculated priority is always stored in `calculated_priority`. When someone overrides it, `priority` changes, `priority_overridden` is set, SLA deadlines are recalculated, and the reason is recorded in both the ticket timeline and the audit log. If impact or urgency is edited later, the priority is recalculated, unless it has been manually overridden.

### 9.2 Lifecycle transitions

```
Open ──► Acknowledged ──► Assigned ──► In Progress ──► Resolved ──► Closed
  │            │              │  ▲            │   ▲          │  ▲        │
  │            │              │  └─(decline)──┘   │          │  │        │
  │            └──────────────┴──► Pending Requester / Pending External ──┤
  └───────────────────────────────► Escalated ◄─────────────────────────┘│
                                                Reopened ◄──────────────┘
```

The authoritative table is in `backend/app/services/lifecycle.py`. Some important rules:

- Resolving requires resolution notes of at least 10 characters.
- Pending statuses require a reason.
- Resolved and Closed tickets can only move to Reopened, and only within the reopen window (14 days by default).
- Reopening either starts a new SLA cycle or keeps the original deadline, depending on the `reopen_sla_policy` setting.

### 9.3 SLA calculation

1. When a ticket is created, the active policy for its priority is chosen. The response and resolution deadlines are calculated by **adding business seconds** on the policy's calendar. Nights, non-working days and holidays are skipped, and calendar time zones are respected.
2. While the ticket is in a pause status, the clock is frozen. On resume, the paused **business** time is added to the resolution deadline.
3. `percent_consumed = business time elapsed (minus paused) ÷ business time allowed`. The SLA status is Breached past the deadline, At Risk at or above `sla_at_risk_pct` (default 90%), Approaching at or above `sla_approaching_pct` (default 75%), and otherwise On Track. Resolved tickets show Met or Breached.
4. The scheduler checks every active ticket against the escalation rules. Each rule fires once per ticket per SLA cycle. It records an escalation event, notifies the target (engineer, team lead or managers) and, if configured, moves the ticket to Escalated with a higher escalation level. The assignee is not changed.

### 9.4 Automatic assignment

On creation, the "Auto-assign new tickets" rule (if active and matching the ticket's priority and category) works like this:

1. The ticket goes to its category's default team.
2. The engine collects that team's active, available engineers who are below the load cap.
3. Candidates are ranked by skill match first. Then **least-loaded** ranks by active ticket count and then by least recently assigned; **round-robin** ranks by least recently assigned.
4. If no one is eligible, the ticket stays unassigned in the team queue and the team lead is notified. The reason is recorded on the ticket's internal timeline.

### 9.5 Recurring incident detection

Text is lower-cased, tokenised, stripped of stop-words and lightly stemmed. Each new ticket is compared with tickets in the same category inside the time window:

`score = 0.60 × Jaccard(title) + 0.25 × Jaccard(description) + 0.15 × (same affected service)`

- Tickets scoring at or above the threshold (default 0.45) join an existing pattern.
- If there is no existing pattern, a new one is created once the minimum number of occurrences (default 3) is reached.
- Managers can set a pattern to investigating or resolved, add notes, and run a full rescan.

---

## 10. REST API reference

Interactive documentation for every endpoint, with schemas, is at **http://localhost:8000/docs**. To try authenticated calls there, run `POST /auth/login`, click **Authorize**, and paste the `access_token`.

All endpoints are under `/api/v1`. List endpoints return `{items, total, page, page_size, pages}`. Errors return `{"error": {"code", "message", "details"}}`.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` · `GET/PUT /auth/me` · `POST /auth/change-password` |
| Users | `GET/POST /users` · `GET/PUT/DELETE /users/{id}` (DELETE deactivates) · `GET /users/staff` · `GET /users/directory` |
| Tickets | `GET/POST /tickets` · `GET/PUT/DELETE /tickets/{id}` · `POST /tickets/{id}/assign`, `/acknowledge`, `/status`, `/start`, `/escalate`, `/resolve`, `/close`, `/reopen`, `/reject`, `/priority`, `/rating` · `POST /tickets/bulk/assign`, `/bulk/priority` · `GET /tickets/priority-matrix` |
| Collaboration | `GET/POST /tickets/{id}/comments` · `GET /tickets/{id}/activity` · `GET /tickets/{id}/escalations` · `GET/POST /tickets/{id}/attachments` · `GET /attachments/{id}/download` · `GET /tickets/{id}/related` |
| SLA | `GET /sla/overview`, `/sla/breached`, `/sla/at-risk` · `GET/POST /sla/policies` · `PUT /sla/policies/{id}` · `GET/POST/PUT /sla/calendars` · holidays · `GET/POST/PUT/DELETE /sla/escalation-rules` · `POST /sla/run-checks` |
| Dashboards | `GET /dashboard/admin`, `/manager`, `/engineer`, `/requester` |
| Analytics | `GET /analytics/ticket-volume`, `/priority-distribution`, `/category-distribution`, `/department-distribution`, `/sla-compliance`, `/resolution-time`, `/engineer-workload` |
| Reports | `GET /reports/incidents`, `/sla`, `/engineers`, `/departments`, `/priority`, `/resolution`, `/recurring` · `GET /reports/export?report=…` (CSV) |
| Notifications | `GET /notifications` · `GET /notifications/unread-count` · `PUT /notifications/{id}/read` · `PUT /notifications/read-all` · WebSocket `/ws?token=…` |
| Administration | `GET/POST/PUT /teams` · `GET/POST/PUT /categories` · `GET /departments` · `GET /lookups` · `GET/POST/PUT/DELETE /automation/rules` · `GET /automation/triggers` · `GET/PUT /settings` |
| Operations | `GET /recurring-incidents` · `GET/PUT /recurring-incidents/{id}` · `POST /recurring-incidents/rescan` · `GET /search?q=` |
| Audit | `GET /audit-logs` (read-only) · `GET /audit-logs/actions` |

Common query parameters:

- Date ranges: `range=7d|30d|90d|custom` plus `start` and `end` (`YYYY-MM-DD`).
- Pagination: `page`, `page_size` (maximum 200).
- Sorting: `sort=field` or `sort=-field` for descending.
- Multi-value filters are comma-separated, for example `status=open,assigned&priority=P1,P2`.

---

## 11. Configuration reference

### Environment variables (`backend/.env`)

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `mysql+pymysql://itsm_user:itsm_password@localhost:3306/itsm_db?charset=utf8mb4` | SQLAlchemy URL |
| `SECRET_KEY` | *(must be changed)* | JWT signing key |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `30` | Access-token lifetime |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `7` | Refresh-token (cookie) lifetime |
| `BCRYPT_ROUNDS` | `12` | Password hashing cost |
| `REFRESH_COOKIE_SECURE` | `false` | Set `true` when served over HTTPS |
| `CORS_ORIGINS` | `http://localhost:5173,…` | Allowed browser origins |
| `UPLOAD_DIR` | `backend/uploads` | Attachment storage directory |
| `MAX_UPLOAD_MB` | `10` | Per-file size limit |
| `ALLOWED_UPLOAD_EXTENSIONS` | images, pdf, txt, log, csv, office, zip | Upload allow-list |
| `SCHEDULER_ENABLED` | `true` | Run the SLA/escalation loop inside the API |
| `SCHEDULER_INTERVAL_SECONDS` | `60` | Scheduler cadence |
| `LOGIN_RATE_LIMIT_ATTEMPTS` / `_WINDOW_SECONDS` | `10` / `60` | Login throttling per IP |
| `LOG_LEVEL` / `LOG_JSON` | `INFO` / `true` | Structured logging |

### Runtime settings (Administration → Settings)

Organisation name, demo banner, SLA *approaching* and *at-risk* thresholds, statuses that pause the SLA, reopen window, reopen SLA policy (restart or continue), assignment strategy, maximum active tickets per engineer, and recurring-detection window, similarity threshold and minimum occurrences. Changes take effect immediately and are audited.

---

## 12. Testing

### Backend (pytest)

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python -m pytest -q            # 80 tests
```

Tests run against an in-memory SQLite database with a frozen clock, so they need neither MySQL nor network access. They cover:

- **Authentication:** login success and failure, inactive accounts, expired and tampered tokens, refresh rotation and revocation, rate limiting, password change, no secrets in the audit log.
- **Priority engine:** all nine matrix cells, override authorisation and audit.
- **SLA engine:** business-hours arithmetic across nights, weekends, holidays and time zones; policy deadlines; threshold status bands; pause and resume deadline shifting; met and breached evaluation.
- **Tickets:** creation and numbering, validation, the full lifecycle, invalid transitions, pending reasons, requester-reply auto-resume, declining an assignment, filters, sorting and pagination, bulk operations.
- **Access control:** an endpoint-by-role permission matrix, user management rules, internal-note isolation, attachment restrictions, search scoping, read-only audit log.
- **Automation:** skill and load-based assignment, unavailable and inactive engineers, the unassigned queue, SLA warning and breach escalation firing exactly once, unacknowledged alerts, manual escalation preserving the assignee, repeated-reopen escalation, recurring detection, database-driven dashboards, CSV export and injection guarding.

### Frontend

```powershell
cd frontend
npm run typecheck              # TypeScript strict mode
npm test                       # Vitest: 25 unit tests (form validation, components, login page)
npm run test:e2e               # Playwright: 16 end-to-end tests
```

**Running the end-to-end suite**

The Playwright suite drives the real application against a running, seeded backend. It starts the Vite dev server itself (or reuses one already on port 5173).

1. Install the browser once: `npm run e2e:install`.
2. Seed the database: `python -m scripts.seed --reset`.
3. Start the API with the login rate limit raised. The suite signs in roughly 20 times, and the default limit (10 attempts per minute per IP) would start returning `429`:

   ```powershell
   cd backend
   $env:LOGIN_RATE_LIMIT_ATTEMPTS = "500"
   uvicorn app.main:app --port 8000
   ```

4. In another terminal: `cd frontend; npm run test:e2e`. An HTML report is written to `frontend/playwright-report`.
5. The tests create tickets, comments and status changes, all titled with an `E2E` prefix. Run `python -m scripts.seed --reset` afterwards to restore a clean demo.

To test against a different address, set `E2E_BASE_URL`.

The suite signs in as each role and covers:

- **Authentication:** sign-in validation, wrong-password message, session restore after reload, sign-out, and redirects for unauthenticated visitors.
- **Navigation:** role-specific sidebars (for example, engineers have no SLA monitor or user management), the command palette and keyboard search, and every role's dashboard, including changing the date range.
- **Tickets:** creating a ticket with validation and the live priority preview; an engineer starting work, adding an internal note and putting the ticket on hold, with a check that the requester can't see the note; table filtering by priority; and the Kanban board.

---

## 13. Security model

- **Passwords** are hashed with bcrypt. A dummy hash check runs for unknown emails so response timing does not reveal which accounts exist. Password strength is validated.
- **Tokens:**
  - Short-lived JWT access tokens are kept in memory only, never in localStorage.
  - Refresh tokens are httpOnly, SameSite=Lax cookies scoped to `/api/v1/auth`. They are rotated on every refresh, stored server-side by `jti`, and revoked on logout, password change and deactivation.
- **Authorisation:**
  - Permission dependencies guard every protected route.
  - Ticket-level checks decide visibility and the actions allowed for each status.
  - Tickets a user may not see return `404`, not `403`, so their existence is not revealed.
- **Input validation** uses Pydantic schemas everywhere. SQL goes exclusively through the SQLAlchemy ORM and parameterised queries.
- **Uploads:**
  - Files are checked against an extension allow-list, a size limit enforced while streaming, and an empty-file check.
  - Filenames are sanitised and files are stored under random names outside any web root.
  - Downloads go through an authorised endpoint with a path-traversal guard and `nosniff`.
- **Errors:** a centralised handler returns a consistent error envelope. Stack traces and database details are logged on the server and never sent to clients.
- **Logging:** structured JSON logs with request IDs. Passwords, tokens and authorisation headers are redacted recursively.
- **Hardening:**
  - Login is rate-limited per IP.
  - CORS uses an explicit allow-list.
  - Responses include `X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy` headers.
  - CSV exports neutralise formula injection.
- **Audit:** the audit log is append-only from the application. The API exposes no update or delete operations for it.

---

## 14. Troubleshooting

| Symptom | Fix |
|---|---|
| `Access denied for user 'itsm_user'` | Run `database/create_database.sql`, or update `DATABASE_URL` to match your MySQL credentials. |
| `cryptography package is required for sha256_password or caching_sha2_password` | Run `pip install -r requirements.txt` (it includes `cryptography`). |
| `alembic upgrade head` fails with "Unknown database" | Create the database first (section 6.1). |
| Seed says "Database already contains users" | Use `python -m scripts.seed --reset` to wipe and reseed. |
| Frontend shows "Can't reach the server" | Start the backend on port 8000, or set `VITE_BACKEND_URL`. |
| `'Incident' is not recognized as an internal or external command` or `Cannot find module 'D:\typescript\bin\tsc'` | The project path contains `&`, which breaks the npm `.cmd` shims. Use the provided `npm run` scripts, which call tools through `node`; avoid `npx`. Alternatively, move the project to a path without `&`. |
| End-to-end tests fail at sign-in with `429` / "Too many sign-in attempts" | Start the backend with `LOGIN_RATE_LIMIT_ATTEMPTS=500` (see section 12), or wait a minute. |
| Playwright says the browser executable doesn't exist | Run `npm run e2e:install`. |
| Port 5173 already in use | Stop the other process. The dev server uses `strictPort` so it matches the CORS configuration. |
| Live updates indicator shows *offline* | The app keeps working by polling. Check that nothing is blocking WebSocket upgrades on `/api/v1/ws`. |
| Times look shifted | Timestamps are stored in UTC and shown in your browser's time zone. Business hours follow each calendar's configured time zone (Administration → SLA Policies). |
| `ZoneInfoNotFoundError` on Windows | Install requirements again; the `tzdata` package provides the time-zone database. |

---

## 15. Known limitations

- **Single-process scheduler and rate limiter.** Both are in-memory, which suits one local API process. Running several API workers would need a shared lock and limiter, for example via Redis or the database.
- **Lexical, not semantic, recurring detection.** It uses keyword similarity by design. Rephrased descriptions of the same problem may not be linked.
- **Email delivery** is not included. Notifications are in-app and real-time only, so the platform does not depend on any external service.
- **Manager visibility** is organisation-wide. Managers see all tickets rather than only their own department's.
- **Attachment storage** is the local file system, which suits single-machine deployments.
- **DST edge cases.** Business-hours arithmetic uses wall-clock windows in the calendar's time zone. On daylight-saving transition days, a working window may be an hour shorter or longer.
