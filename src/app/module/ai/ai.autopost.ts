import type { Prisma } from '../../../generated/prisma/client.js';
import { config } from '../../config/index.js';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import { ActivityLogService } from '../activity-log/activity-log.service.js';
import { siteName } from './ai.payload.js';
import { AiSettings, slotReady } from './ai.settings.js';
import { makeOutline, makePicture, translatePost, writeDraft, type Actor } from './ai.studio.js';

// Auto Posting. The admin keeps a list of topics (blog_topics), ticks the ones to post, and chooses how many hours apart.
// Every tick the scheduler checks whether a post is due; if so it takes the first ticked topic still waiting and runs the
// whole AI Studio flow on it: outline, article, pictures, Bangla, then publishes. One post at a time; the next is due an
// interval after this one started. When the ticked topics run out it waits until the admin ticks or adds more.
//
// Ticks come from a timer inside the API on a server of its own (Hostinger, PM2), and from GET /ai/autopost/cron for hosts
// without long-running processes (Vercel). Either way the topic is claimed with a conditional update, so two ticks at once
// never write the same post twice.

export const POST_LENGTHS = ['short', 'medium', 'long'] as const;

export interface AutoPostSettings {
  enabled: boolean;
  intervalHours: number;
  length: (typeof POST_LENGTHS)[number];
  // Pictures per post, within the AI Settings limit
  pictures: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  // Why the last tick could not post, shown on the admin screen until a post succeeds
  lastError: string | null;
}

const KEY = 'autoPost';
const DEFAULTS: AutoPostSettings = { enabled: false, intervalHours: 2, length: 'medium', pictures: 3, nextRunAt: null, lastRunAt: null, lastError: null };
// A post normally takes a few minutes. One still "running" after this was cut short (the server restarted).
const STUCK_AFTER_MS = 45 * 60 * 1000;
const TICK_MS = 60 * 1000;
const SCHEDULER: Actor = { actorName: 'Auto Posting' };

const loadSettings = async (): Promise<AutoPostSettings> => {
  const row = await prisma.siteSetting.findUnique({ where: { key: KEY } });
  return { ...DEFAULTS, ...(row?.value as Partial<AutoPostSettings> | null) };
};

const saveSettings = async (patch: Partial<AutoPostSettings>) => {
  const value = { ...(await loadSettings()), ...patch };
  await prisma.siteSetting.upsert({ where: { key: KEY }, update: { value: value as unknown as Prisma.InputJsonValue }, create: { key: KEY, value: value as unknown as Prisma.InputJsonValue } });
  return value;
};

const hours = (count: number) => count * 60 * 60 * 1000;

const updateSettings = async (patch: Pick<Partial<AutoPostSettings>, 'enabled' | 'intervalHours' | 'length' | 'pictures'>) => {
  const current = await loadSettings();
  const next: Partial<AutoPostSettings> = { ...patch };
  // Turning it on posts the first topic within a minute; changing the interval moves the next post to match
  if (patch.enabled && !current.enabled) next.nextRunAt = new Date().toISOString();
  else if (patch.intervalHours && patch.intervalHours !== current.intervalHours && current.lastRunAt) {
    next.nextRunAt = new Date(Math.max(Date.now(), new Date(current.lastRunAt).getTime() + hours(patch.intervalHours))).toISOString();
  }
  if (patch.enabled === false) next.lastError = null;
  return saveSettings(next);
};

// Topics, in the order they will be posted, each with the post written for it (its address and whether it is live)
const listTopics = async () => {
  const topics = await prisma.blogTopic.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  const ids = topics.map((topic) => topic.postId).filter((id): id is string => Boolean(id));
  const posts = ids.length ? await prisma.blogPost.findMany({ where: { id: { in: ids } }, select: { id: true, slug: true, title: true, status: true } }) : [];
  return topics.map((topic) => {
    const post = posts.find((item) => item.id === topic.postId);
    return { ...topic, post: post ? { id: post.id, slug: post.slug, title: (post.title as { en?: string } | null)?.en ?? '', status: post.status } : null };
  });
};

const overview = async () => {
  const [settings, topics, ai] = await Promise.all([loadSettings(), listTopics(), AiSettings.load()]);
  return {
    settings,
    topics,
    ready: { writing: ai.features.blogWriter && slotReady(ai, 'writing'), pictures: ai.features.pictures && slotReady(ai, 'image'), maxPictures: ai.limits.picturesPerBlog, postsPerDay: ai.limits.blogsPerDay },
    // Runs inside the API only on a server of its own; elsewhere GET /ai/autopost/cron must be called every few minutes
    timer: !process.env.VERCEL,
  };
};

interface TopicInput {
  topic: string;
  category?: { en: string; bn: string } | null;
  selected?: boolean;
}

const addTopics = async (items: TopicInput[]) => {
  const last = await prisma.blogTopic.findFirst({ orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
  const start = (last?.sortOrder ?? 0) + 1;
  await prisma.blogTopic.createMany({
    data: items.map((item, index) => ({
      topic: item.topic,
      ...(item.category?.en ? { category: item.category } : {}),
      selected: item.selected ?? true,
      sortOrder: start + index,
    })),
  });
  return listTopics();
};

const updateTopic = async (id: string, patch: Partial<TopicInput> & { status?: 'waiting' }) => {
  const topic = await prisma.blogTopic.findUnique({ where: { id } });
  if (!topic) throw new AppError(404, 'Topic not found');
  if (topic.status === 'running') throw new AppError(409, 'This topic is being written right now');
  const data: Prisma.BlogTopicUpdateInput = {};
  if (patch.topic !== undefined) data.topic = patch.topic;
  if (patch.category !== undefined) data.category = patch.category?.en ? patch.category : (null as unknown as Prisma.InputJsonValue);
  if (patch.selected !== undefined) data.selected = patch.selected;
  // Trying again: back in the queue, without the old error
  if (patch.status === 'waiting') Object.assign(data, { status: 'waiting', error: null, startedAt: null, doneAt: null });
  return prisma.blogTopic.update({ where: { id }, data });
};

const selectTopics = async (ids: string[], selected: boolean) => {
  await prisma.blogTopic.updateMany({ where: { id: { in: ids }, status: { not: 'running' } }, data: { selected } });
  return listTopics();
};

const removeTopic = async (id: string) => {
  const topic = await prisma.blogTopic.findUnique({ where: { id } });
  if (!topic) throw new AppError(404, 'Topic not found');
  if (topic.status === 'running') throw new AppError(409, 'This topic is being written right now');
  await prisma.blogTopic.delete({ where: { id } });
};

const reorderTopics = async (ids: string[]) => {
  await prisma.$transaction(ids.map((id, index) => prisma.blogTopic.update({ where: { id }, data: { sortOrder: index + 1 } })));
  return listTopics();
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong').slice(0, 480);

// Writes, illustrates, translates and publishes one post. Picture failures leave that picture out; any other failure keeps
// the draft (if one was saved) for the admin to finish and marks the topic failed.
const runTopic = async (topic: { id: string; topic: string; category: Prisma.JsonValue }, settings: AutoPostSettings) => {
  let postId: string | null = null;
  try {
    const brief = { topic: topic.topic, audience: '', tone: '', length: settings.length, keywords: [], notes: '' };
    const outline = (await makeOutline({ brief })) as { title: string } & Record<string, unknown>;
    const category = topic.category as { en: string; bn: string } | null;
    // The post is signed with the website's name; the activity log still says Auto Posting did it
    const draft = await writeDraft({ brief, outline, languages: ['en', 'bn'], maxPictures: settings.pictures, ...(category?.en ? { category } : {}), author: await siteName(), actor: SCHEDULER, source: 'schedule' });
    postId = draft.id;
    await prisma.blogTopic.update({ where: { id: topic.id }, data: { postId } });

    for (let index = 0; index < draft.pictures; index += 1) {
      try {
        await makePicture(draft.id, index);
      } catch (error) {
        console.error(`Auto Posting: picture ${index + 1} of "${draft.title}" failed`, errorText(error));
      }
    }
    await translatePost(draft.id, SCHEDULER);

    await prisma.blogPost.update({ where: { id: draft.id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
    await prisma.blogTopic.update({ where: { id: topic.id }, data: { status: 'done', doneAt: new Date(), error: null } });
    await ActivityLogService.record({ ...SCHEDULER, action: 'UPDATE', resource: 'blog-posts', resourceId: draft.id, summary: `Published "${draft.title}" from the Auto Posting topics` });
    await saveSettings({ lastError: null });
  } catch (error) {
    // The day's limit is not the topic's fault: it goes back in the queue for the next turn
    const limit = error instanceof AppError && error.statusCode === 429;
    await prisma.blogTopic.update({
      where: { id: topic.id },
      data: limit ? { status: 'waiting', startedAt: null, error: errorText(error) } : { status: 'failed', doneAt: new Date(), error: errorText(error), ...(postId ? { postId } : {}) },
    });
    await saveSettings({ lastError: errorText(error) });
    console.error(`Auto Posting: "${topic.topic}" failed`, errorText(error));
  }
};

let ticking = false;

// The first ticked topic still waiting, claimed with a conditional update so two callers never write it twice
const claimNext = async (now: Date) => {
  const next = await prisma.blogTopic.findFirst({ where: { selected: true, status: 'waiting' }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  if (!next) return null;
  const claimed = await prisma.blogTopic.updateMany({ where: { id: next.id, status: 'waiting' }, data: { status: 'running', startedAt: now, error: null } });
  return claimed.count ? next : null;
};

const writerReady = async () => {
  const ai = await AiSettings.load();
  return ai.features.blogWriter && slotReady(ai, 'writing');
};

// Called every minute. Returns what it did, for the cron endpoint and the tests.
// wait: finish the post before returning, for the cron endpoint on hosts that stop the process once it answers
const tick = async (now = new Date(), wait = false): Promise<'off' | 'not-due' | 'busy' | 'not-ready' | 'no-topics' | 'started'> => {
  if (ticking) return 'busy';
  ticking = true;
  try {
    const settings = await loadSettings();
    if (!settings.enabled) return 'off';

    // A topic left "running" by a restart is failed, so the queue moves on
    await prisma.blogTopic.updateMany({
      where: { status: 'running', startedAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) } },
      data: { status: 'failed', error: 'Stopped before it finished (the server restarted). Press Try again.', doneAt: now },
    });
    if (settings.nextRunAt && new Date(settings.nextRunAt) > now) return 'not-due';
    if (await prisma.blogTopic.count({ where: { status: 'running' } })) return 'busy';

    if (!(await writerReady())) {
      await saveSettings({ lastError: 'The blog writer is off or has no writing model. Set it up in AI Settings.' });
      return 'not-ready';
    }

    if (!(await prisma.blogTopic.count({ where: { selected: true, status: 'waiting' } }))) return 'no-topics';
    const next = await claimNext(now);
    if (!next) return 'busy';

    await saveSettings({ lastRunAt: now.toISOString(), nextRunAt: new Date(now.getTime() + hours(settings.intervalHours)).toISOString() });
    // The post takes minutes; on a server of its own the tick returns at once and the work carries on
    if (wait) await runTopic(next, settings);
    else void runTopic(next, settings);
    return 'started';
  } finally {
    ticking = false;
  }
};

// The admin's Post now: writes the next ticked topic at once, whether the schedule is on or off. With the schedule on,
// the next scheduled post moves to an interval after this one, so two posts never come minutes apart.
const postNow = async (now = new Date()) => {
  if (ticking) throw new AppError(409, 'Auto Posting is checking the list right now. Try again in a few seconds.');
  ticking = true;
  try {
    if (await prisma.blogTopic.count({ where: { status: 'running' } })) throw new AppError(409, 'A post is being written right now. Wait for it to finish.');
    if (!(await writerReady())) throw new AppError(400, 'The blog writer is off or has no writing model. Set it up in AI Settings.');
    const next = await claimNext(now);
    if (!next) throw new AppError(400, 'No ticked topic is waiting. Tick or add a topic first.');

    const settings = await loadSettings();
    await saveSettings({ lastRunAt: now.toISOString(), lastError: null, ...(settings.enabled ? { nextRunAt: new Date(now.getTime() + hours(settings.intervalHours)).toISOString() } : {}) });
    // On Vercel the function stops once it answers, so the post is finished first; a server of its own answers at once
    if (process.env.VERCEL) await runTopic(next, settings);
    else void runTopic(next, settings);
    return { topic: next.topic };
  } finally {
    ticking = false;
  }
};

let timer: NodeJS.Timeout | null = null;

// On a server of its own the API checks every minute. Not in tests, and not on Vercel, where the cron endpoint is used.
const startTimer = () => {
  if (timer || process.env.VERCEL || config.NODE_ENV === 'test') return;
  timer = setInterval(() => {
    tick().catch((error) => console.error('Auto Posting tick failed', errorText(error)));
  }, TICK_MS);
  timer.unref();
};

export const AutoPost = { overview, updateSettings, addTopics, updateTopic, selectTopics, removeTopic, reorderTopics, tick, postNow, startTimer, loadSettings };
