import { supabaseAdmin } from '../config/supabase.js';
import { env } from '../config/env.js';
import { sendError } from '../utils/apiResponse.js';

export const ROLES = {
  CITIZEN: 'citizen',
  GOVERNMENT_ADMIN: 'government_admin',
  DEPARTMENT_OFFICER: 'department_officer',
  FIELD_INSPECTOR: 'field_inspector',
  ENGINEER: 'engineer',
  MAINTENANCE_SUPERVISOR: 'maintenance_supervisor',
  CONTRACTOR: 'contractor',
  AUDITOR: 'auditor',
};

export const OFFICIAL_ROLES = [
  ROLES.GOVERNMENT_ADMIN,
  ROLES.DEPARTMENT_OFFICER,
  ROLES.FIELD_INSPECTOR,
  ROLES.ENGINEER,
  ROLES.MAINTENANCE_SUPERVISOR,
  ROLES.CONTRACTOR,
  ROLES.AUDITOR,
];

export const ROLE_PERMISSIONS = {
  citizen: ['report:create', 'report:read_own', 'issue:read_public', 'validation:vote', 'location:follow', 'profile:manage_own'],
  government_admin: ['users:manage', 'departments:manage', 'jurisdictions:manage', 'intelligence:configure', 'intelligence:override', 'issues:read_all', 'work_orders:manage', 'budgets:manage', 'audit:read'],
  department_officer: ['issues:read_department', 'intelligence:read', 'intelligence:override', 'work_orders:create', 'work_orders:approve', 'budgets:read'],
  field_inspector: ['inspections:create', 'inspections:read', 'repair:verify', 'issues:read_all'],
  engineer: ['inspections:create_technical', 'inspections:read', 'intelligence:read', 'work_orders:estimate'],
  maintenance_supervisor: ['teams:manage', 'work_orders:assign', 'repair:verify', 'issues:read_all'],
  contractor: ['work_orders:read_assigned', 'work_progress:update'],
  auditor: ['audit:read', 'budgets:read', 'analytics:read', 'issues:read_all'],
};

export function requireSupabase(req, res, next) {
  if (!env.isSupabaseConfigured || !supabaseAdmin) {
    return sendError(
      res,
      'Supabase is not configured. Please set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in server/.env.',
      503
    );
  }
  return next();
}

export async function authenticate(req, res, next) {
  if (!env.isSupabaseConfigured || !supabaseAdmin) {
    return sendError(res, 'Supabase is not configured on the server.', 503);
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return sendError(res, 'Authentication required. Missing Bearer token.', 401);
  }

  const token = authHeader.split(' ')[1];
  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data?.user) {
      return sendError(res, 'Invalid or expired authentication token.', 401);
    }

    let { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .maybeSingle();

    // Prevent duplicate profiles if user signed in via Google OAuth after email/password
    if (!profile && data.user.email) {
      const { data: byEmail } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('email', data.user.email)
        .maybeSingle();
      profile = byEmail;
    }

    // Auto-create citizen profile if missing (e.g., first-time OAuth before trigger)
    if (!profile) {
      const { data: created, error: createErr } = await supabaseAdmin
        .from('profiles')
        .insert({
          id: data.user.id,
          full_name:
            data.user.user_metadata?.full_name ||
            data.user.user_metadata?.name ||
            data.user.email?.split('@')[0] ||
            'Citizen',
          email: data.user.email,
          role: ROLES.CITIZEN,
          locality: 'Mangalore',
          account_status: 'active',
        })
        .select('*')
        .single();

      if (createErr) {
        return sendError(res, 'Could not initialize user profile.', 403);
      }
      profile = created;
    }

    if (profile.account_status !== 'active' && !req.originalUrl.includes('/auth/me')) {
      return sendError(res, `Account is currently ${profile.account_status}. Contact an administrator.`, 403);
    }

    req.user = data.user;
    req.profile = profile;
    req.accessToken = token;
    return next();
  } catch (err) {
    return next(err);
  }
}

export async function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ') || !supabaseAdmin) {
    return next();
  }
  const token = authHeader.split(' ')[1];
  try {
    const { data } = await supabaseAdmin.auth.getUser(token);
    if (data?.user) {
      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('id', data.user.id)
        .single();
      if (profile && profile.account_status === 'active') {
        req.user = data.user;
        req.profile = profile;
      }
    }
  } catch {
    // Ignore invalid optional token
  }
  return next();
}

export function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.profile) {
      return sendError(res, 'Authentication required.', 401);
    }
    if (!allowedRoles.includes(req.profile.role)) {
      return sendError(
        res,
        `Access denied. Role '${req.profile.role}' is not authorized for this action.`,
        403
      );
    }
    return next();
  };
}
