import api from './api';

/**
 * Location service structured for both Browser Geolocation and future Capacitor Geolocation.
 * Never fabricates coordinates or tracks location continuously in the background.
 */
export async function captureCurrentGpsPosition() {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    const err = new Error('Location access requires HTTPS or localhost.');
    err.code = 'INSECURE_CONTEXT';
    throw err;
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    const err = new Error('Geolocation is not supported by your browser.');
    err.code = 'UNSUPPORTED';
    throw err;
  }

  let permissionStatus = 'granted';
  try {
    if (navigator.permissions?.query) {
      const p = await navigator.permissions.query({ name: 'geolocation' });
      permissionStatus = p.state || 'granted';
    }
  } catch {
    // Permissions API not available on all browsers
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy_meters: Math.round(pos.coords.accuracy || 0),
          captured_at: new Date().toISOString(),
          permission_status: permissionStatus === 'denied' ? 'denied' : 'granted',
        });
      },
      (geoErr) => {
        if (geoErr.code === 1) {
          const err = new Error(
            'Location permission was denied. Nearby verification notifications require location permission. You can enable it anytime in your browser site settings.'
          );
          err.code = 'PERMISSION_DENIED';
          reject(err);
        } else if (geoErr.code === 2) {
          const err = new Error('GPS position is currently unavailable. Move to an open area and try again.');
          err.code = 'POSITION_UNAVAILABLE';
          reject(err);
        } else {
          const err = new Error('Location request timed out. Please retry.');
          err.code = 'TIMEOUT';
          reject(err);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  });
}

export async function getCitizenLocationStatus() {
  const { data } = await api.get('/community-verification/location');
  return data.data;
}

export async function saveCitizenLocation(coords) {
  const { data } = await api.put('/community-verification/location', coords);
  return data.data;
}
