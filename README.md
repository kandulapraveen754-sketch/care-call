# CareCall

> *A caring hand in every emergency.*

Emergency coordination and voluntary community assistance platform for **road accidents**, **fire & hazard**, and **medical emergencies**.

- **Frontend (`frontend/`):** React 18 + Vite 6 + Tailwind CSS 3.4 + TypeScript
- **Backend (`backend/`):** Python FastAPI + SQLAlchemy 2 (asyncpg) + Pydantic
- **Database, Storage, Auth & Realtime:** Supabase (PostgreSQL + RLS + Private Storage + Auth + Realtime)
- **Road Routing:** OSRM driving route estimates with honest Haversine straight-line fallback (no live traffic claims)
- **Dual Structurally Separate Interfaces:**
  - **Mobile Citizen & Helper App** (`/citizen`, `/citizen/report`, `/citizen/incident`, `/citizen/helper`, `/citizen/safety`)
  - **Desktop Coordination Dashboard** (`/dashboard`, `/dashboard/map`, `/dashboard/reports`, `/dashboard/intelligence`, `/dashboard/timeline`, `/dashboard/relay`, `/dashboard/helpers`)
  - **Auth UI** (`/auth`, `/login`, `/signup`)

> **Safety & Integrity Notice**
> CareCall is a **community emergency coordination and volunteer assistance platform — NOT an official emergency dispatch service**.
> It contains **no mock emergency data, no fake helpers, no fabricated dispatch confirmations, and no fake AI/LLM scores**.
> Automated external LLM triage (`POST /api/v1/triage/analyze`) returns `503 Service Unavailable` until a verified provider is configured. In a real emergency, always call your local emergency number (`112`) directly.

---

## Project Structure

```text
CareCall-GitHub-Ready/
├── .gitignore
├── README.md
├── backend/
│   ├── .env.example
│   ├── pyproject.toml
│   ├── requirements.txt
│   ├── supabase/migrations/          # Run 001 -> 008 in order in Supabase SQL Editor
│   │   ├── 001_carecall_initial_schema.sql
│   │   ├── 002_incident_photos.sql
│   │   ├── 003_intelligence_fields.sql
│   │   ├── 004_rescue_relay_fields.sql
│   │   ├── 005_storage_bucket_incident_photos.sql
│   │   ├── 006_photo_storage_path.sql
│   │   ├── 007_rescue_relay_progress.sql
│   │   └── 008_enable_realtime_publication.sql
│   └── app/
│       ├── main.py                   # FastAPI factory, CORS, transient DB 503 handler
│       ├── core/                     # config, auth (JWT/RBAC), supabase, storage
│       ├── db/                       # session pool, ORM models, repository
│       ├── schemas/                  # Pydantic contracts
│       ├── services/                 # intelligence_agent, routing (OSRM/Haversine), ai_triage
│       └── api/routes/               # health, auth, incidents, operations
└── frontend/
    ├── .env.example
    ├── index.html
    ├── package.json
    ├── package-lock.json
    ├── postcss.config.js
    ├── tailwind.config.ts
    ├── tsconfig*.json
    ├── vite.config.ts
    └── src/
        ├── App.tsx
        ├── shared/                   # api client, auth context/guard, hooks, lib, components
        └── apps/
            ├── landing/              # Platform launcher
            ├── citizen/              # Mobile Citizen App & Volunteer Helper Workspace
            └── dashboard/            # Full-width Desktop Coordination Dashboard
```

---

## Prerequisites

- **Python 3.11+** (verified with Python 3.12)
- **Node.js 20+** and **npm 10+**
- A **Supabase project** (PostgreSQL, Storage, Auth, and Realtime)

---

## Environment Setup

Copy the safe example templates and fill in your own credentials (never commit `.env` files):

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

### `backend/.env` (server-side only)
- `SUPABASE_URL` — your Supabase Project URL
- `SUPABASE_PUBLISHABLE_KEY` — your Supabase Publishable Key (`sb_publishable_...`)
- `SUPABASE_SECRET_KEY` — server-side Secret Key (used ONLY by FastAPI for private Storage uploads)
- `SUPABASE_STORAGE_BUCKET=incident-photos`
- `DATABASE_URL` — Supabase PostgreSQL Pooler URI (Transaction or Session pooler)
- `ROUTING_BASE_URL=https://router.project-osrm.org` (optional; leave empty for Haversine-only fallback)
- `REQUIRE_AUTH=false` (`true` recommended in production)
- `AI_PROVIDER_API_KEY`, `DISPATCH_GATEWAY_URL`, `DISPATCH_GATEWAY_API_KEY` — leave blank until provisioned

### `frontend/.env` (public browser values ONLY)
- `VITE_SUPABASE_URL` — your Supabase Project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — your Supabase Publishable Key
- `VITE_API_BASE_URL=` (leave empty to use Vite dev proxy to `127.0.0.1:8000`)
- **NEVER** put `SUPABASE_SECRET_KEY`, `service_role`, or `DATABASE_URL` into `frontend/.env`.

---

## Database Setup (Supabase SQL Editor)

Execute all 8 migrations in order inside your Supabase project's **SQL Editor**:

1. `001_carecall_initial_schema.sql` — 7 core tables (`profiles`, `incidents`, `witness_reports`, `incident_timeline_events`, `helpers`, `relay_tasks`, `conflict_assessments`) + strict non-recursive RLS + column-protection triggers
2. `002_incident_photos.sql` — `public.incident_photos` table (3 MB cap, RLS enabled)
3. `003_intelligence_fields.sql` — structured AI evidence fields on `conflict_assessments`
4. `004_rescue_relay_fields.sql` — helper GPS/skills and consent workflow fields
5. `005_storage_bucket_incident_photos.sql` — private `incident-photos` Storage bucket + policies
6. `006_photo_storage_path.sql` — `photo_storage_path` and `storage_backend` metadata
7. `007_rescue_relay_progress.sql` — `progress_status` tracking + unique active-helper index
8. `008_enable_realtime_publication.sql` — adds the 5 core tables to `supabase_realtime`

---

## Running Locally

### Backend (FastAPI on port 8000)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### Frontend (Vite on port 5173)
```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

### Build & Type Checks
```powershell
cd frontend
npm run typecheck
npm run build
```

---

## Key API Endpoints (`/api/v1`)

- **Health:** `GET /health`, `GET /health/capabilities`, `GET /health/supabase`, `GET /health/database`, `GET /health/storage`
- **Auth:** `GET /auth/status`, `GET /auth/me`, `POST /auth/register-helper`
- **Incidents & Photos:** `GET /incidents`, `POST /incidents`, `GET /incidents/stats`, `GET /incidents/{id}`, `PATCH /incidents/{id}`, `DELETE /incidents/{id}`, `POST /incidents/{id}/photo`, `GET /incidents/{id}/photo`
- **Multi-Witness & Evidence Intelligence:** `GET /incidents/{id}/witness-reports`, `POST /incidents/{id}/witness-reports` (auto-triggers fresh assessment), `POST /incidents/{id}/conflicts/analyze`, `GET /incidents/{id}/conflicts/history`
- **Rescue Relay & Routing:** `POST /helpers/register`, `GET /helpers`, `GET /helpers/nearby` (OSRM road route + Haversine fallback, no raw helper GPS exposed), `GET /helpers/{id}/tasks`, `PATCH /helpers/{id}/verification`, `PATCH /helpers/{id}/availability`, `DELETE /helpers/{id}`, `GET /relay/tasks`, `POST /relay/tasks`, `POST /relay/requests`, `POST /relay/tasks/{id}/offer`, `POST /relay/tasks/{id}/respond`, `PATCH /relay/tasks/{id}/progress`, `PATCH /relay/tasks/{id}`, `DELETE /relay/tasks/{id}`
- **Unconfigured Boundary:** `POST /triage/analyze` (returns `503` until `AI_PROVIDER_API_KEY` + provider adapter are wired)

---

## Enabling `REQUIRE_AUTH=true` Safely

1. Register your real coordinator account at `/signup` and confirm the verification email sent by Supabase.
2. Promote that account in Supabase SQL Editor:
   ```sql
   update public.profiles
   set role = 'coordinator', verified = true
   where id = (
     select id from auth.users where email = 'your-coordinator@email.com' limit 1
   );
   ```
3. Sign in at `/login` and confirm `/auth` displays `role: coordinator`.
4. Set `REQUIRE_AUTH=true` in `backend/.env` and restart FastAPI.

---

## Known Limitations

- **Evidence intelligence is deterministic rule-based** (`carecall-evidence-rules-v1`), not an external LLM.
- **No official emergency dispatch integration** — Rescue Relay is strictly voluntary community assistance.
- **Public OSRM demo server** (`router.project-osrm.org`) is suitable for development only (rate-limited, no SLA, **no live traffic data**). Set `ROUTING_BASE_URL` to a self-hosted or commercial provider for production.
- **Supabase Realtime** uses strict RLS; unauthenticated local dev (`REQUIRE_AUTH=false`) falls back cleanly to a 15-second backend-confirmed auto-refresh.
## 1. Problem Statement

During emergencies such as medical emergencies, fires, and road accidents, people often face difficulties reporting incidents and communicating accurate information quickly. Emergency information may be incomplete, witnesses may have different accounts, and coordination teams may struggle to organize incoming reports.

These communication and coordination challenges can delay emergency response and make it difficult to understand the situation.

## 2. Proposed Solution

CareCall is an AI-assisted emergency reporting and coordination platform designed to improve how emergency information is collected, organized, and reviewed.

It provides:
- A citizen interface to submit emergency reports.
- Support for medical emergencies, fires, and road accidents.
- Witness reporting to collect additional incident information.
- A coordination dashboard to review reported incidents.
- AI-assisted analysis of available incident information and conflicting reports, where implemented.

CareCall aims to make emergency information more structured and accessible to coordination teams.

## 3. Implementation

CareCall uses a separate frontend and backend architecture.

**Frontend:**
- React 18
- TypeScript
- Vite
- Tailwind CSS

**Backend:**
- Python
- FastAPI
- REST API endpoints

**Database:**
- Supabase
- PostgreSQL

**Core Implementation:**
1. Citizens submit emergency reports through the frontend.
2. The frontend communicates with the FastAPI backend.
3. Incident information is stored in the database.
4. Witness reports provide additional information.
5. The coordination dashboard displays incident information.
6. AI-assisted analysis helps review incident details and identify conflicting information where implemented.

## 4. Project Links

- **Live Deployment:** https://carecall-emergency.netlify.app
- **GitHub Repository:** https://github.com/kandulapraveen754-sketch/care-call
