import express from 'express';
import { env } from '../config/env.js';
import { sendSuccess } from '../utils/apiResponse.js';

const router = express.Router();

router.get('/', (req, res) => {
  return sendSuccess(res, 'Kudla360 API is healthy', {
    service: 'kudla360-backend',
    status: 'operational',
    environment: env.NODE_ENV,
    supabaseConfigured: env.isSupabaseConfigured,
    aiProvider: env.AI_PROVIDER,
    timestamp: new Date().toISOString(),
  });
});

export default router;
