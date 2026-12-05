import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser window.localStorage shim for testing onboarding persistence helpers
const storage = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  },
};

const {
  clampRadiusMeters,
  normalizeFrequentPlacePayload,
  searchMangalorePlaces,
  savePendingOnboardingLocations,
  getPendingOnboardingLocations,
  clearPendingOnboardingLocations,
  dismissOnboardingPrompt,
  isOnboardingPromptDismissed,
} = await import('../src/services/frequentLocationsHelpers.js');

test('Frontend clampRadiusMeters and normalizeFrequentPlacePayload strictly enforce 50m..1,000m limit', () => {
  assert.equal(clampRadiusMeters(0), 1000);
  assert.equal(clampRadiusMeters(-250), 1000);
  assert.equal(clampRadiusMeters(null), 1000);
  assert.equal(clampRadiusMeters(25), 50);
  assert.equal(clampRadiusMeters(2500), 1000);
  assert.equal(clampRadiusMeters(650), 650);

  const normalized = normalizeFrequentPlacePayload({
    label: '  College ',
    locality: ' Kadri ',
    latitude: 12.88561234,
    longitude: 74.85601234,
    radius_meters: 5000,
    notify_new_issues: false,
    notify_repairs: true,
  });

  assert.equal(normalized.label, 'College');
  assert.equal(normalized.locality, 'Kadri');
  assert.equal(normalized.latitude, 12.885612);
  assert.equal(normalized.longitude, 74.856012);
  assert.equal(normalized.radius_meters, 1000);
  assert.equal(normalized.notify_new_issues, false);
  assert.equal(normalized.notify_repairs, true);
});

test('Frontend place search combines Mangalore presets and bounded Nominatim results with offline fallback', async () => {
  const presetsOnly = await searchMangalorePlaces('Bejai', null);
  assert.ok(presetsOnly.some((p) => p.name === 'Bejai'));

  const mockFetch = async () => ({
    ok: true,
    json: async () => [
      { lat: '12.9012', lon: '74.8321', display_name: 'KPT Junction, Kadri, Mangaluru, Karnataka' },
      { lat: '19.0760', lon: '72.8777', display_name: 'Mumbai (outside Mangalore bounds)' },
    ],
  });
  const merged = await searchMangalorePlaces('KPT Junction', mockFetch);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'KPT Junction');

  // Offline / network error falls back cleanly without throwing
  const fallback = await searchMangalorePlaces('Hampankatta', async () => {
    throw new Error('Offline');
  });
  assert.ok(fallback.some((p) => p.name === 'Hampankatta'));
});

test('Frontend onboarding pending locations queue and skip prompt state persist and clear cleanly', () => {
  const sample = [{ label: 'Home', locality: 'Bejai', latitude: 12.8872, longitude: 74.8415, radius_meters: 800 }];
  savePendingOnboardingLocations(sample);
  assert.equal(getPendingOnboardingLocations().length, 1);
  clearPendingOnboardingLocations();
  assert.equal(getPendingOnboardingLocations().length, 0);

  assert.equal(isOnboardingPromptDismissed('user-1'), false);
  dismissOnboardingPrompt('user-1');
  assert.equal(isOnboardingPromptDismissed('user-1'), true);
});
