import type { Page as PageRow } from '../../../generated/prisma/client.js';
import type { Locale } from '../../interfaces/index.js';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import { createContentService } from '../../utils/content.js';
import { pickContent } from '../../utils/localize.js';
import type { PublicPage, PublicPageDetail } from './page.interface.js';

// Bangla is optional on pages and saved as an empty string, which falls back to English
const pickText = (value: unknown, locale: Locale) => {
  const text = value as Partial<Record<Locale, string>> | null;
  return text?.[locale] || text?.en || '';
};

const toPublic = (row: PageRow, locale: Locale): PublicPage => ({
  id: row.id,
  slug: row.slug,
  title: pickText(row.title, locale),
  summary: pickText(row.summary, locale),
  inFooter: row.inFooter,
  inHeader: row.inHeader,
  updatedAt: row.updatedAt,
});

const getPublicBySlug = async (slug: string, locale: Locale): Promise<PublicPageDetail> => {
  const row = await prisma.page.findFirst({ where: { slug, isActive: true } });
  if (!row) throw new AppError(404, 'Page not found');
  const content = pickContent(row.content, locale);
  return { ...toPublic(row, locale), content: content.blocks, contentLocale: content.locale };
};

export const PageService = {
  ...createContentService<PageRow, PublicPage>(prisma.page, toPublic),
  getPublicBySlug,
};
