import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeById,
  shouldEmitAuditLogEvent,
  resolveRealtimeConnectionState,
} from '../src/utils/realtimeHelpers.js';

test('dedupeById removes duplicate IDs and invalid records while preserving order', () => {
  const list = [
    { id: 'n-1', title: 'New Citizen Report' },
    { id: 'n-2', title: 'Confirmation 1/2' },
    { id: 'n-1', title: 'Duplicate Alert' },
    null,
    { title: 'Missing id' },
    { id: 'n-3', title: 'Issue Verified by Community' },
  ];
  const deduped = dedupeById(list);
  assert.deepEqual(
    deduped.map((x) => x.id),
    ['n-1', 'n-2', 'n-3']
  );
  assert.equal(deduped[0].title, 'New Citizen Report');
});

test('shouldEmitAuditLogEvent allows only field_verification_request audit records', () => {
  assert.equal(
    shouldEmitAuditLogEvent({ new: { entity_type: 'field_verification_request' } }),
    true
  );
  assert.equal(shouldEmitAuditLogEvent({ new: { entity_type: 'master_issue' } }), false);
  assert.equal(shouldEmitAuditLogEvent(null), false);
});

test('resolveRealtimeConnectionState handles connected, reconnecting, and offline states', () => {
  assert.equal(resolveRealtimeConnectionState('SUBSCRIBED', true), 'connected');
  assert.equal(resolveRealtimeConnectionState('CHANNEL_ERROR', true), 'reconnecting');
  assert.equal(resolveRealtimeConnectionState('TIMED_OUT', false), 'disconnected');
  assert.equal(resolveRealtimeConnectionState('CLOSED', true), 'disconnected');
});
