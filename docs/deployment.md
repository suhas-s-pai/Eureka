# Kudla360 Deployment Guide (Render + Supabase Cloud)

## 1. Supabase Cloud Setup
1. Create a new Supabase project.
2. Open **SQL Editor** and execute `supabase/migrations/001_initial_schema.sql`.
3. Execute `supabase/migrations/002_rls_and_storage.sql` to enable RLS, PostGIS RPC `find_nearby_master_issues`, and the `kudla360-evidence` storage bucket.
4. Execute `supabase/migrations/003_kudlanirmaan_workflows.sql`, `supabase/migrations/004_google_auth_and_repair_teams.sql`, `supabase/migrations/005_profiles_insert_rls.sql`, `supabase/migrations/006_profiles_grants_and_rls.sql`, `supabase/migrations/007_camera_gps_evidence.sql`, `supabase/migrations/008_field_engineer_applications.sql`, `supabase/migrations/009_field_engineer_inspection_workflow.sql`, and `supabase/migrations/010_community_verification.sql`.
5. Execute `supabase/seed.sql` to load Mangalore departments, jurisdictions, 13 categories, initial scoring weights (`DEMO-WEIGHTS-v1.0`), and clearly-labelled `[DEMO]` records.
6. In **Authentication → URL Configuration**, add your Render URL (e.g. `https://kudlanirmaan.onrender.com`) to **Site URL** and add `https://kudlanirmaan.onrender.com/auth/callback` and `http://localhost:5173/auth/callback` to **Redirect URLs**.
7. In **Authentication → Providers → Google**, enable Google OAuth and configure your Google Cloud OAuth Client ID and Client Secret.

## 2. Unified Render Web Service Deployment (Recommended)
Express serves the React production build (`client/dist`) and handles all `/api/*` routes on the same domain.

- **Root Directory:** `.` (repository root)
- **Build Command:** `npm install --prefix server && npm install --prefix client --include=dev && npm run build --prefix client`
  *(Or simply `npm run build` using the root `package.json`)*
- **Start Command:** `npm start --prefix server`
  *(Or `npm start` using the root `package.json`)*
- **Health Check Path:** `/api/health`
- **Environment Variables:**
  - `NODE_ENV=production`
  - `CLIENT_URL=https://your-kudla360-service.onrender.com`
  - `SUPABASE_URL=...`
  - `SUPABASE_ANON_KEY=...`
  - `SUPABASE_SERVICE_ROLE_KEY=...` *(Server-only, never expose to frontend)*
  - `AI_PROVIDER=demo` *(or external vision provider + `AI_PROVIDER_API_KEY`)*
  - `VITE_API_BASE_URL=/api` *(Used at build time for same-domain API requests)*
  - `VITE_SUPABASE_URL=...` *(Used at build time)*
  - `VITE_SUPABASE_ANON_KEY=...` *(Used at build time — anon key only, never service-role)*
