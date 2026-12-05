import api from './api';
import {
  normalizeFrequentPlacePayload,
} from './frequentLocationsHelpers';

export * from './frequentLocationsHelpers';

export async function listFrequentLocations() {
  const { data } = await api.get('/followed-locations');
  return data?.data?.locations || [];
}

export async function createFrequentLocation(place) {
  const { data } = await api.post('/followed-locations', normalizeFrequentPlacePayload(place));
  return data?.data?.location;
}

export async function batchCreateFrequentLocations(places) {
  const payload = { locations: (places || []).map(normalizeFrequentPlacePayload) };
  const { data } = await api.post('/followed-locations/batch', payload);
  return data?.data?.locations || [];
}

export async function updateFrequentLocation(id, updates) {
  const clean = { ...updates };
  if (clean.radius_meters !== undefined) {
    const { clampRadiusMeters } = await import('./frequentLocationsHelpers');
    clean.radius_meters = clampRadiusMeters(clean.radius_meters);
  }
  const { data } = await api.patch(`/followed-locations/${id}`, clean);
  return data?.data?.location;
}

export async function deleteFrequentLocation(id) {
  const { data } = await api.delete(`/followed-locations/${id}`);
  return data?.data;
}
