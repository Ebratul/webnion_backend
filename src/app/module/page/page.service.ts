import type { Page as PageRow, Prisma } from '../../../generated/prisma/client.js';
import type { Locale } from '../../interfaces/index.js';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import { createContentService } from '../../utils/content.js';
import { pickContent } from '../../utils/localize.js';
import type { PublicPage, PublicPageDetail } from './page.interface.js';
import { languageProblem } from './page.validation.js';

// A page in one language is shown in it whatever language is asked for; a page in both falls back to English for a text
// left empty
const shownIn = (row: PageRow, locale: Locale): Locale => (row.language === 'en' || row.language === 'bn' ? row.language : locale);

const pickText = (value: unknown, locale: Locale) => {
  const text = value as Partial<Record<Locale, string>> | null;
  return text?.[locale] || text?.en || text?.bn || '';
};

const toPublic = (row: PageRow, locale: Locale): PublicPage => ({
  id: row.id,
  slug: row.slug,
  language: row.language as PublicPage['language'],
  title: pickText(row.title, shownIn(row, locale)),
  summary: pickText(row.summary, shownIn(row, locale)),
  inFooter: row.inFooter,
  inHeader: row.inHeader,
  updatedAt: row.updatedAt,
});

const getPublicBySlug = async (slug: string, locale: Locale): Promise<PublicPageDetail> => {
  const row = await prisma.page.findFirst({ where: { slug, isActive: true } });
  if (!row) throw new AppError(404, 'Page not found');
  const content = pickContent(row.content, shownIn(row, locale));
  return { ...toPublic(row, locale), content: content.blocks, contentLocale: content.locale };
};

// A change may carry only some fields, so the languages are checked on the page as it will be saved
const update = async (id: string, data: Record<string, unknown>) => {
  const row = await prisma.page.findUnique({ where: { id } });
  if (!row) throw new AppError(404, 'Page not found');
  const problem = languageProblem({ ...row, ...data } as Parameters<typeof languageProblem>[0]);
  if (problem) throw new AppError(400, problem);
  return prisma.page.update({ where: { id }, data: data as Prisma.PageUpdateInput });
};

export const PageService = {
  ...createContentService<PageRow, PublicPage>(prisma.page, toPublic),
  getPublicBySlug,
  update,
};
