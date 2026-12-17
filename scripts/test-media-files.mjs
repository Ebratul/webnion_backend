import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uploadDirectories, localMediaPath, findMediaFile, copyMediaFile, preserveLegacyUploads } from '../src/app/lib/mediaFiles.ts';

test('production media uses a home directory shared by consecutive releases; explicit volumes and tests keep their paths', () => {
  const first = uploadDirectories('uploads', true, false, '/deploy/one', '/home/site');
  const second = uploadDirectories('uploads', true, false, '/deploy/two', '/home/site');
  assert.equal(first.primary, second.primary);
  assert.deepEqual(first, { primary: '/home/site/.webnion/uploads', legacy: ['/deploy/one/uploads'] });
  assert.equal(uploadDirectories('/volume/website', true, false, '/deploy/one', '/home/site').primary, '/volume/website');
  // An absolute folder inside the release is wiped with it, so it moves to the home folder and is kept as legacy
  assert.deepEqual(uploadDirectories('/deploy/one/public/uploads', true, false, '/deploy/one', '/home/site'), { primary: '/home/site/.webnion/uploads', legacy: ['/deploy/one/public/uploads', '/deploy/one/uploads'] });
  // The VPS layout keeps its folder beside the code
  assert.equal(uploadDirectories('/var/www/webnion/uploads', true, false, '/var/www/webnion/backend', '/home/webnion').primary, '/var/www/webnion/uploads');
  assert.equal(uploadDirectories('uploads', false, false, '/dev', '/home/site').primary, '/dev/uploads');
  assert.equal(uploadDirectories('uploads', true, true, '/var/task', '/home/site').primary, '/var/task/uploads');
});

test('only supported local paths are resolved, including nested videos and legacy URLs', () => {
  assert.equal(localMediaPath('/uploads/reviews/client.mp4'), '/uploads/reviews/client.mp4');
  assert.equal(localMediaPath('https://webnion.com/public/uploads/photo.PNG?version=1'), '/uploads/photo.PNG');
  assert.equal(localMediaPath('https://api.webnion.com/uploads/photo.webp'), '/uploads/photo.webp');
  for (const unsafe of ['/uploads/../.env', '/uploads/%2e%2e/secret.png', '/uploads/.incoming-a.png', '/uploads/a.svg', '//other.example/uploads/a.png', 'https://evil.example/uploads/a.png', 'https://webnion.com/uploads/../a.png', '/uploads/a\\b.png']) {
    assert.equal(localMediaPath(unsafe), null, unsafe);
  }
});

test('legacy files survive a replaced release, duplicates are never overwritten, nested files are retained', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'webnion-media-'));
  try {
    const old = path.join(root, 'release-one', 'uploads');
    const primary = path.join(root, 'persistent');
    mkdirSync(path.join(old, 'reviews'), { recursive: true });
    mkdirSync(primary);
    writeFileSync(path.join(old, 'a.png'), 'old');
    writeFileSync(path.join(old, 'new.png'), 'original');
    writeFileSync(path.join(old, 'reviews', 'review.mp4'), 'video');
    writeFileSync(path.join(old, 'empty.webp'), '');
    writeFileSync(path.join(old, 'ignored.txt'), 'private');
    writeFileSync(path.join(primary, 'a.png'), 'newer');
    symlinkSync(path.join(old, 'ignored.txt'), path.join(old, 'symlink.png'));
    const directories = { primary, legacy: [old] };
    assert.equal(findMediaFile(directories, '/uploads/new.png'), path.join(old, 'new.png'));
    preserveLegacyUploads(directories);
    assert.equal(readFileSync(path.join(primary, 'a.png'), 'utf8'), 'newer');
    assert.equal(readFileSync(path.join(primary, 'new.png'), 'utf8'), 'original');
    assert.equal(readFileSync(path.join(primary, 'reviews', 'review.mp4'), 'utf8'), 'video');
    for (const name of ['empty.webp', 'ignored.txt', 'symlink.png']) assert.equal(existsSync(path.join(primary, name)), false);
    rmSync(old, { recursive: true });
    assert.equal(findMediaFile({ primary, legacy: [] }, '/uploads/new.png'), path.join(primary, 'new.png'));
    assert.equal(copyMediaFile(path.join(primary, 'new.png'), path.join(primary, 'a.png')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
