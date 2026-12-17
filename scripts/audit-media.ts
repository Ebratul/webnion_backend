import { config } from '../src/app/config/index.js';
import { prisma } from '../src/app/lib/prisma.js';
import { auditMedia } from '../src/app/module/upload/media-audit.js';

try {
  const report = await auditMedia();
  console.log(JSON.stringify({ storageDirectory: config.uploadDir, ...report }, null, 2));
  if (report.missing.length) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
