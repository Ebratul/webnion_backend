import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/app/lib/prisma.js';
import { AutoPost } from '../src/app/module/ai/ai.autopost.js';
import { dealPeople, shuffledDeck } from '../src/app/module/ai/ai.people.js';

const API = '/api/v1';
const PASSWORD = 'autopost-tests-password-1';
const EDITOR = { name: 'Schedule Editor', email: 'autopost-editor@test.dev', role: 'EDITOR' as const };
let token = '';

beforeAll(async () => {
  await prisma.user.deleteMany({ where: { email: EDITOR.email } });
  await prisma.user.create({ data: { ...EDITOR, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  const res = await request(app).post(`${API}/auth/login`).send({ email: EDITOR.email, password: PASSWORD });
  token = `Bearer ${res.body.data.token as string}`;
});

beforeEach(async () => {
  await prisma.blogTopic.deleteMany();
  await prisma.siteSetting.deleteMany({ where: { key: { in: ['autoPost', 'pictureDeck'] } } });
  await prisma.aiSetting.deleteMany();
});

afterAll(async () => {
  await prisma.blogTopic.deleteMany();
  await prisma.siteSetting.deleteMany({ where: { key: { in: ['autoPost', 'pictureDeck'] } } });
  await prisma.user.deleteMany({ where: { email: EDITOR.email } });
  await prisma.$disconnect();
});

describe('Auto Posting', () => {
  it('needs a login', async () => {
    await request(app).get(`${API}/ai/autopost`).expect(401);
    await request(app).post(`${API}/ai/autopost/topics`).send({ topics: [{ topic: 'Hello world' }] }).expect(401);
    await request(app).get(`${API}/ai/autopost/cron`).expect(401);
  });

  it('keeps a list of topics that the team adds, ticks, edits, orders and deletes', async () => {
    const added = await request(app)
      .post(`${API}/ai/autopost/topics`)
      .set('Authorization', token)
      .send({ topics: [{ topic: 'Cash on delivery for small shops', category: { en: 'E-commerce', bn: 'ই-কমার্স' } }, { topic: 'Why page speed matters', selected: false }] })
      .expect(201);
    expect(added.body.data.map((topic: { topic: string; selected: boolean; status: string }) => [topic.topic, topic.selected, topic.status])).toEqual([
      ['Cash on delivery for small shops', true, 'waiting'],
      ['Why page speed matters', false, 'waiting'],
    ]);
    const [first, second] = added.body.data as { id: string }[];

    await request(app).post(`${API}/ai/autopost/topics/select`).set('Authorization', token).send({ ids: [second!.id], selected: true }).expect(200);
    const edited = await request(app).patch(`${API}/ai/autopost/topics/${second!.id}`).set('Authorization', token).send({ topic: 'Why a fast website sells more', category: null }).expect(200);
    expect(edited.body.data).toMatchObject({ topic: 'Why a fast website sells more', selected: true, category: null });

    const ordered = await request(app).post(`${API}/ai/autopost/topics/order`).set('Authorization', token).send({ ids: [second!.id, first!.id] }).expect(200);
    expect(ordered.body.data.map((topic: { id: string }) => topic.id)).toEqual([second!.id, first!.id]);

    await request(app).post(`${API}/ai/autopost/topics`).set('Authorization', token).send({ topics: [{ topic: 'x' }] }).expect(400);
    await request(app).delete(`${API}/ai/autopost/topics/${first!.id}`).set('Authorization', token).expect(200);
    expect((await request(app).get(`${API}/ai/autopost`).set('Authorization', token).expect(200)).body.data.topics).toHaveLength(1);
  });

  it('saves the schedule, and turning it on makes the first post due at once', async () => {
    await request(app).patch(`${API}/ai/autopost/settings`).set('Authorization', token).send({ intervalHours: 0 }).expect(400);
    const before = Date.now();
    const res = await request(app).patch(`${API}/ai/autopost/settings`).set('Authorization', token).send({ enabled: true, intervalHours: 2, pictures: 2 }).expect(200);
    expect(res.body.data).toMatchObject({ enabled: true, intervalHours: 2, pictures: 2 });
    expect(new Date(res.body.data.nextRunAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('only posts when on, due and set up, and never runs into a post still being written', async () => {
    expect(await AutoPost.tick()).toBe('off');
    await AutoPost.addTopics([{ topic: 'Cash on delivery for small shops' }]);
    await AutoPost.updateSettings({ enabled: true, intervalHours: 2 });

    // No writing model in AI Settings: the topic stays in the queue and the reason is shown
    expect(await AutoPost.tick()).toBe('not-ready');
    const [topic] = await prisma.blogTopic.findMany();
    expect(topic!.status).toBe('waiting');
    expect((await AutoPost.loadSettings()).lastError).toMatch(/AI Settings/);

    // Not due yet
    await prisma.siteSetting.update({ where: { key: 'autoPost' }, data: { value: { ...(await AutoPost.loadSettings()), nextRunAt: new Date(Date.now() + 3_600_000).toISOString() } } });
    expect(await AutoPost.tick()).toBe('not-due');
  });

  it('fails a topic left running by a restart, so the queue moves on, and can try it again', async () => {
    await AutoPost.addTopics([{ topic: 'Stuck topic for the test' }]);
    await AutoPost.updateSettings({ enabled: true, intervalHours: 1 });
    const [topic] = await prisma.blogTopic.findMany();
    await prisma.blogTopic.update({ where: { id: topic!.id }, data: { status: 'running', startedAt: new Date(Date.now() - 2 * 3_600_000) } });
    await request(app).delete(`${API}/ai/autopost/topics/${topic!.id}`).set('Authorization', token).expect(409);

    await AutoPost.tick();
    const failed = await prisma.blogTopic.findUniqueOrThrow({ where: { id: topic!.id } });
    expect(failed.status).toBe('failed');
    expect(failed.error).toMatch(/restarted/);

    const retried = await request(app).patch(`${API}/ai/autopost/topics/${topic!.id}`).set('Authorization', token).send({ status: 'waiting' }).expect(200);
    expect(retried.body.data).toMatchObject({ status: 'waiting', error: null });
  });

  it('Post now says why it cannot start, and never starts a second post while one is written', async () => {
    await request(app).post(`${API}/ai/autopost/run`).expect(401);
    // No writing model in AI Settings
    await AutoPost.addTopics([{ topic: 'Post now topic' }]);
    const notReady = await request(app).post(`${API}/ai/autopost/run`).set('Authorization', token).expect(400);
    expect(notReady.body.message).toMatch(/AI Settings/);

    // A post still being written
    const [topic] = await prisma.blogTopic.findMany();
    await prisma.blogTopic.update({ where: { id: topic!.id }, data: { status: 'running', startedAt: new Date() } });
    await request(app).post(`${API}/ai/autopost/run`).set('Authorization', token).expect(409);
    expect((await prisma.blogTopic.findUniqueOrThrow({ where: { id: topic!.id } })).status).toBe('running');
  });
});

describe('People in blog pictures', () => {
  it('deals men and women equally, in a random order, across posts', async () => {
    const deck = shuffledDeck();
    expect(deck.filter((person) => person === 'man')).toHaveLength(5);
    expect(deck.filter((person) => person === 'woman')).toHaveLength(5);

    // Three pictures for one post and seven for the next still make five and five
    const dealt = [...(await dealPeople(3)), ...(await dealPeople(7))];
    expect(dealt.filter((person) => person === 'man')).toHaveLength(5);
    expect(dealt.filter((person) => person === 'woman')).toHaveLength(5);

    // Many shuffles do not all start the same way
    const firsts = new Set(Array.from({ length: 40 }, () => shuffledDeck().slice(0, 3).join()));
    expect(firsts.size).toBeGreaterThan(1);
  });
});

describe('Pictures made again', () => {
  it('lists posts whose pictures are gone, and says what is missing before it can plan new ones', async () => {
    const post = await prisma.blogPost.create({
      data: {
        slug: `missing-pictures-${Date.now()}`,
        title: { en: 'A post whose pictures were lost' },
        excerpt: { en: 'Excerpt' },
        content: { en: [{ type: 'heading', text: 'One' }, { type: 'paragraph', text: 'Text' }, { type: 'image', src: '/uploads/gone-for-the-test.webp', alt: '' }] },
        cover: '/uploads/also-gone-for-the-test.webp',
      },
    });
    try {
      await request(app).get(`${API}/ai/studio/pictures/missing`).expect(401);
      const res = await request(app).get(`${API}/ai/studio/pictures/missing`).set('Authorization', token).expect(200);
      expect(res.body.data.find((item: { id: string }) => item.id === post.id)).toMatchObject({ title: 'A post whose pictures were lost', missing: 2 });

      // No writing model in AI Settings
      const plan = await request(app).post(`${API}/ai/studio/posts/${post.id}/pictures/plan`).set('Authorization', token).expect(400);
      expect(plan.body.message).toMatch(/AI Settings/);
    } finally {
      await prisma.blogPost.delete({ where: { id: post.id } });
    }
  });
});
