import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || undefined)
    .optional();

// The contact page only requires an email, so these may be blank, but must be valid when filled in
const blankOr = (schema: z.ZodString) =>
  z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.union([z.literal(''), schema]).default(''));

export const InquiryValidation = {
  create: z.strictObject({
    name: blankOr(z.string().min(2, 'Name is too short').max(100)),
    email: z.email('Enter a valid email address').trim().toLowerCase().max(200),
    phone: blankOr(z.string().regex(/^\+?[0-9][0-9\s()-]{6,18}$/, 'Enter a valid phone number')),
    company: optionalText(150),
    service: optionalText(150),
    budget: optionalText(60),
    country: optionalText(100),
    existingWebsite: optionalText(300),
    message: blankOr(z.string().min(10, 'Please add a little more detail').max(2000)),
    locale: z.enum(['en', 'bn']).default('en'),
    // Where the visitor sent it from: the form, or the chat assistant after they checked the details
    source: z.enum(['form', 'chat']).default('form'),
    // Honeypot: hidden from people, filled in by bots
    website: z.string().max(200).optional(),
  }),
  // An address (name@example.com) or a whole domain (example.com or @example.com)
  spamFilter: z.strictObject({
    blockedEmails: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .transform((value) => value.replace(/^@/, ''))
          .pipe(z.union([z.email('Use an email address or a domain such as example.com'), z.string().regex(/^(?=.{3,200}$)([a-z0-9-]+\.)+[a-z]{2,}$/, 'Use an email address or a domain such as example.com')])),
      )
      .max(1000)
      .transform((list) => [...new Set(list)]),
    blockedWords: z
      .array(z.string().trim().min(2, 'Blocked words need at least 2 letters').max(80))
      .max(300)
      .transform((list) => [...new Set(list.map((word) => word.toLowerCase()))]),
    maxLinks: z.number().int().min(0).max(20),
    cooldownMinutes: z.number().int().min(0).max(1440),
    blockDisposable: z.boolean(),
    blockDuplicates: z.boolean(),
  }),
  update: z.strictObject({
    status: z.enum(['NEW', 'CONTACTED', 'CLOSED']).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  }),
};
