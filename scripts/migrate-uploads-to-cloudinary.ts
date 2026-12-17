// Move referenced media to the configured Cloudinary account. Dry-run first.
// Local originals are retained. Missing files and concurrently edited records are reported.
import { config } from '../src/app/config/index.js';
import { uploadToCloudinary } from '../src/app/lib/cloudinary.js';
import { findMediaFile } from '../src/app/lib/mediaFiles.js';
import { prisma } from '../src/app/lib/prisma.js';
import { IntegrationService } from '../src/app/module/integration/integration.service.js';
import { mapMedia, mediaReferences, readMediaFields } from '../src/app/module/upload/media-audit.js';

const dryRun = process.argv.includes('--dry-run');
try {
  const storage = await IntegrationService.mediaStorage();
  if (!storage && !dryRun) throw new Error('Set up Cloudinary in Email & Storage or .env first');
  const fields = await readMediaFields();
  const records = await mediaReferences(fields);
  const replacements = new Map<string, string>();
  let failures = 0;

  for (const { path } of records) {
    const file = findMediaFile(config.mediaDirectories, path);
    if (!file) {
      console.error('Missing original:', path);
      failures++;
      continue;
    }
    if (dryRun) { console.log('Would migrate:', path); continue; }
    try {
      replacements.set(path, await uploadToCloudinary(file, /\.(mp4|webm)$/i.test(path) ? 'video' : 'image', storage!));
    } catch (error) {
      console.error('Upload failed:', path, error instanceof Error ? error.message : 'Unknown error');
      failures++;
    }
  }

  // Update each field at most once. Do not replace text inside a URL or a different filename.
  // The original-value predicate prevents clobbering a record edited during a long migration.
  for (const row of fields) {
    let changed = false;
    const value = mapMedia(row.value, (path, original) => {
      const replacement = replacements.get(path);
      if (replacement) changed = true;
      return replacement ?? original;
    });
    if (!changed) continue;
    const quote = (name: string) => '\`' + name + '\`';
    try {
      const updated = await prisma.$executeRawUnsafe(
        `UPDATE ${quote(row.table)} SET ${quote(row.field)} = ? WHERE ${quote(row.idColumn)} = ? AND BINARY CAST(${quote(row.field)} AS CHAR) = BINARY ?`,
        row.json ? JSON.stringify(value) : value, row.id, row.original,
      );
      if (!updated) { console.error('Record changed during migration:', row.table, row.id, row.field); failures++; }
    } catch (error) {
      console.error('Could not update:', row.table, row.id, row.field, error instanceof Error ? error.message : 'Unknown error');
      failures++;
    }
  }
  console.log(`${records.length} local files referenced; ${replacements.size} uploaded; ${failures} issue(s). Original files were kept.`);
  if (failures) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
