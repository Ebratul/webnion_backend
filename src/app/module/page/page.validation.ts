import { z } from 'zod';
import { contentBlockSchema, slugSchema, sortFields } from '../../utils/validators.js';

// A page is written in English, in Bangla, or in both. Each text can be empty here; languageProblem below says which
// ones the page's language needs, as the same check also runs on a change against the stored page.
export const PAGE_LANGUAGES = ['both', 'en', 'bn'] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

const text = (max: number) => z.string().trim().max(max).default('');
const localized = (max: number) => z.strictObject({ en: text(max), bn: text(max) });
const blocks = z.array(contentBlockSchema).max(400);

const NAMES = { en: 'English', bn: 'Bangla' } as const;

interface PageTexts {
  language?: PageLanguage | null;
  title?: { en?: string; bn?: string } | unknown;
  content?: { en?: unknown[]; bn?: unknown[] } | unknown;
}

// The page's title and content in every language it is shown in. 'both' pages need both, as the website then offers the
// language button on them.
export const languageProblem = (page: PageTexts): string | null => {
  // A page saved without a language is an English page, as the database's default says
  const language = page.language ?? 'en';
  const title = (page.title ?? {}) as { en?: string; bn?: string };
  const content = (page.content ?? {}) as { en?: unknown[]; bn?: unknown[] };
  for (const locale of language === 'both' ? (['en', 'bn'] as const) : [language]) {
    if (!title[locale]?.trim()) return `Write the ${NAMES[locale]} title`;
    if (!content[locale]?.length) return `Add the ${NAMES[locale]} content`;
  }
  return null;
};

// Pages live at /<locale>/<slug>, next to the website's own pages, so their addresses cannot be taken
export const RESERVED_PAGE_SLUGS = [
  'admin', 'api', 'blog', 'case-studies', 'contact', 'en', 'bn', 'images', 'insights', 'pricing', 'products', 'project', 'projects',
  'reviews', 'service', 'services', 'team', 'uploads', 'sitemap', 'robots', 'icon', 'favicon', '_next',
];

const pageSlug = slugSchema.refine((slug) => !RESERVED_PAGE_SLUGS.includes(slug), 'This address is already used by the website. Choose another, such as privacy-policy');

const pageFields = z.strictObject({
  slug: pageSlug,
  language: z.enum(PAGE_LANGUAGES).optional(),
  title: localized(200),
  summary: localized(400).nullable().optional(),
  content: z.strictObject({ en: blocks.optional(), bn: blocks.optional() }),
  inFooter: z.boolean().optional(),
  inHeader: z.boolean().optional(),
  ...sortFields,
});

export const PageValidation = {
  create: pageFields.superRefine((page, ctx) => {
    const problem = languageProblem(page);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: [problem.endsWith('title') ? 'title' : 'content'] });
  }),
  // Checked against the stored page in PageService.update, as a change may carry only some of the fields
  update: pageFields.partial(),
};
