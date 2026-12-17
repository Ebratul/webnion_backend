import { config } from '../../config/index.js';
import { findMediaFile, localMediaPath, storageReport } from '../../lib/mediaFiles.js';
import { prisma } from '../../lib/prisma.js';

// All columns that may hold public media. Keep private integration and AI settings out of the scan.
// JSON fields are walked recursively so English, Bangla, rich content and AI picture plans are covered.
export const MEDIA_COLUMNS = [
  ['services', 'image', 'content', 'faqs'],
  ['projects', 'image', 'content'],
  ['products', 'image'],
  ['case_studies', 'image', 'content'],
  ['testimonials', 'image', 'avatar', 'videoUrl'],
  ['delivery_stories', 'image'],
  ['outcome_cards', 'image'],
  ['team_members', 'photo'],
  ['client_logos', 'logo'],
  ['technologies', 'logo'],
  ['hero_backgrounds', 'image'],
  ['blog_posts', 'cover', 'content', 'aiMeta'],
  ['pages', 'content'],
  ['site_settings', 'value'],
] as const;

export type MediaReference = { resource: string; id: string; field: string };
export type MediaRecord = { path: string; references: MediaReference[] };

const JSON_FIELDS = new Set(['content', 'faqs', 'aiMeta', 'value']);
export type MediaField = { table: string; idColumn: string; id: string; field: string; original: string; value: unknown; json: boolean };

// The SQL identifiers and filter are constants, not request input. No private settings are read.
export const readMediaFields = async (): Promise<MediaField[]> => {
  const result: MediaField[] = [];
  const quote = (name: string) => '\`' + name + '\`';
  for (const [table, ...fields] of MEDIA_COLUMNS) {
    const idColumn = table === 'site_settings' ? 'key' : 'id';
    const filter = table === 'site_settings' ? " WHERE \`key\` IN ('images', 'brand', 'pricingPage')" : '';
    const cols = [quote(idColumn), ...fields.map((name) => `CAST(${quote(name)} AS CHAR) AS ${quote(name)}`)].join(', ');
    const rows = await prisma.$queryRawUnsafe<Record<string, string | null>[]>(`SELECT ${cols} FROM ${quote(table)}${filter}`);
    for (const row of rows) for (const field of fields) {
      const original = row[field];
      if (original == null) continue;
      const json = JSON_FIELDS.has(field);
      result.push({ table, idColumn, id: String(row[idColumn]), field, original, value: json ? JSON.parse(original) : original, json });
    }
  }
  return result;
};

// Walk JSON without rewriting unrelated text, and preserve structure in both languages.
export const mapMedia = (value: unknown, visit: (path: string, original: string) => string): unknown => {
  if (typeof value === 'string') {
    const media = localMediaPath(value);
    return media ? visit(media, value) : value;
  }
  if (Array.isArray(value)) return value.map((item) => mapMedia(item, visit));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapMedia(item, visit)]));
  return value;
};

export const mediaReferences = async (fields?: MediaField[]): Promise<MediaRecord[]> => {
  const result = new Map<string, MediaReference[]>();
  for (const row of fields ?? await readMediaFields()) {
    const paths = new Set<string>();
    mapMedia(row.value, (src, original) => { paths.add(src); return original; });
    for (const src of paths) {
      const refs = result.get(src) ?? [];
      refs.push({ resource: row.table, id: row.id, field: row.field });
      result.set(src, refs);
    }
  }
  return Array.from(result, ([path, references]) => ({ path, references })).sort((a, b) => a.path.localeCompare(b.path));
};

export const auditMedia = async () => {
  const records = await mediaReferences();
  const missing = records.filter(({ path }) => Boolean(process.env.VERCEL) || !findMediaFile(config.mediaDirectories, path));
  // `production` lets Media Health tell a developer's machine (uploads/ inside the app is normal) from a server started
  // without NODE_ENV=production, which keeps uploads inside the application folder and loses them on the next deploy
  const report = process.env.VERCEL ? null : storageReport(config.mediaDirectories);
  const storage = report && { ...report, production: config.isProduction };
  return { checked: records.length, missing, canRestore: !process.env.VERCEL, storage };
};
