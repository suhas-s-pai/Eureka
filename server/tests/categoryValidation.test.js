import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPORT_CATEGORY_OPTIONS,
  normalizeCategoryInput,
  resolveInfrastructureCategory,
} from '../src/services/categoryService.js';

const MOCK_DB_CATEGORIES = [
  { id: '33333333-3333-3333-3333-333333333301', slug: 'roads-potholes', name: 'Roads and potholes', is_active: true },
  { id: '33333333-3333-3333-3333-333333333302', slug: 'drainage-blockages', name: 'Drainage blockages', is_active: true },
  { id: '33333333-3333-3333-3333-333333333306', slug: 'streetlight-failures', name: 'Streetlight failures', is_active: true },
  { id: '33333333-3333-3333-3333-333333333304', slug: 'water-pipeline-leakage', name: 'Water pipeline leakage', is_active: true },
  { id: '33333333-3333-3333-3333-333333333310', slug: 'garbage-overflow', name: 'Garbage overflow and illegal dumping', is_active: true },
  { id: '33333333-3333-3333-3333-333333333313', slug: 'other-infrastructure', name: 'Other infrastructure problems', is_active: true },
];

function createMockDb(categories = MOCK_DB_CATEGORIES) {
  return {
    from(table) {
      assert.equal(table, 'issue_categories');
      const filters = {};
      const chain = {
        select() {
          return chain;
        },
        eq(field, value) {
          filters[field] = value;
          return chain;
        },
        async maybeSingle() {
          const match = categories.find(
            (c) =>
              (filters.id ? c.id === filters.id : true) &&
              (filters.slug ? c.slug === filters.slug : true) &&
              (filters.is_active !== undefined ? c.is_active === filters.is_active : true)
          );
          return { data: match || null, error: null };
        },
      };
      return chain;
    },
  };
}

test('All 6 infrastructure categories resolve cleanly by label, slug, and UUID', async () => {
  const db = createMockDb();

  for (const opt of REPORT_CATEGORY_OPTIONS) {
    // 1. By frontend display label (e.g. "Road and Pothole Repair")
    const byLabel = await resolveInfrastructureCategory({ db, rawCategoryId: opt.label });
    assert.ok(byLabel, `Expected label "${opt.label}" to resolve`);
    assert.equal(byLabel.slug, opt.slug);

    // 2. By canonical slug (e.g. "roads-potholes")
    const bySlug = await resolveInfrastructureCategory({ db, rawCategoryId: opt.slug });
    assert.ok(bySlug, `Expected slug "${opt.slug}" to resolve`);
    assert.equal(bySlug.id, byLabel.id);

    // 3. By UUID
    const byUuid = await resolveInfrastructureCategory({ db, rawCategoryId: byLabel.id });
    assert.ok(byUuid, `Expected UUID "${byLabel.id}" to resolve`);
    assert.equal(byUuid.slug, opt.slug);
  }
});

test('Invalid or empty infrastructure categories are rejected', async () => {
  const db = createMockDb();

  assert.equal(normalizeCategoryInput(''), null);
  assert.equal(await resolveInfrastructureCategory({ db, rawCategoryId: '' }), null);
  assert.equal(await resolveInfrastructureCategory({ db, rawCategoryId: 'non-existent-category' }), null);
  assert.equal(
    await resolveInfrastructureCategory({ db, rawCategoryId: '99999999-9999-9999-9999-999999999999' }),
    null
  );
});

test('Database errors are propagated instead of being masked as invalid category', async () => {
  const failingDb = {
    from() {
      const chain = {
        select: () => chain,
        eq: () => chain,
        async maybeSingle() {
          return { data: null, error: { code: '42501', message: 'permission denied for table issue_categories' } };
        },
      };
      return chain;
    },
  };

  await assert.rejects(
    () => resolveInfrastructureCategory({ db: failingDb, rawCategoryId: '33333333-3333-3333-3333-333333333301' }),
    /Failed to verify infrastructure category \(42501/
  );
});
