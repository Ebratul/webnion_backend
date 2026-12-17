import { randomUUID } from 'node:crypto';
import { accessSync, constants, copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export type UploadDirectories = { primary: string; legacy: string[] };

// Whether a folder is the application folder or inside it
export const insideFolder = (folder: string, parent: string) => {
  const relative = path.relative(path.resolve(parent), path.resolve(folder));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

// Managed Node hosts (Hostinger's hPanel among them) replace the application directory on every build. Default production
// uploads to the hosting user's persistent home, not the checked-out application. An absolute UPLOAD_DIR that still points
// inside the application folder would be wiped the same way, so it is treated like a relative one.
export const uploadDirectories = (configured: string, production: boolean, serverless: boolean, cwd = process.cwd(), home = homedir()): UploadDirectories => {
  const old = path.resolve(cwd, configured);
  const primary = production && !serverless && (!path.isAbsolute(configured) || insideFolder(old, cwd))
    ? path.resolve(home, '.webnion', 'uploads')
    : old;
  return { primary, legacy: production && !serverless
    ? [...new Set([old, path.resolve(cwd, 'uploads')])].filter((dir) => dir !== primary)
    : [] };
};

const EXTENSION = /\.(?:jpe?g|png|webp|gif|mp4|webm)$/i;
const HOSTS = new Set(['webnion.com', 'www.webnion.com', 'api.webnion.com']);

// Only exact, local media URLs. External storage, query strings and arbitrary URLs are not
// resolved against the disk. Restrict each component so traversal and hidden files are impossible.
export const localMediaPath = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  let pathname = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (!HOSTS.has(url.hostname) || url.username || url.password || url.port) return null;
      // Use the original path, before URL's normalisation can hide traversal.
      pathname = value.replace(/^https?:\/\/[^/]+/i, '');
    } catch { return null; }
  }
  const match = pathname.match(/^\/(?:public\/)?uploads\/([^?#]+)(?:[?#].*)?$/);
  if (!match) return null;
  const relative = match[1]!;
  if (!relative.split('/').every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)) || !EXTENSION.test(relative)) return null;
  return '/uploads/' + relative;
};

export const mediaFile = (directory: string, webPath: string): string | null => {
  const canonical = localMediaPath(webPath);
  if (!canonical) return null;
  return path.join(directory, canonical.slice('/uploads/'.length));
};

export const findMediaFile = (directories: UploadDirectories, webPath: string): string | null => {
  for (const dir of [directories.primary, ...directories.legacy]) {
    const file = mediaFile(dir, webPath);
    if (!file) return null;
    try { const info = statSync(file); accessSync(file, constants.R_OK); if (info.isFile() && info.size > 0) return file; } catch { /* missing or unreadable */ }
  }
  return null;
};

// Publish a complete copy atomically, without overwriting an existing filename.
export const copyMediaFile = (source: string, target: string): boolean => {
  if (existsSync(target)) return false;
  if (!statSync(source).isFile() || statSync(source).size === 0) return false;
  mkdirSync(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), '.restore-' + randomUUID());
  try {
    copyFileSync(source, temporary, constants.COPYFILE_EXCL);
    try { linkSync(temporary, target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
    return true;
  } finally { rmSync(temporary, { force: true }); }
};

// Copy old release-local files once, without removing or overwriting anything. An earlier upload is
// still served from the old directory if a copy fails; the administrator can audit the result.
export const preserveLegacyUploads = (directories: UploadDirectories, warn = console.warn): void => {
  mkdirSync(directories.primary, { recursive: true });
  const visit = (dir: string, prefix = '') => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); }
    catch (error) { warn('Could not read legacy media directory:', dir, error); return; }
    for (const entry of entries) {
      if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(entry.name)) continue;
      const relative = prefix + entry.name;
      const source = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(source, relative + '/');
      else if (entry.isFile() && EXTENSION.test(relative)) {
        const target = path.join(directories.primary, relative);
        try {
          copyMediaFile(source, target);
        } catch (error) { warn('Could not preserve legacy upload:', relative, error); }
      }
    }
  };
  for (const dir of directories.legacy) if (existsSync(dir)) visit(dir);
};

// Where new uploads are saved, and whether that folder outlives a deploy. Shown in Media Health and logged at startup,
// so a host that wipes the application folder is noticed before files are lost.
export const storageReport = (directories: UploadDirectories, cwd = process.cwd()) => {
  let writable = true;
  try { accessSync(directories.primary, constants.W_OK); } catch { writable = false; }
  return { directory: directories.primary, insideApp: insideFolder(directories.primary, cwd), writable };
};
