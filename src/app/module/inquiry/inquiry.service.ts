import { waitUntil } from '@vercel/functions';
import { config } from '../../config/index.js';
import { sendMail } from '../../lib/mailer.js';
import { prisma } from '../../lib/prisma.js';
import { inquiryNotificationTemplate } from '../../templates/inquiry.template.js';
import { ActivityLogService } from '../activity-log/activity-log.service.js';
import { SiteSettingService } from '../site-setting/site-setting.service.js';
import type { CreateInquiryInput, SpamFilterInput, UpdateInquiryInput } from './inquiry.interface.js';
import { InquirySpam, normalizeBlockEntry } from './inquiry.spam.js';

const create = async ({ website, ...data }: CreateInquiryInput) => {
  // Bots get the normal success response and nothing is stored
  if (website) {
    await InquirySpam.logBlocked(data.email, 'Hidden field filled in (a bot)');
    return;
  }

  // Spam is dropped quietly with the same success response; a mistake a person can fix is refused with a message
  const verdict = await InquirySpam.check(data);
  if (verdict.action !== 'accept') {
    await InquirySpam.logBlocked(data.email, verdict.reason);
    if (verdict.action === 'refuse') throw verdict.error;
    return;
  }

  const inquiry = await prisma.inquiry.create({ data });
  await ActivityLogService.record({ action: 'INQUIRY', resource: 'inquiries', resourceId: inquiry.id, summary: `New inquiry from ${inquiry.name || inquiry.email}${inquiry.source === 'chat' ? ' (chat assistant)' : ''}`, actorName: 'Website visitor' });

  // The inquiry is already saved, so a mail failure must not fail the request. waitUntil keeps a Vercel function awake
  // until the email is sent; without it the function can be frozen as soon as it has answered.
  const recipients = (await SiteSettingService.inquiryRecipients().catch(() => undefined)) ?? [config.INQUIRY_NOTIFY_TO];
  waitUntil(
    sendMail({
      to: recipients.join(', '),
      replyTo: inquiry.email,
      subject: `New project inquiry from ${(inquiry.name || inquiry.email).replace(/[\r\n]+/g, ' ')}`,
      html: inquiryNotificationTemplate(inquiry),
    }).catch((error) => console.error('Inquiry email failed', error)),
  );
};

const list = () => prisma.inquiry.findMany({ orderBy: { createdAt: 'desc' } });

const update = (id: string, data: UpdateInquiryInput) => prisma.inquiry.update({ where: { id }, data });

const remove = async (id: string) => {
  await prisma.inquiry.delete({ where: { id } });
};

// Adds the sender to the block list and clears every message from that address out of the inbox
const blockSender = async (id: string) => {
  const inquiry = await prisma.inquiry.findUniqueOrThrow({ where: { id }, select: { email: true } });
  const filter = await InquirySpam.getFilter();
  const email = normalizeBlockEntry(inquiry.email);
  if (!filter.blockedEmails.some((entry) => normalizeBlockEntry(entry) === email)) {
    await InquirySpam.saveFilter({ ...filter, blockedEmails: [email, ...filter.blockedEmails] });
  }
  const { count } = await prisma.inquiry.deleteMany({ where: { email: inquiry.email } });
  return { email, removed: count };
};

const spamFilter = async () => ({ filter: await InquirySpam.getFilter(), blocked: await InquirySpam.getLog() });

const saveSpamFilter = async (input: SpamFilterInput) => {
  await InquirySpam.saveFilter(input);
  return spamFilter();
};

export const InquiryService = { create, list, update, remove, blockSender, spamFilter, saveSpamFilter };
