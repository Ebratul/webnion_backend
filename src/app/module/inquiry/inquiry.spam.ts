import type { Prisma } from '../../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import type { CreateInquiryInput } from './inquiry.interface.js';

// The admin's spam rules. Kept in site_settings under a key the public settings route never returns, because the
// block list holds other people's addresses.
export interface SpamFilter {
  // Full addresses (name@example.com) or whole domains (example.com)
  blockedEmails: string[];
  // Words or phrases. A message containing one is dropped.
  blockedWords: string[];
  // More links than this in the message is refused
  maxLinks: number;
  // One message per address in this many minutes. 0 turns it off.
  cooldownMinutes: number;
  // Refuse throwaway inboxes such as mailinator.com
  blockDisposable: boolean;
  // Drop a message whose text was already sent in the last day, from any address
  blockDuplicates: boolean;
}

export interface BlockedEntry {
  email: string;
  reason: string;
  at: string;
}

const FILTER_KEY = 'spamFilter';
const LOG_KEY = 'spamLog';
const LOG_SIZE = 40;

export const DEFAULT_SPAM_FILTER: SpamFilter = {
  blockedEmails: [],
  blockedWords: [],
  maxLinks: 3,
  cooldownMinutes: 5,
  blockDisposable: true,
  blockDuplicates: true,
};

// Well-known throwaway inbox services. Real customers do not write from these.
const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com', '20minutemail.com', 'burnermail.io', 'discard.email', 'dispostable.com', 'emailondeck.com',
  'fakeinbox.com', 'getairmail.com', 'getnada.com', 'grr.la', 'guerrillamail.biz', 'guerrillamail.com',
  'guerrillamail.de', 'guerrillamail.info', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com',
  'inboxkitten.com', 'maildrop.cc', 'mailcatch.com', 'mailinator.com', 'mailinator.net', 'mailnesia.com',
  'mintemail.com', 'mohmal.com', 'mytemp.email', 'nada.email', 'pokemail.net', 'sharklasers.com', 'spam4.me',
  'spamgourmet.com', 'tempail.com', 'tempinbox.com', 'tempmail.com', 'tempmail.net', 'tempmailo.com', 'temp-mail.org',
  'temp-mail.io', 'tempr.email', 'throwawaymail.com', 'tmpmail.net', 'tmpmail.org', 'trashmail.com', 'trashmail.de',
  'yopmail.com', 'yopmail.fr', 'yopmail.net',
]);

const LINK = /(?:https?:\/\/|www\.)\S+/i;
const LINKS = /(?:https?:\/\/|www\.)\S+/gi;

const readRow = async <T>(key: string): Promise<T | undefined> =>
  (await prisma.siteSetting.findUnique({ where: { key } }))?.value as T | undefined;

const writeRow = (key: string, value: Prisma.InputJsonValue) =>
  prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });

const getFilter = async (): Promise<SpamFilter> => ({ ...DEFAULT_SPAM_FILTER, ...(await readRow<Partial<SpamFilter>>(FILTER_KEY)) });

const saveFilter = async (filter: SpamFilter) => {
  await writeRow(FILTER_KEY, filter as unknown as Prisma.InputJsonValue);
  return filter;
};

const getLog = async () => (await readRow<BlockedEntry[]>(LOG_KEY)) ?? [];

// The last few blocked messages, so the admin can spot a real customer caught by a rule and unblock them
const logBlocked = async (email: string, reason: string) => {
  try {
    const log = await getLog();
    await writeRow(LOG_KEY, [{ email, reason, at: new Date().toISOString() }, ...log].slice(0, LOG_SIZE) as unknown as Prisma.InputJsonValue);
  } catch (error) {
    console.error('Spam log failed', error);
  }
};

const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1);

// "@example.com" and "Example.com" both mean the domain
export const normalizeBlockEntry = (entry: string) => entry.trim().toLowerCase().replace(/^@/, '');

const isBlockedAddress = (email: string, blocked: string[]) => {
  const domain = domainOf(email);
  return blocked.some((entry) => {
    const value = normalizeBlockEntry(entry);
    if (value.includes('@')) return value === email;
    // A domain also covers its subdomains, so mail.example.com is blocked with example.com
    return domain === value || domain.endsWith(`.${value}`);
  });
};

// A blocked word matches whole words in English and anywhere in other scripts, where words are not split by spaces
const containsWord = (text: string, word: string) => {
  const needle = word.trim().toLowerCase();
  if (!needle) return false;
  if (/^[\p{Script=Latin}\d\s'-]+$/u.test(needle)) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\d])${escaped}(?![\\p{L}\\d])`, 'iu').test(text);
  }
  return text.toLowerCase().includes(needle);
};

type Verdict = { action: 'accept' } | { action: 'drop'; reason: string } | { action: 'refuse'; reason: string; error: AppError };

// Decides what happens to a message before it is stored. Spam is dropped quietly: the sender sees the normal
// success message, so they learn nothing about the rules. Mistakes a real person can fix get a clear message instead.
const check = async (input: Omit<CreateInquiryInput, 'website'>): Promise<Verdict> => {
  const filter = await getFilter();
  const email = input.email;
  const text = [input.name, input.company, input.service, input.existingWebsite, input.message].filter(Boolean).join('\n');

  if (isBlockedAddress(email, filter.blockedEmails)) return { action: 'drop', reason: 'Blocked address' };

  const word = filter.blockedWords.find((candidate) => containsWord(text, candidate));
  if (word) return { action: 'drop', reason: `Blocked word: ${word}` };

  // People type their name; bots paste links into it
  if (LINK.test(input.name) || LINK.test(input.company ?? '')) return { action: 'drop', reason: 'Link in the name or company' };

  if (filter.blockDisposable && DISPOSABLE_DOMAINS.has(domainOf(email))) {
    return { action: 'refuse', reason: 'Throwaway email address', error: new AppError(400, 'Please use your regular email address so we can reply to you.', 'DISPOSABLE_EMAIL') };
  }

  const links = input.message.match(LINKS)?.length ?? 0;
  if (links > filter.maxLinks) {
    return {
      action: 'refuse',
      reason: `${links} links in the message`,
      error: new AppError(400, filter.maxLinks === 0 ? 'Please remove the links from your message.' : `Please keep your message to ${filter.maxLinks} links or fewer.`, 'TOO_MANY_LINKS', { maxLinks: filter.maxLinks }),
    };
  }

  if (filter.cooldownMinutes > 0) {
    const since = new Date(Date.now() - filter.cooldownMinutes * 60_000);
    const recent = await prisma.inquiry.findFirst({ where: { email, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    if (recent) {
      const wait = Math.max(Math.ceil((recent.createdAt.getTime() + filter.cooldownMinutes * 60_000 - Date.now()) / 60_000), 1);
      return {
        action: 'refuse',
        reason: 'Sent again too soon',
        error: new AppError(429, `We already have your message. You can send another from this email in ${wait} minute${wait === 1 ? '' : 's'}.`, 'INQUIRY_COOLDOWN', { minutes: wait }),
      };
    }
  }

  // Campaigns send the same text from many addresses. Short messages such as "Please call me" are left alone.
  if (filter.blockDuplicates && input.message.length >= 40) {
    const since = new Date(Date.now() - 24 * 60 * 60_000);
    const copy = await prisma.inquiry.findFirst({ where: { message: input.message, email: { not: email }, createdAt: { gte: since } }, select: { id: true } });
    if (copy) return { action: 'drop', reason: 'Same message as another sender' };
  }

  return { action: 'accept' };
};

export const InquirySpam = { check, getFilter, saveFilter, getLog, logBlocked };
