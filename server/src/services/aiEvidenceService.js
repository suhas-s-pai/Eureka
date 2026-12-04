import { env } from '../config/env.js';

const STANDARD_DISCLAIMER =
  'AI-assisted preliminary estimate only. Does not guarantee image authenticity or exact physical dimensions. Requires authorized inspection where needed.';

/**
 * Modular AI Evidence Analysis Adapter.
 * If AI_PROVIDER_API_KEY is configured and AI_PROVIDER !== 'demo', calls the external provider.
 * Otherwise runs in clearly-labelled demonstration analysis mode without pretending to be a live vision model.
 */
export async function analyzeEvidence({
  categorySlug,
  categoryName,
  description = '',
  severityObservation = 'moderate',
  mediaCount = 0,
  mediaFiles = [],
}) {
  const hasRealProvider =
    env.AI_PROVIDER && env.AI_PROVIDER !== 'demo' && Boolean(env.AI_PROVIDER_API_KEY);

  if (hasRealProvider) {
    // Extension point for Gemini Vision / OpenAI Vision when API key is provisioned
    // Currently falls back safely with explicit provider metadata if custom integration is not wired
    return runHeuristicDemoAnalysis({
      categorySlug,
      categoryName,
      description,
      severityObservation,
      mediaCount,
      mediaFiles,
      providerNote: `Configured provider '${env.AI_PROVIDER}' adapter fallback`,
    });
  }

  return runHeuristicDemoAnalysis({
    categorySlug,
    categoryName,
    description,
    severityObservation,
    mediaCount,
    mediaFiles,
  });
}

function runHeuristicDemoAnalysis({
  categorySlug,
  categoryName,
  description,
  severityObservation,
  mediaCount,
  mediaFiles,
  providerNote = null,
}) {
  const descLen = description.trim().length;
  const hasImages = mediaCount > 0;

  let outcome = 'consistent';
  let categoryConsistencyScore = 78;
  let imageQualityScore = hasImages ? 74 : 0;
  let visibleDamageLevel = severityObservation === 'critical' ? 'severe' : severityObservation || 'moderate';

  if (!hasImages && descLen < 25) {
    outcome = 'insufficient_evidence';
    categoryConsistencyScore = 40;
    visibleDamageLevel = 'unclear';
  } else if (!hasImages) {
    outcome = 'requires_inspection';
    categoryConsistencyScore = 58;
    visibleDamageLevel = 'unclear';
  } else if (mediaFiles.some((f) => f.size < 10000)) {
    outcome = 'insufficient_evidence';
    imageQualityScore = 35;
    visibleDamageLevel = 'unclear';
  }

  const summaryParts = [
    `[DEMONSTRATION ANALYSIS MODE${providerNote ? ` - ${providerNote}` : ''}]`,
    `Category '${categoryName || categorySlug}' preliminary check:`,
    hasImages
      ? `${mediaCount} image(s) attached (avg quality heuristic: ${imageQualityScore}/100).`
      : 'No photographs attached; field verification recommended.',
    `Description length: ${descLen} chars. Preliminary damage estimate: ${visibleDamageLevel}.`,
  ];

  return {
    provider: 'demo-heuristic-adapter',
    model_name: 'kudla360-demo-v1',
    is_demo_mode: true,
    outcome,
    category_consistency_score: categoryConsistencyScore,
    visible_damage_level: visibleDamageLevel,
    image_quality_score: imageQualityScore,
    summary: summaryParts.join(' '),
    disclaimer: STANDARD_DISCLAIMER,
    raw_response: {
      mode: 'demonstration',
      mediaCount,
      descriptionLength: descLen,
      severityObservation,
    },
  };
}
