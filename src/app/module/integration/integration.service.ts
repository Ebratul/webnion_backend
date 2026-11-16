import { v2 as cloudinary } from 'cloudinary';
import nodemailer from 'nodemailer';
import type { Prisma } from '../../../generated/prisma/client.js';
import { config } from '../../config/index.js';
import { prisma } from '../../lib/prisma.js';
import { checkPublicHost } from '../../lib/safeUrl.js';
import { canEncrypt, decryptSecret, encryptSecret } from '../../lib/secrets.js';
import { AppError } from '../../utils/AppError.js';
import type { MailServerInput, MediaStorageInput } from './integration.validation.js';

// The email server and Cloudinary, set in the admin panel under Email & Storage. Each is one site_settings row that the
// public settings route never returns. Passwords are encrypted like the AI keys. While a row is missing, the
// SMTP_* and CLOUDINARY_* environment keys are used, so a server set up through .env keeps working.

const MAIL_KEY = 'mailServer';
const MEDIA_KEY = 'mediaStorage';
const MAIL_SLOT = 'mail.password';
const MEDIA_SLOT = 'media.apiSecret';

interface StoredMail {
  host: string;
  port: number;
  user: string;
  password?: string;
  passwordLast4?: string;
  fromName: string;
  fromEmail: string;
}

interface StoredMedia {
  cloudName: string;
  apiKey: string;
  apiSecret?: string;
  secretLast4?: string;
  folder: string;
}

export interface MailServer {
  host: string;
  port: number;
  user?: string;
  password?: string;
  from: string;
}

export interface MediaStorage {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

const readRow = async <T>(key: string) => (await prisma.siteSetting.findUnique({ where: { key } }))?.value as T | undefined;
const writeRow = (key: string, value: object) =>
  prisma.siteSetting.upsert({ where: { key }, update: { value: value as Prisma.InputJsonValue }, create: { key, value: value as Prisma.InputJsonValue } });
const deleteRow = (key: string) => prisma.siteSetting.deleteMany({ where: { key } });

const last4 = (value: string) => value.slice(-4);
// Display names go into a mail header, so quotes and line breaks are taken out
const fromHeader = (name: string, email: string) => (name ? `"${name.replace(/["\\\r\n]/g, '')}" <${email}>` : email);

// --- Email ---------------------------------------------------------------------------------------------------------

// The server inquiry emails go through: the admin's settings, or the environment keys until those are saved
const mailServer = async (): Promise<MailServer | null> => {
  const stored = await readRow<StoredMail>(MAIL_KEY).catch(() => undefined);
  if (stored?.host) {
    return { host: stored.host, port: stored.port, user: stored.user || undefined, password: decryptSecret(stored.password, MAIL_SLOT), from: fromHeader(stored.fromName, stored.fromEmail) };
  }
  if (config.SMTP_HOST) return { host: config.SMTP_HOST, port: config.SMTP_PORT, user: config.SMTP_USER, password: config.SMTP_PASS, from: config.MAIL_FROM };
  return null;
};

const transport = (server: MailServer) =>
  nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.port === 465,
    auth: server.user ? { user: server.user, pass: server.password ?? '' } : undefined,
    // A wrong host should fail in seconds, not hold the request until Vercel stops it
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

// The mail server's own words help the admin fix a setting, such as "Username and Password not accepted"
const mailError = (error: unknown) => {
  const message = String((error as Error)?.message ?? error).replace(/\s+/g, ' ').trim().slice(0, 300);
  return new AppError(400, `The mail server said: ${message}`);
};

const getMail = async () => {
  const stored = await readRow<StoredMail>(MAIL_KEY);
  if (stored?.host) {
    const readable = Boolean(decryptSecret(stored.password, MAIL_SLOT));
    return {
      source: 'admin' as const,
      host: stored.host,
      port: stored.port,
      user: stored.user,
      fromName: stored.fromName,
      fromEmail: stored.fromEmail,
      hasPassword: readable,
      passwordHint: readable && stored.passwordLast4 ? `••••${stored.passwordLast4}` : '',
      passwordUnreadable: Boolean(stored.password) && !readable,
    };
  }
  // Settings from .env are shown so the admin knows what is in use, but never the password
  return {
    source: config.SMTP_HOST ? ('env' as const) : ('none' as const),
    host: config.SMTP_HOST ?? '',
    port: config.SMTP_PORT,
    user: config.SMTP_USER ?? '',
    fromName: '',
    fromEmail: '',
    envFrom: config.MAIL_FROM,
    hasPassword: Boolean(config.SMTP_PASS),
    passwordHint: '',
    passwordUnreadable: false,
  };
};

// Saved only once the server accepts the sign-in, so a typo never quietly stops the inquiry emails
const saveMail = async (input: MailServerInput) => {
  const current = await readRow<StoredMail>(MAIL_KEY);
  const hostProblem = await checkPublicHost(input.host);
  if (hostProblem) throw new AppError(400, `Mail server: ${hostProblem}`);

  let password = current?.password;
  let passwordLast4 = current?.passwordLast4;
  if (input.clearPassword) {
    password = undefined;
    passwordLast4 = undefined;
  } else if (input.password) {
    if (!canEncrypt()) throw new AppError(503, 'AI_SECRETS_KEY is not set on the server, so passwords cannot be saved');
    password = encryptSecret(input.password, MAIL_SLOT);
    passwordLast4 = last4(input.password);
  }

  const plain = input.password || (input.clearPassword ? undefined : decryptSecret(current?.password, MAIL_SLOT));
  try {
    await transport({ host: input.host, port: input.port, user: input.user || undefined, password: plain, from: input.fromEmail }).verify();
  } catch (error) {
    throw mailError(error);
  }

  const next: StoredMail = { host: input.host, port: input.port, user: input.user ?? '', fromName: input.fromName ?? '', fromEmail: input.fromEmail };
  if (password) Object.assign(next, { password, passwordLast4 });
  await writeRow(MAIL_KEY, next);
  return getMail();
};

const clearMail = async () => {
  await deleteRow(MAIL_KEY);
  return getMail();
};

const sendTestMail = async (to: string) => {
  const server = await mailServer();
  if (!server) throw new AppError(400, 'Set up the email server first');
  try {
    await transport(server).sendMail({
      from: server.from,
      to,
      subject: 'Test email from your website',
      html: '<p>This is a test from Email &amp; Storage in the admin panel.</p><p>If you can read it, new inquiries will reach you by email.</p>',
    });
  } catch (error) {
    throw mailError(error);
  }
};

// --- Media ---------------------------------------------------------------------------------------------------------

// Cloudinary for uploads: the admin's settings, or the environment keys until those are saved
const mediaStorage = async (): Promise<MediaStorage | null> => {
  const stored = await readRow<StoredMedia>(MEDIA_KEY).catch(() => undefined);
  if (stored?.cloudName) {
    const apiSecret = decryptSecret(stored.apiSecret, MEDIA_SLOT);
    // An unreadable secret would fail every upload, so the next store is used instead
    return apiSecret ? { cloudName: stored.cloudName, apiKey: stored.apiKey, apiSecret, folder: stored.folder } : null;
  }
  return config.cloudinary;
};

// Where uploads go now, in the order upload.service tries them
const uploadTarget = (media: MediaStorage | null) =>
  media ? ('cloudinary' as const) : process.env.BLOB_READ_WRITE_TOKEN && process.env.VERCEL ? ('blob' as const) : process.env.VERCEL ? ('none' as const) : ('disk' as const);

const getMedia = async () => {
  const [stored, media] = await Promise.all([readRow<StoredMedia>(MEDIA_KEY), mediaStorage()]);
  const target = uploadTarget(media);
  if (stored?.cloudName) {
    const readable = Boolean(decryptSecret(stored.apiSecret, MEDIA_SLOT));
    return {
      source: 'admin' as const,
      target,
      cloudName: stored.cloudName,
      apiKeyHint: `••••${last4(stored.apiKey)}`,
      folder: stored.folder,
      hasSecret: readable,
      secretHint: readable && stored.secretLast4 ? `••••${stored.secretLast4}` : '',
      secretUnreadable: Boolean(stored.apiSecret) && !readable,
    };
  }
  return {
    source: config.cloudinary ? ('env' as const) : ('none' as const),
    target,
    cloudName: config.cloudinary?.cloudName ?? '',
    apiKeyHint: config.cloudinary ? `••••${last4(config.cloudinary.apiKey)}` : '',
    folder: config.cloudinary?.folder ?? config.CLOUDINARY_FOLDER,
    hasSecret: Boolean(config.cloudinary),
    secretHint: '',
    secretUnreadable: false,
  };
};

const pingCloudinary = async (media: MediaStorage) => {
  cloudinary.config({ cloud_name: media.cloudName, api_key: media.apiKey, api_secret: media.apiSecret, secure: true });
  try {
    await cloudinary.api.ping();
  } catch (error) {
    const raw = (error as { error?: { message?: string }; message?: string })?.error?.message ?? (error as Error)?.message ?? 'No answer';
    throw new AppError(400, `Cloudinary said: ${String(raw).replace(/\s+/g, ' ').slice(0, 300)}`);
  }
};

// Saved only once Cloudinary accepts the keys, so a typo never breaks uploads
const saveMedia = async (input: MediaStorageInput) => {
  const current = await readRow<StoredMedia>(MEDIA_KEY);
  // The API key is shown masked, so leaving it empty keeps the saved one
  const apiKey = input.apiKey || current?.apiKey;
  if (!apiKey) throw new AppError(400, 'Enter the API key');
  const apiSecret = input.apiSecret || decryptSecret(current?.apiSecret, MEDIA_SLOT);
  if (!apiSecret) throw new AppError(400, 'Enter the API secret');
  if (!canEncrypt()) throw new AppError(503, 'AI_SECRETS_KEY is not set on the server, so secrets cannot be saved');

  await pingCloudinary({ cloudName: input.cloudName, apiKey, apiSecret, folder: input.folder });

  await writeRow(MEDIA_KEY, { cloudName: input.cloudName, apiKey, apiSecret: encryptSecret(apiSecret, MEDIA_SLOT), secretLast4: last4(apiSecret), folder: input.folder } satisfies StoredMedia);
  return getMedia();
};

const clearMedia = async () => {
  await deleteRow(MEDIA_KEY);
  return getMedia();
};

const testMedia = async () => {
  const media = await mediaStorage();
  if (!media) throw new AppError(400, 'Cloudinary is not set up');
  await pingCloudinary(media);
};

const get = async () => ({ mail: await getMail(), media: await getMedia(), canEncrypt: canEncrypt() });

export const IntegrationService = { get, mailServer, transport, saveMail, clearMail, sendTestMail, mediaStorage, saveMedia, clearMedia, testMedia };
