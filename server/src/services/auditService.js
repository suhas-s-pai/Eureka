import { supabaseAdmin } from '../config/supabase.js';

/**
 * Append an immutable record to public.audit_logs.
 */
export async function logAudit({
  user = null,
  action,
  entityType,
  entityId = null,
  relatedIssueId = null,
  previousValue = null,
  newValue = null,
  reason = null,
  approvalInfo = null,
}) {
  if (!supabaseAdmin) return;
  try {
    const res = await supabaseAdmin.from('audit_logs').insert({
      user_id: user?.id || null,
      user_email: user?.email || 'system',
      user_role: user?.role || 'system',
      action,
      entity_type: entityType,
      entity_id: entityId,
      related_issue_id: relatedIssueId,
      previous_value: previousValue,
      new_value: newValue,
      reason,
      approval_info: approvalInfo,
    });
    if (res?.error) {
      console.warn(
        '[AuditService] Audit insert failed:',
        JSON.stringify({
          operation: 'INSERT audit_logs',
          action,
          entityType,
          code: res.error.code || null,
          message: res.error.message || null,
          details: res.error.details || null,
          hint: res.error.hint || null,
        })
      );
    }
  } catch (err) {
    console.error('[AuditService] Failed to write audit log:', err?.message || err);
  }
}
