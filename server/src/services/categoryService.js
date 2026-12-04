import { createUserClient } from '../config/supabase.js';
import { AppError } from '../utils/apiResponse.js';

/**
 * Maps frontend display labels and canonical slugs to the database `issue_categories.slug`.
 */
export const REPORT_CATEGORY_OPTIONS = [
  { label: 'Road and Pothole Repair', slug: 'roads-potholes' },
  { label: 'Drainage and Sewerage', slug: 'drainage-blockages' },
  { label: 'Streetlight and Electrical Maintenance', slug: 'streetlight-failures' },
  { label: 'Water Pipeline Maintenance', slug: 'water-pipeline-leakage' },
  { label: 'Waste Management', slug: 'garbage-overflow' },
  { label: 'General Infrastructure Maintenance', slug: 'other-infrastructure' },
];

const LABEL_TO_SLUG = new Map(
  REPORT_CATEGORY_OPTIONS.flatMap((opt) => [
    [opt.label.toLowerCase(), opt.slug],
    [opt.slug.toLowerCase(), opt.slug],
  ])
);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Normalizes a category input (UUID, slug, or display label) into a lookup descriptor.
 * Returns null if the input is empty.
 */
export function normalizeCategoryInput(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return null;

  if (UUID_REGEX.test(trimmed)) {
    return { field: 'id', value: trimmed };
  }

  const mappedSlug = LABEL_TO_SLUG.get(trimmed.toLowerCase());
  return {
    field: 'slug',
    value: mappedSlug || trimmed.toLowerCase(),
  };
}

/**
 * Resolves and validates an infrastructure category against `issue_categories`.
 * Falls back to the authenticated user's Supabase client if `supabaseAdmin` hits 42501.
 */
export async function resolveInfrastructureCategory({ db, accessToken, rawCategoryId }) {
  const normalized = normalizeCategoryInput(rawCategoryId);
  console.info('[CategoryService] Resolving category:', {
    rawCategoryId,
    normalized,
    hasDb: Boolean(db),
  });

  if (!normalized || !db) return null;

  const queryCategory = async (client) => {
    const { data, error } = await client
      .from('issue_categories')
      .select('*')
      .eq(normalized.field, normalized.value)
      .maybeSingle();
    return { data, error };
  };

  let { data, error } = await queryCategory(db);
  if (error && error.code === '42501' && accessToken) {
    console.warn('[CategoryService] Primary DB client hit 42501; retrying with authenticated user client.');
    const userClient = createUserClient(accessToken);
    const retry = await queryCategory(userClient);
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    console.error('[CategoryService] issue_categories query failed:', {
      code: error.code,
      message: error.message,
      details: error.details,
    });
    throw new AppError(
      `Failed to verify infrastructure category (${error.code || 'DB_ERROR'}: ${error.message}).`,
      500
    );
  }

  const isActive = data && data.is_active !== false;
  console.info('[CategoryService] Lookup result:', {
    found: Boolean(isActive),
    categoryId: data?.id || null,
    slug: data?.slug || null,
    isActive: data?.is_active ?? null,
  });

  return isActive ? data : null;
}
