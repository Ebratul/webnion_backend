import type { ContentBlock, Locale } from '../../interfaces/index.js';

export interface PublicPage {
  id: string;
  slug: string;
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
