import { z } from 'zod';

export const createReportSchema = z.object({
  title: z.string().min(3).max(200).optional().nullable(),
  category_id: z
    .string()
    .trim()
    .min(1, 'Valid category_id or slug is required')
    .refine(
      (val) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ||
        /^[a-z0-9-]+$/i.test(val) ||
        [
          'road and pothole repair',
          'drainage and sewerage',
          'streetlight and electrical maintenance',
          'water pipeline maintenance',
          'waste management',
          'general infrastructure maintenance',
        ].includes(val.toLowerCase()),
      'Invalid infrastructure category format'
    ),
  description: z.string().min(10, 'Description must be at least 10 characters').max(2000),
  severity_observation: z.enum(['low', 'moderate', 'high', 'critical']).optional().default('moderate'),
  traffic_exposure_note: z.string().max(500).optional().nullable(),
  is_accident_prone: z
    .union([z.boolean(), z.string()])
    .transform((v) => v === true || v === 'true')
    .optional()
    .default(false),
  latitude: z.coerce.number().min(12.5).max(13.5, 'Latitude must be within Mangalore/DK region (12.5 - 13.5)'),
  longitude: z.coerce.number().min(74.4).max(75.5, 'Longitude must be within Mangalore/DK region (74.4 - 75.5)'),
  address: z.string().max(300).optional().nullable(),
  locality: z.string().max(120).optional().nullable(),
  ward: z.string().max(60).optional().nullable(),
  gps_accuracy_meters: z.coerce.number().min(0).max(50000).optional().nullable(),
  location_captured_at: z.string().optional().nullable(),
  location_permission_status: z.string().max(40).optional().nullable(),
  evidence_capture_method: z.string().max(40).optional().nullable(),
});

export const validationVoteSchema = z.object({
  vote_type: z.enum(['confirm', 'flag']),
  reason: z.string().max(500).optional().nullable(),
});

export const inspectionSchema = z.object({
  master_issue_id: z.string().uuid(),
  verification_request_id: z.string().uuid().optional().nullable(),
  inspection_type: z.enum(['field', 'engineering']).default('field'),
  physical_observations: z.string().min(10, 'Inspection explanation must be at least 10 characters').max(2000),
  technical_notes: z.string().max(2000).optional().nullable(),
  recommended_method: z.string().max(500).optional().nullable(),
  estimated_repair_cost: z.coerce.number().min(0).optional().nullable(),
  estimated_duration_hours: z.coerce.number().int().min(1).optional().nullable(),
  inspection_outcome: z.enum(['issue_confirmed', 'issue_not_found']).optional(),
  verification_result: z.enum(['verified', 'needs_more_evidence', 'rejected', 'emergency_escalated']).optional(),
  actual_latitude: z.coerce.number().min(-90).max(90).optional().nullable(),
  actual_longitude: z.coerce.number().min(-180).max(180).optional().nullable(),
  gps_accuracy_meters: z.coerce.number().min(0).max(50000).optional().nullable(),
  location_captured_at: z.string().optional().nullable(),
  reverse_geocoded_address: z.string().max(400).optional().nullable(),
});

export const overridePrioritySchema = z.object({
  risk_score: z.coerce.number().min(0).max(100),
  priority_level: z.enum(['emergency', 'critical', 'high', 'medium', 'low']),
  recommended_action: z.enum([
    'immediate_safety_escalation',
    'urgent_verification',
    'priority_repair',
    'scheduled_maintenance',
    'routine_monitoring',
    'request_additional_evidence',
  ]),
  reason: z.string().min(10, 'Mandatory override reason must be at least 10 characters').max(1000),
});

export const createWorkOrderSchema = z.object({
  master_issue_id: z.string().uuid(),
  department_id: z.string().uuid().optional().nullable(),
  title: z.string().min(5).max(250),
  work_description: z.string().min(10).max(2000),
  estimated_cost: z.coerce.number().min(0),
  approved_budget: z.coerce.number().min(0).optional(),
  start_date: z.string().optional().nullable(),
  target_completion_date: z.string().optional().nullable(),
});

export const assignWorkOrderSchema = z.object({
  team_id: z.string().uuid().optional().nullable(),
  contractor_id: z.string().uuid().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

export const workProgressSchema = z.object({
  progress_percent: z.coerce.number().int().min(0).max(100),
  status_note: z.string().min(5).max(1000),
  materials_used: z.array(z.string()).optional().default([]),
  actual_cost_incurred: z.coerce.number().min(0).optional().default(0),
  mark_completed: z.boolean().optional().default(false),
});

export const repairVerificationSchema = z.object({
  verification_status: z.enum(['approved_resolved', 'rejected_reopen']),
  observations: z.string().min(5).max(1000),
});

export const followedLocationSchema = z.object({
  label: z.string().min(2).max(100),
  locality: z.string().min(2).max(100),
  ward: z.string().max(60).optional().nullable(),
  latitude: z.coerce.number().min(12.5).max(13.5),
  longitude: z.coerce.number().min(74.4).max(75.5),
  radius_meters: z.coerce.number().int().min(200).max(5000).default(1000),
});

export const adminCreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  full_name: z.string().min(2).max(120),
  phone: z.string().max(20).optional().nullable(),
  role: z.enum([
    'citizen',
    'government_admin',
    'department_officer',
    'field_inspector',
    'engineer',
    'maintenance_supervisor',
    'contractor',
    'auditor',
  ]),
  department_id: z.string().uuid().optional().nullable(),
  locality: z.string().max(120).optional().nullable(),
});

export const citizenLocationSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  accuracy_meters: z.coerce.number().min(0).max(50000).optional().nullable(),
  captured_at: z.string().optional().nullable(),
  permission_status: z.enum(['granted', 'denied', 'prompt', 'unavailable']).optional().default('granted'),
});

export const communityVoteSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
});
