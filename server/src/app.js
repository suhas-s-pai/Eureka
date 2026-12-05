
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

import healthRoutes from './routes/health.js';
import authRoutes from './routes/auth.js';
import referenceRoutes from './routes/reference.js';
import reportRoutes from './routes/reports.js';
import issueRoutes from './routes/issues.js';
import intelligenceRoutes from './routes/intelligence.js';
import inspectionRoutes from './routes/inspections.js';
import operationsRoutes from './routes/operations.js';
import citizenEngagementRoutes from './routes/citizenEngagement.js';
import adminAndAnalyticsRoutes from './routes/adminAndAnalytics.js';
import repairTeamRoutes from './routes/repairTeams.js';
import fieldEngineerAppRoutes from './routes/fieldEngineerApps.js';
import communityVerificationRoutes from './routes/communityVerification.js';
import jurisdictionRoutes from './routes/jurisdictions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistPath = path.resolve(__dirname, '../../client/dist');

const app = express();

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);

app.use(
  cors({
    origin: env.CLIENT_URL.split(',').map((u) => u.trim()),
    credentials: true,
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => {
  const incoming = req.headers['x-request-id'];
  const correlationId =
    typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incoming.trim())
      ? incoming.trim()
      : crypto.randomUUID();
  req.requestId = correlationId;
  res.setHeader('X-Request-Id', correlationId);
  next();
});
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later.' },
});

app.use('/api', apiLimiter);

// API Routes
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/reference', referenceRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/issues', issueRoutes);
app.use('/api/intelligence', intelligenceRoutes);
app.use('/api/inspections', inspectionRoutes);
app.use('/api/repair-teams', repairTeamRoutes);
app.use('/api/field-engineer-applications', fieldEngineerAppRoutes);
app.use('/api/community-verification', communityVerificationRoutes);
app.use('/api/jurisdictions', jurisdictionRoutes);
app.use('/api', operationsRoutes);
app.use('/api', citizenEngagementRoutes);
app.use('/api', adminAndAnalyticsRoutes);
app.use('/api/*', notFoundHandler);

// Serve React production build when present (same-domain Render deployment)
if (fs.existsSync(path.join(clientDistPath, 'index.html'))) {
  app.use(express.static(clientDistPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
