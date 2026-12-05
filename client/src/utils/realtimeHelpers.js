/**
 * Deduplicates an array of database records (notifications, issues, requests) by `id`,
 * preserving first-seen order without mutating the input array.
 */
export function dedupeById(items = []) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * Filters Realtime `audit_logs` INSERT payloads to only field verification updates,
 * keeping other audit writes from triggering unnecessary UI refreshes.
 */
export function shouldEmitAuditLogEvent(payload) {
  return payload?.new?.entity_type === 'field_verification_request';
}

/**
 * Resolves the human-readable connection badge state from WebSocket status and browser online status.
 */
export function resolveRealtimeConnectionState(channelStatus, isOnline = true) {
  if (channelStatus === 'SUBSCRIBED') return 'connected';
  if (channelStatus === 'CHANNEL_ERROR' || channelStatus === 'TIMED_OUT') {
    return isOnline ? 'reconnecting' : 'disconnected';
  }
  if (channelStatus === 'CLOSED') return 'disconnected';
  return isOnline ? 'connecting' : 'disconnected';
}
