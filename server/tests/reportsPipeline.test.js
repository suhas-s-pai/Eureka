import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import multer from 'multer';
import { createReportSchema } from '../src/validators/schemas.js';
import {
  REPORT_CATEGORY_OPTIONS,
  resolveInfrastructureCategory,
} from '../src/services/categoryService.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { AppError } from '../src/utils/apiResponse.js';

const ACTIVE_CATEGORIES = [
  { id: '33333333-3333-3333-3333-333333333301', slug: 'roads-potholes', name: 'Roads and potholes', is_active: true },
  { id: '33333333-3333-3333-3333-333333333302', slug: 'drainage-blockages', name: 'Drainage blockages', is_active: true },
  { id: '33333333-3333-3333-3333-333333333306', slug: 'streetlight-failures', name: 'Streetlight failures', is_active: true },
  { id: '33333333-3333-3333-3333-333333333304', slug: 'water-pipeline-leakage', name: 'Water pipeline leakage', is_active: true },
  { id: '33333333-3333-3333-3333-333333333310', slug: 'garbage-overflow', name: 'Garbage overflow and illegal dumping', is_active: true },
  { id: '33333333-3333-3333-3333-333333333313', slug: 'other-infrastructure', name: 'Other infrastructure problems', is_active: true },
];

const mockDb = {
  from(table) {
    assert.equal(table, 'issue_categories');
    const filters = {};
    const chain = {
      select: () => chain,
      eq: (field, val) => {
        filters[field] = val;
        return chain;
      },
      async maybeSingle() {
        const match = ACTIVE_CATEGORIES.find(
          (c) => (filters.id ? c.id === filters.id : true) && (filters.slug ? c.slug === filters.slug : true)
        );
        return { data: match || null, error: null };
      },
    };
    return chain;
  },
};

function createTestPipelineApp() {
  const testApp = express();
  const upload = multer({ storage: multer.memoryStorage() });
  testApp.post('/api/reports', upload.array('images', 5), async (req, res, next) => {
    try {
      const parsed = createReportSchema.parse(req.body);
      const category = await resolveInfrastructureCategory({
        db: mockDb,
        rawCategoryId: parsed.category_id,
      });
      if (!category) {
        throw new AppError('Invalid infrastructure category selected.', 400);
      }
      return res.status(201).json({ success: true, data: { category } });
    } catch (err) {
      return next(err);
    }
  });
  testApp.use(errorHandler);
  return testApp;
}

test('POST /api/reports pipeline accepts all 6 canonical slugs, UUIDs, and rejects invalid categories', async () => {
  const testApp = createTestPipelineApp();
  const server = await new Promise((resolve) => {
    const s = testApp.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/api/reports`;

    // 1. Test all 6 canonical slugs (including "roads-potholes")
    for (const opt of REPORT_CATEGORY_OPTIONS) {
      const form = new FormData();
      form.append('category_id', opt.slug);
      form.append('description', 'Deep pothole near Bejai junction causing traffic hazard.');
      form.append('latitude', '12.8872');
      form.append('longitude', '74.8415');

      const res = await fetch(baseUrl, { method: 'POST', body: form });
      const json = await res.json();
      assert.equal(res.status, 201, `Expected 201 for slug ${opt.slug}, got ${res.status}: ${JSON.stringify(json)}`);
      assert.equal(json.data.category.slug, opt.slug);
    }

    // 2. Test UUID input
    const uuidForm = new FormData();
    uuidForm.append('category_id', '33333333-3333-3333-3333-333333333301');
    uuidForm.append('description', 'Deep pothole near Bejai junction causing traffic hazard.');
    uuidForm.append('latitude', '12.8872');
    uuidForm.append('longitude', '74.8415');
    const uuidRes = await fetch(baseUrl, { method: 'POST', body: uuidForm });
    assert.equal(uuidRes.status, 201);

    // 3. Test invalid slug rejection
    const badForm = new FormData();
    badForm.append('category_id', 'non-existent-slug');
    badForm.append('description', 'Deep pothole near Bejai junction causing traffic hazard.');
    badForm.append('latitude', '12.8872');
    badForm.append('longitude', '74.8415');
    const badRes = await fetch(baseUrl, { method: 'POST', body: badForm });
    assert.equal(badRes.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
