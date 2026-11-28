import { z } from 'zod';
import { localizedContentSchema, slugSchema, sortFields } from '../../utils/validators.js';

// Bangla may be added later, so only English is required
const localized = (max: number) => z.strictObject({ en: z.string().trim().min(1).max(max), bn: z.string().trim().max(max).default('') });
const optionalLocalized = (max: number) => z.strictObject({ en: z.string().trim().max(max), bn: z.string().trim().max(max).default('') });

// Pages live at /<locale>/<slug>, next to the website's own pages, so their addresses cannot be taken
export const RESERVED_PAGE_SLUGS = [
  'admin', 'api', 'blog', 'case-studies', 'contact', 'en', 'bn', 'images', 'insights', 'pricing', 'products', 'project', 'projects',
  'reviews', 'service', 'services', 'team', 'uploads', 'sitemap', 'robots', 'icon', 'favicon', '_next',
];

const pageSlug = slugSchema.refine((slug) => !RESERVED_PAGE_SLUGS.includes(slug), 'This address is already used by the website. Choose another, such as privacy-policy');

const createPage = z.strictObject({
  slug: pageSlug,
  title: localized(200),
  summary: optionalLocalized(400).nullable().optional(),
  content: localizedContentSchema,
  inFooter: z.boolean().optional(),
  inHeader: z.boolean().optional(),
  ...sortFields,
});

export const PageValidation = {
  create: createPage,
  update: createPage.partial(),
};
