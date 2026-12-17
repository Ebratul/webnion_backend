// Restore exact existing upload paths from a backup uploads directory; never overwrite.
// npm run media:restore -- /absolute/path/to/backup/uploads [--apply]
import path from 'node:path';
import { config } from '../src/app/config/index.js';
import { copyMediaFile, findMediaFile, mediaFile } from '../src/app/lib/mediaFiles.js';
import { prisma } from '../src/app/lib/prisma.js';
import { auditMedia } from '../src/app/module/upload/media-audit.js';

try {
  const backup = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  const apply = process.argv.includes('--apply');
  if (!backup || !path.isAbsolute(backup)) throw new Error('Give the absolute path to the backup uploads directory');
  if (process.env.VERCEL) throw new Error('Restore on a persistent Node server, not Vercel');
  const report = await auditMedia();
  let recovered = 0;
  let unavailable = 0;
  for (const record of report.missing) {
    const source = findMediaFile({ primary: backup, legacy: [] }, record.path);
    const target = mediaFile(config.uploadDir, record.path)!;
    if (!source) { console.error('Not in backup:', record.path); unavailable++; continue; }
    if (!apply) { console.log('Would restore:', record.path); recovered++; continue; }
    try {
      if (copyMediaFile(source, target)) { console.log('Restored:', record.path); recovered++; }
      else { console.error('Destination exists or source is empty:', record.path); unavailable++; }
    } catch (error) {
      console.error('Restore failed:', record.path, error instanceof Error ? error.message : 'Unknown error');
      unavailable++;
    }
  }
  console.log(`${apply ? 'Restored' : 'Recoverable'}: ${recovered}; unresolved: ${unavailable}. ${apply ? 'Run media:audit to verify.' : 'Dry run: no files changed. Add --apply to restore.'}`);
  if (unavailable) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
