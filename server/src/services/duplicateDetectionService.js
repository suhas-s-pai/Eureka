import { supabaseAdmin } from '../config/supabase.js';
import { haversineDistanceMeters, textSimilarity } from '../utils/geo.js';

// Configurable category-specific proximity thresholds (in meters)
const CATEGORY_RADIUS_METERS = {
  'roads-potholes': 60,
  'damaged-footpaths': 60,
  'electrical-hazards': 80,
  'streetlight-failures': 120,
  'drainage-blockages': 100,
  'waterlogging-flooding': 150,
  'water-pipeline-leakage': 100,
  'water-supply-disruptions': 250,
  'garbage-overflow': 100,
  'damaged-bridges': 150,
  'fallen-trees': 100,
  'public-building-damage': 120,
  'other-infrastructure': 100,
};

/**
 * Finds whether a new report matches an existing open master issue in the SAME category
 * within configurable GPS proximity and description similarity.
 * Does NOT merge distinct problems just because they are nearby if descriptions diverge strongly.
 */
export async function detectDuplicateMasterIssue({
  categoryId,
  categorySlug,
  latitude,
  longitude,
  description,
}) {
  if (!supabaseAdmin) return null;

  const radiusMeters = CATEGORY_RADIUS_METERS[categorySlug] || 100;

  // Only consolidate into non-demo issues that are still in community_verification
  // so new citizen reports NEVER bypass the mandatory 2-citizen verification gate.
  const { data: candidates, error } = await supabaseAdmin
    .from('master_issues')
    .select('id, issue_code, title, description, latitude, longitude, status, report_count, category_id')
    .eq('category_id', categoryId)
    .eq('is_demo_data', false)
    .eq('status', 'community_verification');

  if (error || !candidates?.length) return null;

  let bestMatch = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    const distance = haversineDistanceMeters(
      latitude,
      longitude,
      candidate.latitude,
      candidate.longitude
    );

    if (distance <= radiusMeters) {
      const descSim = textSimilarity(description, `${candidate.title} ${candidate.description || ''}`);
      // Proximity score (0..1) + Description similarity (0..1)
      const proximityScore = 1 - distance / radiusMeters;
      const combinedScore = Number(((proximityScore * 0.65 + descSim * 0.35) * 100).toFixed(2));

      // Require either very close GPS (< 25m) or reasonable combined score (>= 45%)
      if ((distance <= 25 || combinedScore >= 45) && combinedScore > bestScore) {
        bestScore = combinedScore;
        bestMatch = {
          masterIssue: candidate,
          distanceMeters: Number(distance.toFixed(2)),
          similarityScore: combinedScore,
          linkType: combinedScore >= 65 ? 'duplicate' : 'supporting',
          reviewStatus: combinedScore >= 65 ? 'auto_linked' : 'pending_review',
        };
      }
    }
  }

  return bestMatch;
}
