import api from './api';

const STORAGE_KEY = 'kudla_fcm_device_state_v1';

function readStoredState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStoredState(state) {
  try {
    if (!state) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors in restricted webviews
  }
}

function detectNativeBridge() {
  if (typeof window === 'undefined') return null;
  if (window.KudlaAndroidFCM) return { kind: 'kudla_android', bridge: window.KudlaAndroidFCM };
  if (window.AndroidBridge && typeof window.AndroidBridge.getFcmToken === 'function') {
    return { kind: 'android_bridge', bridge: window.AndroidBridge };
  }
  const capPush = window.Capacitor?.Plugins?.PushNotifications;
  if (capPush) return { kind: 'capacitor', bridge: capPush };
  return null;
}

export async function requestAndroidNotificationPermission() {
  const detected = detectNativeBridge();
  if (!detected) {
    return { supported: false, permission: typeof Notification !== 'undefined' ? Notification.permission : 'unavailable' };
  }

  try {
    if (detected.kind === 'capacitor') {
      const res = await detected.bridge.requestPermissions();
      return { supported: true, permission: res?.receive || 'prompt' };
    }
    if (typeof detected.bridge.requestPermission === 'function') {
      const result = await Promise.resolve(detected.bridge.requestPermission());
      return { supported: true, permission: result || 'prompt' };
    }
    if (typeof detected.bridge.requestNotificationPermission === 'function') {
      const result = await Promise.resolve(detected.bridge.requestNotificationPermission());
      return { supported: true, permission: result || 'prompt' };
    }
  } catch (err) {
    console.warn('[FCM Bridge] Permission request error:', err?.message || err);
    return { supported: true, permission: 'denied', error: err?.message };
  }

  return { supported: true, permission: 'unknown' };
}

export async function registerFcmTokenWithBackend({
  userId,
  token,
  platform = 'android',
  appPackageId = 'kudla.eureka.com',
  deviceId = null,
  deviceName = null,
}) {
  if (!userId || !token || String(token).trim().length < 20) {
    return { registered: false, reason: 'missing_user_or_token' };
  }

  const cleanToken = String(token).trim();
  const prev = readStoredState();
  if (prev && prev.userId === userId && prev.token === cleanToken && prev.syncedAt) {
    return { registered: true, deduplicated: true };
  }

  const response = await api.post('/notifications/device-token', {
    fcm_token: cleanToken,
    platform,
    app_package_id: appPackageId,
    device_id: deviceId || undefined,
    device_name: deviceName || undefined,
  });

  writeStoredState({
    userId,
    token: cleanToken,
    platform,
    appPackageId,
    deviceId,
    syncedAt: new Date().toISOString(),
  });

  return { registered: true, device: response.data?.data?.device || null };
}

export async function refreshFcmTokenWithBackend({
  userId,
  newToken,
  platform = 'android',
  appPackageId = 'kudla.eureka.com',
  deviceId = null,
  deviceName = null,
}) {
  if (!userId || !newToken || String(newToken).trim().length < 20) return null;
  const cleanNew = String(newToken).trim();
  const prev = readStoredState();
  const oldToken = prev?.userId === userId && prev?.token && prev.token !== cleanNew ? prev.token : undefined;

  const response = await api.patch('/notifications/device-token/refresh', {
    old_token: oldToken,
    new_token: cleanNew,
    platform,
    app_package_id: appPackageId,
    device_id: deviceId || prev?.deviceId || undefined,
    device_name: deviceName || undefined,
  });

  writeStoredState({
    userId,
    token: cleanNew,
    platform,
    appPackageId,
    deviceId: deviceId || prev?.deviceId || null,
    syncedAt: new Date().toISOString(),
  });

  return response.data?.data?.device || null;
}

export async function unregisterFcmTokenOnLogout() {
  const stored = readStoredState();
  let token = stored?.token || null;
  let deviceId = stored?.deviceId || null;

  const detected = detectNativeBridge();
  if (!token && detected) {
    try {
      if (typeof detected.bridge.getToken === 'function') token = await Promise.resolve(detected.bridge.getToken());
      else if (typeof detected.bridge.getFcmToken === 'function') token = await Promise.resolve(detected.bridge.getFcmToken());
    } catch {
      // Ignore bridge lookup errors during logout
    }
  }

  writeStoredState(null);

  if (!token && !deviceId) return { unregistered: false };
  try {
    await api.post('/notifications/device-token/unregister', {
      fcm_token: token || undefined,
      device_id: deviceId || undefined,
      reason: 'user_logout',
    });
    return { unregistered: true };
  } catch (err) {
    console.warn('[FCM Bridge] Logout unregister warning:', err?.message || err);
    return { unregistered: false };
  }
}

/**
 * Connects external Android wrapper / Capacitor / postMessage bridges to the React app
 * without assuming any specific packager or blocking when running in standard desktop browser.
 */
export function attachPushBridgeListeners({ userId, onForegroundPush, onNotificationTap } = {}) {
  if (typeof window === 'undefined') return () => {};

  const handleToken = async (payload, isRefresh = false) => {
    const token = typeof payload === 'string' ? payload : payload?.fcm_token || payload?.token || payload?.value;
    if (!token || !userId) return;
    const meta = typeof payload === 'object' && payload ? payload : {};
    try {
      if (isRefresh) {
        await refreshFcmTokenWithBackend({
          userId,
          newToken: token,
          platform: meta.platform || 'android',
          appPackageId: meta.app_package_id || 'kudla.eureka.com',
          deviceId: meta.device_id || null,
          deviceName: meta.device_name || null,
        });
      } else {
        await registerFcmTokenWithBackend({
          userId,
          token,
          platform: meta.platform || 'android',
          appPackageId: meta.app_package_id || 'kudla.eureka.com',
          deviceId: meta.device_id || null,
          deviceName: meta.device_name || null,
        });
      }
    } catch (err) {
      console.error('[FCM Bridge] Token sync failed:', err?.message || err);
    }
  };

  // Global callback callable directly by native Android WebView evaluateJavascript(...)
  window.onKudlaFcmToken = (tokenOrObj, meta = {}) => {
    const payload = typeof tokenOrObj === 'string' ? { ...meta, token: tokenOrObj } : tokenOrObj;
    handleToken(payload, Boolean(meta?.refresh));
  };

  window.onKudlaPushNotification = (payload) => {
    window.dispatchEvent(new CustomEvent('kudla:notifications-updated', { detail: payload }));
    if (payload?.tapped && onNotificationTap) {
      onNotificationTap(payload);
    } else if (onForegroundPush) {
      onForegroundPush(payload);
    }
  };

  const onTokenEvent = (e) => handleToken(e?.detail, false);
  const onRefreshEvent = (e) => handleToken(e?.detail, true);
  const onMessage = (e) => {
    const msg = e?.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'KUDLA_FCM_TOKEN') handleToken(msg, false);
    else if (msg.type === 'KUDLA_FCM_TOKEN_REFRESH') handleToken(msg, true);
    else if (msg.type === 'KUDLA_PUSH_RECEIVED') {
      window.dispatchEvent(new CustomEvent('kudla:notifications-updated', { detail: msg.payload || msg }));
      onForegroundPush?.(msg.payload || msg);
    } else if (msg.type === 'KUDLA_PUSH_TAP') {
      onNotificationTap?.(msg.payload || msg);
    }
  };

  window.addEventListener('kudla:fcm-token', onTokenEvent);
  window.addEventListener('kudla:fcm-token-refresh', onRefreshEvent);
  window.addEventListener('message', onMessage);

  // Pull synchronous/async token from native bridge if already initialized on Android
  const detected = detectNativeBridge();
  const capCleanups = [];

  if (detected && userId) {
    (async () => {
      try {
        if (detected.kind === 'capacitor') {
          const cap = detected.bridge;
          const perm = await cap.checkPermissions();
          if (perm?.receive !== 'granted') {
            await cap.requestPermissions();
          }
          await cap.register();
          const h1 = await cap.addListener('registration', (tok) => handleToken({ token: tok?.value, platform: 'android' }, false));
          const h2 = await cap.addListener('pushNotificationReceived', (notif) => {
            window.dispatchEvent(new CustomEvent('kudla:notifications-updated', { detail: notif }));
            onForegroundPush?.(notif);
          });
          const h3 = await cap.addListener('pushNotificationActionPerformed', (action) => {
            onNotificationTap?.(action?.notification?.data || action?.notification);
          });
          const h4 = await cap.addListener('registrationError', (err) => {
            console.error('[FCM Bridge] Native registration error:', err);
          });
          capCleanups.push(h1, h2, h3, h4);
        } else {
          const rawToken =
            typeof detected.bridge.getToken === 'function'
              ? await Promise.resolve(detected.bridge.getToken())
              : typeof detected.bridge.getFcmToken === 'function'
              ? await Promise.resolve(detected.bridge.getFcmToken())
              : null;
          if (rawToken) {
            await handleToken({ token: rawToken, platform: 'android' }, false);
          }
        }
      } catch (err) {
        console.warn('[FCM Bridge] Native bridge startup warning:', err?.message || err);
      }
    })();
  }

  return () => {
    window.removeEventListener('kudla:fcm-token', onTokenEvent);
    window.removeEventListener('kudla:fcm-token-refresh', onRefreshEvent);
    window.removeEventListener('message', onMessage);
    capCleanups.forEach((handle) => handle?.remove?.());
  };
}
