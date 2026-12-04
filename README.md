# Kudla360 — Smart Public Infrastructure Intelligence & Maintenance Platform

**Tagline:** Smart Infrastructure. Smarter Kudla.  
**Location:** Mangalore (Kudla), Karnataka, India  
**Problem Statement:** Evidence-Based Public-Infrastructure Maintenance

Kudla360 is an AI-assisted, citizen-driven public infrastructure monitoring, explainable maintenance prioritisation, and resource-aware repair management platform. It connects citizens, traffic police, field inspectors, engineers, department officers, maintenance supervisors, contractors, and auditors on a unified platform.

---

## Core Architecture & Stack
- **Frontend (`client/`):** React 18, Vite, Tailwind CSS, React Router DOM, Lucide React, Recharts, Leaflet + OpenStreetMap, Axios, React Hook Form.
- **Backend (`server/`):** Node.js, Express.js, Supabase Auth JWT verification, Role-Based Access Control (9 roles), Zod validation, Multer, Helmet, Rate Limiting.
- **Database & Storage (`supabase/`):** Supabase PostgreSQL + PostGIS, Supabase Auth, Supabase Storage (`kudla360-evidence`), Row Level Security (RLS).

## Key Innovations
1. **AI-Assisted Evidence Analysis Adapter (`server/src/services/aiEvidenceService.js`):** Modular adapter supporting external vision providers when `AI_PROVIDER_API_KEY` is configured, and falling back to a clearly-labelled demonstration mode without fabricating live AI results.
2. **Duplicate Report Consolidation (`server/src/services/duplicateDetectionService.js`):** Consolidates citizen & traffic police reports in the same category within configurable GPS proximity and description similarity into a single `master_issues` record while preserving all original reports.
3. **Explainable Infrastructure Intelligence Engine (`server/src/services/intelligenceEngine.js`):**
   - Category-specific weighted risk scoring (0–100) with stored calculation breakdowns and human-readable explanations.
   - **Separates Risk Score from Evidence Confidence** (high risk + low confidence triggers `urgent_verification` rather than rejection).
   - **Emergency Escalation** for safety-critical hazards (exposed wires, damaged bridges, fallen trees, critical hazards) that cannot be silently downgraded by budget or route optimization.
4. **Resource-Aware Maintenance & Independent Verification:** Separates issue urgency from repair scheduling, tracks work orders/teams/budgets, and requires independent inspector verification before marking an issue `resolved`.

## Quick Start (Local Development)

### 1. Database Setup (Supabase)
See [supabase/README.md](supabase/README.md) to run:
- `supabase/migrations/001_initial_schema.sql`
- `supabase/migrations/002_rls_and_storage.sql`
- `supabase/seed.sql` (clearly labelled `[DEMO]` Mangalore dataset)

### 2. Backend (`server/`)
```bash
cd server
cp .env.example .env
# Fill in SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
npm install
npm run dev
```

### 3. Frontend (`client/`)
```bash
cd client
cp .env.example .env
# Fill in VITE_API_BASE_URL=http://localhost:5000/api, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
npm install
npm run dev
```

## Documentation
- [Architecture Overview](docs/architecture.md)
- [Database Schema](docs/database.md)
- [Render & Supabase Deployment Guide](docs/deployment.md)
