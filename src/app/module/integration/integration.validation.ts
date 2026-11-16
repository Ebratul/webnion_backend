import { z } from 'zod';

// A server name only: no scheme, path or port, which have their own fields
const hostname = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'Enter the server name only, such as smtp.gmail.com');

const mailServer = z.strictObject({
  host: hostname,
  port: z.coerce.number().int().refine((port) => [25, 465, 587, 2525].includes(port), 'Use port 465, 587, 2525 or 25'),
  user: z.string().trim().max(200).optional(),
  // Left out to keep the saved password
  password: z.string().max(500).optional(),
  clearPassword: z.boolean().optional(),
  // Shown as the sender's name, so line breaks are refused rather than allowed into a mail header
  fromName: z.string().trim().max(100).regex(/^[^\r\n<>"]*$/, 'Use letters and spaces only').optional(),
  fromEmail: z.email('Enter the address emails are sent from').max(200),
});

const mediaStorage = z.strictObject({
  cloudName: z.string().trim().regex(/^[a-z0-9_-]{1,100}$/i, 'Copy the cloud name from your Cloudinary dashboard'),
  // Left empty to keep the saved key and secret
  apiKey: z.string().trim().regex(/^\d{6,30}$/, 'The API key is a long number').optional().or(z.literal('')),
  apiSecret: z.string().trim().regex(/^[\w-]{10,100}$/, 'Copy the API secret from your Cloudinary dashboard').optional().or(z.literal('')),
  folder: z.string().trim().regex(/^[\w-]+(\/[\w-]+)*$/, 'Use letters, numbers, dashes and slashes').max(100),
});

const testMail = z.strictObject({ to: z.email('Enter an email address').max(200) });

export type MailServerInput = z.infer<typeof mailServer>;
export type MediaStorageInput = z.infer<typeof mediaStorage>;

export const IntegrationValidation = { mailServer, mediaStorage, testMail };
