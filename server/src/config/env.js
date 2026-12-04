import dotenv from 'dotenv';

dotenv.config();

const requiredVars = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
const missingVars = requiredVars.filter((key) => !process.env[key] || process.env[key].includes('your-'));

if (missingVars.length > 0) {
  console.warn(
    `[Kudla360 Config] Missing or placeholder Supabase env vars: ${missingVars.join(', ')}. ` +
      'Database-backed endpoints will return 503 until configured in server/.env.'
  );
}

export const env = {
  PORT: Number(process.env.PORT) || 5000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173',
  SUPABASE_URL: process.env.SUPABASE_URL || '',
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || '',
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  AI_PROVIDER: process.env.AI_PROVIDER || 'demo',
  AI_PROVIDER_API_KEY: process.env.AI_PROVIDER_API_KEY || '',
  isSupabaseConfigured: missingVars.length === 0,
};
