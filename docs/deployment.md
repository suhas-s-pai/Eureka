# Kudla360 Deployment Guide (Render + Supabase Cloud)

## 1. Supabase Cloud Setup
1. Create a new Supabase project.
2. Open **SQL Editor** and execute `supabase/migrations/001_initial_schema.sql`.
3. Execute `supabase/migrations/002_rls_and_storage.sql` to enable RLS, PostGIS RPC `find_nearby_master_issues`, and the `kudla360-evidence` storage bucket.
4. Execute `supabase/seed.sql` to load Mangalore departments, jurisdictions, 13 categories, initial scoring weights (`DEMO-WEIGHTS-v1.0`), and clearly-labelled `[DEMO]` records.
5. In **Authentication → URL Configuration**, add your Render URL (e.g. `https://kudla360.onrender.com`) to **Site URL** and **Redirect URLs**.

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
