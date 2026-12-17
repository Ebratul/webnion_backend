// Tests the compiled Express routes with in-memory database fixtures. No production DB is contacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import jwt from 'jsonwebtoken';

test('admin audit and restore preserve bilingual references, reject overwrite and serve original paths', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'webnion-media-api-'));
  process.env.NODE_ENV = 'test';
  process.env.UPLOAD_DIR = root;
  process.env.DATABASE_URL = 'mysql://test:test@127.0.0.1:3306/webnion_test';
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123';
  delete process.env.VERCEL;
  const { app } = await import('../dist/app.js');
  const { prisma } = await import('../dist/app/lib/prisma.js');
  const fixture = '/uploads/restored.png';
  const onlyBn = '/uploads/review-bn.webp';
  const content = JSON.stringify({ en: [{ type: 'image', src: fixture }], bn: [{ type: 'image', src: onlyBn }] });
  const userId = 'c771866d-7243-4999-bb71-dc391d35726a';
  prisma.$queryRawUnsafe = async (query) => {
    if (query.includes('FROM \`blog_posts\`')) return [{ id: 'post', cover: fixture, content, aiMeta: null }];
    if (query.includes('FROM \`projects\`')) return [{ id: 'project', image: fixture, content: null }];
    if (query.includes('FROM \`site_settings\`')) return [{ key: 'images', value: JSON.stringify({ problems: fixture }) }];
    return [];
  };
  prisma.user.findUnique = async () => ({ id: userId, name: 'Test', email: 'test@example.test', role: 'ADMIN', isActive: true });
  prisma.activityLog.createMany = async () => ({ count: 1 });
  const token = 'Bearer ' + jwt.sign({}, process.env.JWT_SECRET, { subject: userId });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nNwAAAAASUVORK5CYII=', 'base64');
  const api = '/api/v1/uploads';
  try {
    await request(app).get(api + '/health').expect(401);
    const first = await request(app).get(api + '/health').set('Authorization', token).expect(200);
    assert.equal(first.body.data.checked, 2);
    assert.equal(first.body.data.missing.length, 2);
    assert.equal(first.body.data.missing.find(x => x.path === fixture).references.length, 4);
    assert.equal(first.body.data.missing.find(x => x.path === onlyBn).references.length, 1);
    await request(app).post(api + '/restore').query({ path: '/uploads/unreferenced.png' }).set('Authorization', token).attach('file', png, 'a.png').expect(404);
    await request(app).post(api + '/restore').query({ path: fixture }).set('Authorization', token).attach('file', Buffer.from('<svg/>'), 'a.png').expect(400);
    await request(app).post(api + '/restore').query({ path: fixture }).set('Authorization', token).attach('file', png, 'a.png').expect(201);
    const raw = await request(app).get(fixture).expect(200);
    assert.deepEqual(raw.body, png);
    assert.equal(raw.headers['cross-origin-resource-policy'], 'cross-origin');
    await request(app).get('/public' + fixture).expect(200);
    await request(app).post(api + '/restore').query({ path: fixture }).set('Authorization', token).attach('file', png, 'a.png').expect(409);
    const after = await request(app).get(api + '/health').set('Authorization', token).expect(200);
    assert.deepEqual(after.body.data.missing.map(x => x.path), [onlyBn]);
  } finally {
    await prisma.$disconnect();
    rmSync(root, { recursive: true, force: true });
  }
});
