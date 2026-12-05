import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../services/supabase';
import { OFFICIAL_ROLES, useAuth } from './AuthContext';
import {
  resolveRealtimeConnectionState,
  shouldEmitAuditLogEvent,
} from '../utils/realtimeHelpers';

const RealtimeContext = createContext({
  connectionState: 'disconnected',
  isConnected: false,
  lastSyncedAt: null,
  subscribeTable: () => () => {},
});

export function RealtimeProvider({ children }) {
  const { user, profile } = useAuth();
  const [connectionState, setConnectionState] = useState('disconnected');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const listenersRef = useRef(new Map()); // table -> Set<fn>
  const wasDisconnectedRef = useRef(false);

  const emit = useCallback((table, payload) => {
    setLastSyncedAt(new Date().toISOString());
    const set = listenersRef.current.get(table);
    if (set) {
      set.forEach((cb) => {
        try {
          cb(payload);
        } catch {
          // Isolate listener errors
        }
      });
    }
    const allSet = listenersRef.current.get('*');
    if (allSet) {
      allSet.forEach((cb) => {
        try {
          cb({ table, payload });
        } catch {
          // Isolate listener errors
        }
      });
    }
  }, []);

  const subscribeTable = useCallback((tables, cb) => {
    const list = Array.isArray(tables) ? tables : [tables];
    list.forEach((t) => {
      if (!listenersRef.current.has(t)) listenersRef.current.set(t, new Set());
      listenersRef.current.get(t).add(cb);
    });
    return () => {
      list.forEach((t) => {
        const set = listenersRef.current.get(t);
        if (set) {
          set.delete(cb);
          if (set.size === 0) listenersRef.current.delete(t);
        }
      });
    };
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !user?.id || !profile?.id) {
      setConnectionState('disconnected');
      return undefined;
    }

    const isOfficial = OFFICIAL_ROLES.includes(profile.role);
    setConnectionState(navigator.onLine ? 'connecting' : 'disconnected');

    const channel = supabase.channel(`kudla-sync-${profile.id}`, {
      config: { broadcast: { self: false } },
    });

    // All authenticated users receive real-time private notifications
    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${profile.id}`,
      },
      (payload) => emit('notifications', payload)
    );

    if (isOfficial) {
      for (const tbl of [
        'master_issues',
        'reports',
        'community_verification_votes',
        'community_validations',
        'inspections',
        'work_orders',
        'field_verification_requests',
      ]) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table: tbl }, (payload) =>
          emit(tbl, payload)
        );
      }

      // Listen for audit_logs writes to support fallback verification assignments cleanly
      channel.on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'audit_logs' },
        (payload) => {
          if (shouldEmitAuditLogEvent(payload)) {
            emit('audit_logs', payload);
          }
        }
      );
    } else {
      // Citizens see live updates on their own reports and assigned nearby verification tasks
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'reports',
          filter: `reporter_id=eq.${profile.id}`,
        },
        (payload) => emit('reports', payload)
      );
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'community_verification_requests',
          filter: `citizen_user_id=eq.${profile.id}`,
        },
        (payload) => emit('community_verification_requests', payload)
      );
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'community_verification_votes' },
        (payload) => emit('community_verification_votes', payload)
      );
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_issues' },
        (payload) => emit('master_issues', payload)
      );
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'followed_locations',
          filter: `user_id=eq.${profile.id}`,
        },
        (payload) => emit('followed_locations', payload)
      );
    }

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setConnectionState(resolveRealtimeConnectionState(status, navigator.onLine));
        if (wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          emit('__reconnect__', { eventType: 'RECONNECTED' });
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        wasDisconnectedRef.current = true;
        setConnectionState(resolveRealtimeConnectionState(status, navigator.onLine));
      }
    });

    const handleOffline = () => {
      wasDisconnectedRef.current = true;
      setConnectionState('disconnected');
    };
    const handleOnline = () => {
      setConnectionState('reconnecting');
      wasDisconnectedRef.current = false;
      emit('__reconnect__', { eventType: 'ONLINE' });
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        emit('__reconnect__', { eventType: 'VISIBLE' });
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      supabase.removeChannel(channel);
    };
  }, [user?.id, profile?.id, profile?.role, emit]);

  return (
    <RealtimeContext.Provider
      value={{
        connectionState,
        isConnected: connectionState === 'connected',
        lastSyncedAt,
        subscribeTable,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}

/**
 * Registers a debounced callback for PostgreSQL Realtime changes on `tables`
 * plus automatic catch-up refresh on browser/WebSocket reconnect.
 */
export function useRealtimeRefresh(tables, onRefresh, deps = [], options = {}) {
  const { subscribeTable } = useRealtime();
  const { debounceMs = 250, refreshOnReconnect = true } = options;
  const callbackRef = useRef(onRefresh);
  callbackRef.current = onRefresh;

  useEffect(() => {
    let timer = null;
    const watched = refreshOnReconnect ? [...(Array.isArray(tables) ? tables : [tables]), '__reconnect__'] : tables;
    const unsub = subscribeTable(watched, (payload) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        callbackRef.current?.(payload);
      }, debounceMs);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribeTable, debounceMs, refreshOnReconnect, ...deps]);
}
