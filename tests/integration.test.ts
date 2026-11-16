import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Passwords are encrypted, so this suite needs the key. Outside servers are replaced: the mail server, Cloudinary and DNS.
vi.hoisted(() => {
  process.env.AI_SECRETS_KEY = 'integration-test-key-that-is-long-enough-1234';
  delete process.env.SMTP_HOST;
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

const mail = vi.hoisted(() => ({ verify: vi.fn(), sendMail: vi.fn(), options: [] as unknown[] }));
vi.mock('nodemailer', () => ({
  default: {
    createTransport: (options: unknown) => {
      mail.options.push(options);
      return { verify: mail.verify, sendMail: mail.sendMail };
    },
  },
}));

const ping = vi.hoisted(() => vi.fn());
vi.mock('cloudinary', () => ({ v2: { config: vi.fn(), api: { ping }, uploader: {} } }));

vi.mock('../src/app/lib/safeUrl.js', () => ({
  checkPublicHost: async (host: string) => (host === 'mail.internal-only.com' ? 'The address must be a public server' : null),
  checkPublicUrl: async () => null,
}));

const { app } = await import('../src/app.js');
const { prisma } = await import('../src/app/lib/prisma.js');
const { IntegrationService } = await import('../src/app/module/integration/integration.service.js');

const API = '/api/v1';
const admin = { email: 'integrations-admin@test.dev', password: 'correct-horse-battery' };
const editor = { email: 'integrations-editor@test.dev', password: 'correct-horse-battery' };
let token = '';
let editorToken = '';

const mailBody = { host: 'smtp.gmail.com', port: 587, user: 'owner@gmail.com', password: 'abcd efgh ijkl mnop', fromName: 'Webnion', fromEmail: 'owner@gmail.com' };
const mediaBody = { cloudName: 'webnion-cloud', apiKey: '123456789012345', apiSecret: 'aBcDeFgHiJkLmNoPqRsT-123', folder: 'webnion/site' };

beforeAll(async () => {
  await prisma.user.deleteMany({ where: { email: { in: [admin.email, editor.email] } } });
  await prisma.user.createMany({
    data: [
      { name: 'Admin', email: admin.email, role: 'ADMIN', passwordHash: await bcrypt.hash(admin.password, 4) },
      { name: 'Editor', email: editor.email, role: 'EDITOR', passwordHash: await bcrypt.hash(editor.password, 4) },
    ],
  });
  token = `Bearer ${(await request(app).post(`${API}/auth/login`).send(admin)).body.data.token}`;
  editorToken = `Bearer ${(await request(app).post(`${API}/auth/login`).send(editor)).body.data.token}`;
});

beforeEach(async () => {
  await prisma.siteSetting.deleteMany({ where: { key: { in: ['mailServer', 'mediaStorage'] } } });
  mail.verify.mockReset().mockResolvedValue(true);
  mail.sendMail.mockReset().mockResolvedValue({});
  mail.options.length = 0;
  ping.mockReset().mockResolvedValue({ status: 'ok' });
});

afterAll(async () => {
  await prisma.siteSetting.deleteMany({ where: { key: { in: ['mailServer', 'mediaStorage'] } } });
  await prisma.user.deleteMany({ where: { email: { in: [admin.email, editor.email] } } });
  await prisma.$disconnect();
});

describe('email server settings', () => {
  it('is for admins only', async () => {
    await request(app).get(`${API}/integrations`).expect(401);
    await request(app).get(`${API}/integrations`).set('Authorization', editorToken).expect(403);
    const res = await request(app).get(`${API}/integrations`).set('Authorization', token).expect(200);
    expect(res.body.data.mail.source).toBe('none');
    expect(res.body.data.canEncrypt).toBe(true);
  });

  it('saves after the server accepts the sign-in, and never shows the password again', async () => {
    const res = await request(app).put(`${API}/integrations/mail`).set('Authorization', token).send(mailBody).expect(200);
    expect(mail.verify).toHaveBeenCalledOnce();
    expect(mail.options[0]).toMatchObject({ host: 'smtp.gmail.com', port: 587, secure: false, auth: { user: 'owner@gmail.com', pass: mailBody.password } });
    expect(res.body.data.mail).toMatchObject({ source: 'admin', host: 'smtp.gmail.com', hasPassword: true, passwordHint: '••••mnop' });
    expect(JSON.stringify(res.body)).not.toContain('efgh');

    // Stored encrypted, and kept when the form is saved again without a new password
    const row = await prisma.siteSetting.findUnique({ where: { key: 'mailServer' } });
    expect(JSON.stringify(row?.value)).not.toContain('efgh');
    const { password: _password, ...withoutPassword } = mailBody;
    await request(app).put(`${API}/integrations/mail`).set('Authorization', token).send({ ...withoutPassword, port: 465 }).expect(200);
    const server = await IntegrationService.mailServer();
    expect(server).toMatchObject({ host: 'smtp.gmail.com', port: 465, password: mailBody.password, from: '"Webnion" <owner@gmail.com>' });

    // The public settings never carry it
    const settings = await request(app).get(`${API}/site-settings`).expect(200);
    expect(JSON.stringify(settings.body)).not.toContain('smtp.gmail.com');
    const status = await request(app).get(`${API}/site-settings/status`).set('Authorization', token).expect(200);
    expect(status.body.data.mailConfigured).toBe(true);
  });

  it('refuses a sign-in the server rejects, and keeps nothing', async () => {
    mail.verify.mockRejectedValue(new Error('Invalid login: 535-5.7.8 Username and Password not accepted'));
    const res = await request(app).put(`${API}/integrations/mail`).set('Authorization', token).send(mailBody).expect(400);
    expect(res.body.message).toContain('Username and Password not accepted');
    expect(await prisma.siteSetting.findUnique({ where: { key: 'mailServer' } })).toBeNull();
  });

  it('refuses private servers, odd ports and header tricks', async () => {
    await request(app).put(`${API}/integrations/mail`).set('Authorization', token).send({ ...mailBody, host: 'mail.internal-only.com' }).expect(400);
    for (const bad of [{ host: 'https://smtp.gmail.com' }, { host: 'localhost' }, { port: 22 }, { fromName: 'Evil\r\nBcc: x@y.z' }, { fromEmail: 'not-an-email' }, { extra: true }]) {
      await request(app).put(`${API}/integrations/mail`).set('Authorization', token).send({ ...mailBody, ...bad }).expect(400);
    }
    expect(mail.verify).not.toHaveBeenCalled();
  });

  it('sends a test email through the saved server, and can be removed', async () => {
    await request(app).post(`${API}/integrations/mail/test`).set('Authorization', token).send({ to: 'me@example.com' }).expect(400);
    await request(app).put(`${API}/integrations/mail`).set('Authorization', token).send(mailBody).expect(200);
    await request(app).post(`${API}/integrations/mail/test`).set('Authorization', token).send({ to: 'me@example.com' }).expect(200);
    expect(mail.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'me@example.com', from: '"Webnion" <owner@gmail.com>' }));

    const res = await request(app).delete(`${API}/integrations/mail`).set('Authorization', token).expect(200);
    expect(res.body.data.mail.source).toBe('none');
    expect(await IntegrationService.mailServer()).toBeNull();
  });

  it('logs changes without the password', async () => {
    await request(app).put(`${API}/integrations/mail`).set('Authorization', token).send(mailBody).expect(200);
    const log = await prisma.activityLog.findFirst({ where: { resource: 'integrations' }, orderBy: { createdAt: 'desc' } });
    expect(log?.summary).toBe('Updated the email server');
    expect(JSON.stringify(log)).not.toContain('efgh');
  });
});

describe('media storage settings', () => {
  it('saves Cloudinary once it answers, and uploads use it', async () => {
    const res = await request(app).put(`${API}/integrations/media`).set('Authorization', token).send(mediaBody).expect(200);
    expect(ping).toHaveBeenCalledOnce();
    expect(res.body.data.media).toMatchObject({ source: 'admin', target: 'cloudinary', cloudName: 'webnion-cloud', apiKeyHint: '••••2345', secretHint: '••••-123', hasSecret: true });
    expect(JSON.stringify(res.body)).not.toContain('aBcDeFgH');
    expect(await IntegrationService.mediaStorage()).toEqual({ cloudName: 'webnion-cloud', apiKey: mediaBody.apiKey, apiSecret: mediaBody.apiSecret, folder: 'webnion/site' });

    // Saving again with the key and secret left empty keeps them
    await request(app).put(`${API}/integrations/media`).set('Authorization', token).send({ ...mediaBody, apiKey: '', apiSecret: '', folder: 'other' }).expect(200);
    expect(await IntegrationService.mediaStorage()).toMatchObject({ apiSecret: mediaBody.apiSecret, folder: 'other' });
  });

  it('refuses keys Cloudinary rejects, and falls back once removed', async () => {
    ping.mockRejectedValue({ error: { message: 'Invalid api_key 123456789012345' } });
    const res = await request(app).put(`${API}/integrations/media`).set('Authorization', token).send(mediaBody).expect(400);
    expect(res.body.message).toContain('Invalid api_key');
    expect(await prisma.siteSetting.findUnique({ where: { key: 'mediaStorage' } })).toBeNull();

    await request(app).put(`${API}/integrations/media`).set('Authorization', token).send({ ...mediaBody, cloudName: 'bad name!' }).expect(400);
    await request(app).put(`${API}/integrations/media`).set('Authorization', token).send({ ...mediaBody, apiKey: 'abc' }).expect(400);
    await request(app).put(`${API}/integrations/media`).set('Authorization', token).send({ ...mediaBody, apiSecret: '' }).expect(400);

    ping.mockResolvedValue({ status: 'ok' });
    await request(app).put(`${API}/integrations/media`).set('Authorization', token).send(mediaBody).expect(200);
    await request(app).post(`${API}/integrations/media/test`).set('Authorization', token).expect(200);
    const removed = await request(app).delete(`${API}/integrations/media`).set('Authorization', token).expect(200);
    expect(removed.body.data.media.source).toBe('none');
    expect(await IntegrationService.mediaStorage()).toBeNull();
  });
});
