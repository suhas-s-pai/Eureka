import { supabaseAdmin, createUserClient } from '../config/supabase.js';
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

    // Use supabaseAdmin (service_role) first; if 42501 occurs (e.g., service_role lacks grant
    // or non-service key configured), fall back to user-scoped authenticated client (Bearer token).
    let db = supabaseAdmin;
    let { data: profile, error: profileError } = await db
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profileError && profileError.code === '42501') {
      console.warn('[Auth] supabaseAdmin hit 42501 on profiles; retrying with authenticated user session.');
      db = createUserClient(token);
      const retry = await db
        .from('profiles')
        .select('*')
        .eq('id', data.user.id)
        .maybeSingle();
      profile = retry.data;
      profileError = retry.error;
    }

    if (profileError) {
      console.error('[Auth] Profile lookup by id failed:', {
        code: profileError.code,
        message: profileError.message,
      });
      return sendError(
        res,
        `Could not query user profile (${profileError.code || 'DB_ERROR'}: ${profileError.message}).`,
        500
      );
    }

    const userEmail = (data.user.email || data.user.user_metadata?.email || '').trim();

    // Prevent duplicate profiles if user signed in via Google OAuth after email/password
    if (!profile && userEmail) {
      const { data: byEmail, error: emailErr } = await db
        .from('profiles')
        .select('*')
        .ilike('email', userEmail)
        .maybeSingle();

      if (emailErr) {
        console.error('[Auth] Profile lookup by email failed:', {
          code: emailErr.code,
          message: emailErr.message,
        });
      }
      profile = byEmail || null;
    }

    // Auto-create citizen profile if missing (first-time Google OAuth)
    if (!profile) {
      if (!userEmail) {
        return sendError(res, 'Could not initialize user profile: authenticated account has no email.', 400);
      }

      const { data: created, error: createErr } = await db
        .from('profiles')
        .insert({
          id: data.user.id,
          full_name:
            data.user.user_metadata?.full_name ||
            data.user.user_metadata?.name ||
            userEmail.split('@')[0] ||
            'Citizen',
          email: userEmail,
          role: ROLES.CITIZEN, // Never auto-grant government/admin/worker roles
          locality: 'Mangalore',
          account_status: 'active',
        })
        .select('*')
        .single();

      if (createErr) {
        // Handle concurrent request race or existing email conflict (23505) without overwriting roles
        if (createErr.code === '23505') {
          const { data: existingById } = await db
            .from('profiles')
            .select('*')
            .eq('id', data.user.id)
            .maybeSingle();

          const existing =
            existingById ||
            (
              await db
                .from('profiles')
                .select('*')
                .ilike('email', userEmail)
                .maybeSingle()
            ).data;

          if (existing) {
            profile = existing;
          }
        }

        if (!profile) {
          console.error('[Auth] Profile initialization failed:', {
            code: createErr.code,
            message: createErr.message,
            hint: createErr.hint,
          });
          return sendError(
            res,
            `Could not initialize user profile (${createErr.code || 'INSERT_ERROR'}: ${createErr.message}).`,
            403
          );
        }
      } else {
        profile = created;
      }
    }

    if (profile.account_status !== 'active' && !req.originalUrl.includes('/auth/me')) {
      return sendError(res, `Account is currently ${profile.account_status}. Contact an administrator.`, 403);
    }

    req.user = data.user;
    req.profile = profile;
    req.accessToken = token;
    req.dbClient = db;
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
