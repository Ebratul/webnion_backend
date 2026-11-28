import type { ContentBlock, Locale } from '../../interfaces/index.js';

export interface PublicPage {
  id: string;
  slug: string;
  // 'en' or 'bn' for a page in one language, 'both' for a page with the language button
  language: 'both' | 'en' | 'bn';
  title: string;
  summary: string;
  inFooter: boolean;
  inHeader: boolean;
  updatedAt: Date;
}

export interface PublicPageDetail extends PublicPage {
  content: ContentBlock[];
  contentLocale: Locale;
}
