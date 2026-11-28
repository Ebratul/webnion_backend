import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/app/lib/prisma.js';

const API = '/api/v1';
const editor = { email: 'pages-editor@test.dev', password: 'correct-horse-battery' };
let token = '';

const privacy = {
  slug: 'privacy-policy',
  title: { en: 'Privacy Policy', bn: 'গোপনীয়তা নীতি' },
  summary: { en: 'How we handle your information.', bn: '' },
  content: { en: [{ type: 'heading', text: 'What we collect' }, { type: 'paragraph', text: 'Only what you send us.' }] },
};

beforeAll(async () => {
  await prisma.page.deleteMany();
  await prisma.user.deleteMany({ where: { email: editor.email } });
  await prisma.user.create({ data: { name: 'Pages Editor', email: editor.email, role: 'EDITOR', passwordHash: await bcrypt.hash(editor.password, 4) } });
  token = `Bearer ${(await request(app).post(`${API}/auth/login`).send(editor)).body.data.token}`;
});

afterAll(async () => {
  await prisma.page.deleteMany();
  await prisma.user.deleteMany({ where: { email: editor.email } });
  await prisma.$disconnect();
});

describe('custom pages', () => {
  it('lets staff write a page that the website shows by its address', async () => {
    await request(app).post(`${API}/pages`).send(privacy).expect(401);
    const created = await request(app).post(`${API}/pages`).set('Authorization', token).send(privacy).expect(201);
    expect(created.body.data.title).toEqual({ en: 'Privacy Policy', bn: 'গোপনীয়তা নীতি' });

    const bn = await request(app).get(`${API}/pages/privacy-policy?locale=bn`).expect(200);
    // Saved without a language, it is an English page: asked for in Bangla, it still answers in English
    expect(bn.body.data).toMatchObject({ slug: 'privacy-policy', language: 'en', title: 'Privacy Policy', summary: 'How we handle your information.', contentLocale: 'en' });
    expect(bn.body.data.content).toHaveLength(2);

    const list = await request(app).get(`${API}/pages?locale=en`).expect(200);
    expect(list.body.data).toEqual([expect.objectContaining({ slug: 'privacy-policy', title: 'Privacy Policy', inFooter: true, inHeader: false })]);
    expect(list.body.data[0].content).toBeUndefined();
  });

  it('puts a page in the header menu when asked', async () => {
    const [row] = (await request(app).get(`${API}/pages/all`).set('Authorization', token).expect(200)).body.data;
    await request(app).patch(`${API}/pages/${row.id}`).set('Authorization', token).send({ inHeader: true }).expect(200);
    expect((await request(app).get(`${API}/pages?locale=en`).expect(200)).body.data[0]).toMatchObject({ inHeader: true, inFooter: true });
    await request(app).patch(`${API}/pages/${row.id}`).set('Authorization', token).send({ inHeader: 'yes' }).expect(400);
    await request(app).patch(`${API}/pages/${row.id}`).set('Authorization', token).send({ inHeader: false }).expect(200);
  });

  it('takes a page in English only or Bangla only, and needs both languages for a page in both', async () => {
    const bangla = { slug: 'shorto', language: 'bn', title: { en: '', bn: 'শর্তাবলি' }, content: { bn: [{ type: 'paragraph', text: 'বাংলা লেখা' }] } };
    const created = await request(app).post(`${API}/pages`).set('Authorization', token).send(bangla).expect(201);
    // Asked for in English, a Bangla page still answers in Bangla
    const en = await request(app).get(`${API}/pages/shorto?locale=en`).expect(200);
    expect(en.body.data).toMatchObject({ language: 'bn', title: 'শর্তাবলি', contentLocale: 'bn' });
    expect(en.body.data.content[0].text).toBe('বাংলা লেখা');

    await request(app).post(`${API}/pages`).set('Authorization', token).send({ ...bangla, slug: 'shorto-2', title: { en: '', bn: '' } }).expect(400);
    await request(app).post(`${API}/pages`).set('Authorization', token).send({ ...bangla, slug: 'shorto-3', language: 'both' }).expect(400);
    // Switching it to both needs the English too, checked against what is stored
    await request(app).patch(`${API}/pages/${created.body.data.id}`).set('Authorization', token).send({ language: 'both' }).expect(400);
    await request(app).patch(`${API}/pages/${created.body.data.id}`).set('Authorization', token)
      .send({ language: 'both', title: { en: 'Terms', bn: 'শর্তাবলি' }, content: { en: [{ type: 'paragraph', text: 'English text' }], bn: [{ type: 'paragraph', text: 'বাংলা লেখা' }] } })
      .expect(200);
    expect((await request(app).get(`${API}/pages/shorto?locale=en`).expect(200)).body.data).toMatchObject({ language: 'both', title: 'Terms', contentLocale: 'en' });
    await request(app).delete(`${API}/pages/${created.body.data.id}`).set('Authorization', token).expect(200);
  });

  it('hides a page that is turned off', async () => {
    const [row] = (await request(app).get(`${API}/pages/all`).set('Authorization', token).expect(200)).body.data;
    await request(app).patch(`${API}/pages/${row.id}`).set('Authorization', token).send({ isActive: false }).expect(200);
    await request(app).get(`${API}/pages/privacy-policy`).expect(404);
    expect((await request(app).get(`${API}/pages`).expect(200)).body.data).toHaveLength(0);
    await request(app).patch(`${API}/pages/${row.id}`).set('Authorization', token).send({ isActive: true }).expect(200);
  });

  it('refuses addresses the website already uses, and duplicates', async () => {
    for (const slug of ['contact', 'insights', 'blog', 'admin', 'Privacy Policy']) {
      await request(app).post(`${API}/pages`).set('Authorization', token).send({ ...privacy, slug }).expect(400);
    }
    await request(app).post(`${API}/pages`).set('Authorization', token).send(privacy).expect(409);
    await request(app).post(`${API}/pages`).set('Authorization', token).send({ ...privacy, slug: 'terms', content: { en: [{ type: 'html', text: '<script>' }] } }).expect(400);
  });
});
