# Kudla360 Deployment Guide (Render + Supabase Cloud)

## 1. Supabase Cloud Setup
1. Create a new Supabase project.
2. Open **SQL Editor** and execute `supabase/migrations/001_initial_schema.sql`.
3. Execute `supabase/migrations/002_rls_and_storage.sql` to enable RLS, PostGIS RPC `find_nearby_master_issues`, and the `kudla360-evidence` storage bucket.
4. Execute `supabase/seed.sql` to load Mangalore departments, jurisdictions, 13 categories, initial scoring weights (`DEMO-WEIGHTS-v1.0`), and clearly-labelled `[DEMO]` records.
5. In **Authentication → URL Configuration**, add your Render Static Site URL (e.g. `https://kudla360.onrender.com`) to **Site URL** and **Redirect URLs**.

## 2. Backend Deployment (Render Web Service)
- **Root Directory:** `.` (or `server`)
- **Build Command:** `cd server && npm install`
- **Start Command:** `cd server && npm start` (or `npm start` if Root Directory is `server`)
- **Health Check Path:** `/api/health`
- **Environment Variables:**
  - `NODE_ENV=production`
  - `CLIENT_URL=https://your-frontend.onrender.com`
  - `SUPABASE_URL=...`
  - `SUPABASE_ANON_KEY=...`
  - `SUPABASE_SERVICE_ROLE_KEY=...` (Server-only, never expose to frontend)
  - `AI_PROVIDER=demo` (or external vision provider + `AI_PROVIDER_API_KEY`)

## 3. Frontend Deployment (Render Static Site)
- **Build Command:** `cd client && npm install && npm run build`
- **Publish Directory:** `client/dist`
- **SPA Fallback:** `client/public/_redirects` (`/* /index.html 200`) is included so React Router routes work on refresh.
- **Environment Variables:**
  - `VITE_API_BASE_URL=https://your-backend.onrender.com/api`
  - `VITE_SUPABASE_URL=...`
  - `VITE_SUPABASE_ANON_KEY=...`
