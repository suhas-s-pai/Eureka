export const MAX_FREQUENT_RADIUS_METERS = 1000;
export const MIN_FREQUENT_RADIUS_METERS = 50;

export const FREQUENT_PLACE_LABELS = [
  'Home',
  'College',
  'Workplace',
  'Bus Stand',
  'Market',
  'Hospital',
];

export const MANGALORE_LOCALITY_PRESETS = [
  { name: 'Hampankatta', address: 'Hampankatta Circle, Mangaluru', lat: 12.8698, lng: 74.843 },
  { name: 'Kadri', address: 'Kadri Shivabagh, Mangaluru', lat: 12.8856, lng: 74.856 },
  { name: 'Bejai', address: 'Bejai KSRTC / Kapikad, Mangaluru', lat: 12.8872, lng: 74.8415 },
  { name: 'Kankanady', address: 'Kankanady Junction, Mangaluru', lat: 12.868, lng: 74.8615 },
  { name: 'Surathkal', address: 'Surathkal / NITK Junction, Mangaluru', lat: 12.9912, lng: 74.7938 },
  { name: 'Derebail', address: 'Derebail / Konchady, Mangaluru', lat: 12.9052, lng: 74.8355 },
  { name: 'Kavoor', address: 'Kavoor Junction, Mangaluru', lat: 12.9218, lng: 74.8551 },
  { name: 'Ullal', address: 'Ullal Town / Thokkottu, Mangaluru', lat: 12.8155, lng: 74.8572 },
  { name: 'Kottara', address: 'Kottara Chowki, NH-66, Mangaluru', lat: 12.9001, lng: 74.8286 },
  { name: 'Lalbagh', address: 'Lalbagh / MCC Office, Mangaluru', lat: 12.8819, lng: 74.8419 },
  { name: 'State Bank Bus Stand', address: 'State Bank Service Bus Stand, Mangaluru', lat: 12.8617, lng: 74.8359 },
  { name: 'Mangaladevi', address: 'Mangaladevi / Pandeshwar, Mangaluru', lat: 12.8562, lng: 74.8414 },
];

const PENDING_LOCATIONS_KEY = 'kudla_pending_frequent_locations';
const ONBOARDING_DISMISSED_PREFIX = 'kudla_frequent_onboarding_dismissed:';

export function clampRadiusMeters(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return MAX_FREQUENT_RADIUS_METERS;
  return Math.min(MAX_FREQUENT_RADIUS_METERS, Math.max(MIN_FREQUENT_RADIUS_METERS, Math.round(n)));
}

export function normalizeFrequentPlacePayload(place) {
  return {
    label: String(place?.label || '').trim(),
    locality: String(place?.locality || 'Mangalore').trim(),
    ward: place?.ward ? String(place.ward).trim() : null,
    address: place?.address ? String(place.address).trim() : null,
    latitude: Number(Number(place?.latitude).toFixed(6)),
    longitude: Number(Number(place?.longitude).toFixed(6)),
    radius_meters: clampRadiusMeters(place?.radius_meters ?? MAX_FREQUENT_RADIUS_METERS),
    notify_new_issues: place?.notify_new_issues !== false,
    notify_repairs: place?.notify_repairs !== false,
  };
}

/**
 * Searches curated Mangalore landmarks/localities first and supplements with OpenStreetMap Nominatim
 * bounded strictly within Mangalore (never fabricates coordinates).
 */
export async function searchMangalorePlaces(queryText, fetchImpl = typeof fetch === 'function' ? fetch : null) {
  const q = String(queryText || '').trim().toLowerCase();
  const localMatches = MANGALORE_LOCALITY_PRESETS.filter(
    (p) => !q || p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q)
  ).map((p) => ({
    name: p.name,
    address: p.address,
    locality: p.name,
    lat: p.lat,
    lng: p.lng,
    source: 'preset',
  }));

  if (!q || q.length < 3 || !fetchImpl) {
    return localMatches;
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&bounded=1&viewbox=74.74,13.05,74.98,12.75&q=${encodeURIComponent(
      `${queryText}, Mangaluru`
    )}`;
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return localMatches;
    const rows = await res.json();
    const osmMatches = (Array.isArray(rows) ? rows : [])
      .map((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 12.5 || lat > 13.5 || lng < 74.4 || lng > 75.5) {
          return null;
        }
        const shortName = String(item.display_name || '').split(',')[0]?.trim() || 'Mangalore Location';
        return {
          name: shortName,
          address: String(item.display_name || '').slice(0, 220),
          locality: shortName,
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          source: 'nominatim',
        };
      })
      .filter(Boolean);

    return [...localMatches, ...osmMatches].slice(0, 8);
  } catch {
    return localMatches;
  }
}

export function getPendingOnboardingLocations() {
  try {
    const raw = window.localStorage.getItem(PENDING_LOCATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePendingOnboardingLocations(locations) {
  try {
    if (!Array.isArray(locations) || locations.length === 0) {
      window.localStorage.removeItem(PENDING_LOCATIONS_KEY);
      return;
    }
    window.localStorage.setItem(PENDING_LOCATIONS_KEY, JSON.stringify(locations));
  } catch {
    // Ignore storage restriction
  }
}

export function clearPendingOnboardingLocations() {
  try {
    window.localStorage.removeItem(PENDING_LOCATIONS_KEY);
  } catch {
    // Ignore
  }
}

export function isOnboardingPromptDismissed(userId) {
  if (!userId) return true;
  try {
    return window.localStorage.getItem(`${ONBOARDING_DISMISSED_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

export function dismissOnboardingPrompt(userId) {
  if (!userId) return;
  try {
    window.localStorage.setItem(`${ONBOARDING_DISMISSED_PREFIX}${userId}`, '1');
  } catch {
    // Ignore
  }
}
