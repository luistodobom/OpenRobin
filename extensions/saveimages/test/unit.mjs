// Unit tests of the pure helpers (no browser): duplicates, smart filter, filters, names, ZIP.
//   node test/unit.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dupKey, dedupe, kindOf, filterSort, namesFor, folderFor, baseName, urlExt, zipName, clean } from '../extension/lib/images.js';
import { makeZip, crc32 } from '../extension/lib/zip.js';
import { DEFAULTS } from '../extension/lib/settings.js';

const root = path.dirname(fileURLToPath(import.meta.url));
let n = 0;
const t = (name, f) => { f(); n++; };

t('dupKey groups thumbnails with their originals', () => {
  assert.equal(dupKey('https://a.com/wp/uploads/photo-of-cat-300x200.jpg'), dupKey('https://a.com/wp/uploads/photo-of-cat.jpg'));
  assert.equal(dupKey('https://upload.wikimedia.org/x/thumb/a/ab/Lighthouse.jpg/220px-Lighthouse.jpg'), dupKey('https://upload.wikimedia.org/x/a/ab/Lighthouse.jpg'));
  assert.equal(dupKey('https://cdn.x.com/img/banner@2x.png'), dupKey('https://cdn.x.com/img/banner.png'));
  assert.equal(dupKey('https://images.unsplash.com/photo-1?w=400&q=80'), dupKey('https://images.unsplash.com/photo-1?w=1600'));
  // Different images must not collide.
  assert.notEqual(dupKey('https://a.com/image.jpg?id=1'), dupKey('https://a.com/image.jpg?id=2'));
  assert.notEqual(dupKey('https://a.com/1.jpg'), dupKey('https://a.com/2.jpg'));
  assert.notEqual(dupKey('https://a.com/sunset-beach.jpg'), dupKey('https://a.com/sunset-beach-2.jpg'));
});

t('dedupe keeps the largest copy at the earliest position', () => {
  const items = [
    { url: 'https://a.com/sunset-beach-300x200.jpg', w: 300, h: 200, order: 0 },
    { url: 'https://a.com/other.png', w: 50, h: 50, order: 1 },
    { url: 'https://a.com/sunset-beach.jpg', w: 1500, h: 1000, order: 2 },
  ];
  const d = dedupe(items);
  assert.equal(d.length, 2);
  const beach = d.find(i => i.url.includes('sunset'));
  assert.equal(beach.w, 1500);
  assert.equal(beach.order, 0);
  assert.equal(beach.copies, 2);
});

t('smart filter', () => {
  assert.equal(kindOf({ w: 1200, h: 800, format: 'jpg' }), 'photo');
  assert.equal(kindOf({ w: 32, h: 32, format: 'png' }), 'icon');
  assert.equal(kindOf({ w: 64, h: 64, format: 'svg' }), 'icon');
  assert.equal(kindOf({ w: 400, h: 200, format: 'png', bytes: 2000 }), 'graphic');
  assert.equal(kindOf({ w: 1200, h: 800, format: 'png', bytes: 1.5e6 }), 'photo');
  assert.equal(kindOf({ w: 600, h: 400, format: 'gif' }), 'graphic');
  assert.equal(kindOf({ w: 0, h: 0, format: null }), 'photo');
  assert.equal(kindOf({ w: 16, h: 16, format: 'ico', source: 'other', alt: 'Page icon' }), 'icon');
});

t('filters and sort', () => {
  const items = [
    { url: 'https://a.com/a.jpg', w: 800, h: 600, format: 'jpg', source: 'img', order: 0 },
    { url: 'https://a.com/b.png', w: 100, h: 100, format: 'png', source: 'background', order: 1 },
    { url: 'https://a.com/pixel.gif', w: 1, h: 1, format: 'gif', source: 'img', order: 2 },
    { url: 'https://a.com/c.webp', w: 0, h: 0, format: 'webp', source: 'link', order: 3 },
    { url: 'https://a.com/d.jpg', w: 2000, h: 1000, format: 'jpg', source: 'img', order: 4, alt: 'Mountain view' },
    { url: 'https://a.com/broken.jpg', w: 0, h: 0, format: 'jpg', source: 'img', order: 5, broken: true },
  ];
  const s = { ...DEFAULTS };
  const urls = l => l.map(i => i.url.split('/').pop());
  assert.deepEqual(urls(filterSort(items, s)), ['a.jpg', 'b.png', 'c.webp', 'd.jpg']);
  assert.deepEqual(urls(filterSort(items, { ...s, hideTiny: false })), ['a.jpg', 'b.png', 'pixel.gif', 'c.webp', 'd.jpg']);
  assert.deepEqual(urls(filterSort(items, { ...s, minWidth: 300, minHeight: 300 })), ['a.jpg', 'd.jpg']);
  assert.deepEqual(urls(filterSort(items, { ...s, maxWidth: 1000 })), ['a.jpg', 'b.png', 'c.webp']);
  assert.deepEqual(urls(filterSort(items, { ...s, formats: ['jpg'] })), ['a.jpg', 'd.jpg']);
  assert.deepEqual(urls(filterSort(items, { ...s, formats: ['none'] })), []);
  assert.deepEqual(urls(filterSort(items, { ...s, sources: ['link'] })), ['c.webp']);
  assert.deepEqual(urls(filterSort(items, { ...s, kinds: ['icon'] })), []);
  assert.deepEqual(urls(filterSort(items, { ...s, sort: 'size' })), ['d.jpg', 'a.jpg', 'b.png', 'c.webp']);
  assert.deepEqual(urls(filterSort(items, { ...s, sort: 'type' })), ['a.jpg', 'd.jpg', 'b.png', 'c.webp']);
  assert.deepEqual(urls(filterSort(items, s, 'mountain')), ['d.jpg']);
  assert.deepEqual(urls(filterSort(items, s, '.jpg -a.jpg')), ['d.jpg']);
  assert.deepEqual(urls(filterSort(items, s, '/[bc]\\.(png|webp)$/')), ['b.png', 'c.webp']);
});

t('names', () => {
  const page = { url: 'https://www.example.com/gallery', title: 'My: Gallery / 2026' };
  const items = [
    { url: 'https://cdn.x.com/photos/Sunset%20Beach.jpeg?w=800', w: 800, h: 600 },
    { url: 'https://cdn.x.com/photos/Sunset%20Beach.jpg', w: 800, h: 600 },
    { url: 'https://cdn.x.com/render?id=3', format: 'webp' },
    { url: 'data:image/svg+xml;charset=utf-8,%3Csvg%3E' },
    { url: 'https://cdn.x.com/noext' },
  ];
  const s = { ...DEFAULTS };
  assert.deepEqual(namesFor(items, s, page).map(n => `${n.stem}.${n.ext}`), ['Sunset Beach.jpg', 'Sunset Beach (2).jpg', 'render.webp', 'vector.svg', 'noext.']);
  assert.deepEqual(namesFor(items, { ...s, naming: 'pattern', pattern: '{domain}-{n}-{width}' }, page).map(n => n.stem), ['example.com-01-800', 'example.com-02-800', 'example.com-03-', 'example.com-04-', 'example.com-05-']);
  assert.deepEqual(namesFor(items.slice(0, 2), s, page, 'png').map(n => `${n.stem}.${n.ext}`), ['Sunset Beach.png', 'Sunset Beach (2).png']);
  assert.equal(folderFor({ folder: 'images/{domain}' }, page), 'images/example.com');
  assert.equal(folderFor({ folder: '../../{title}' }, page), 'My Gallery 2026');
  assert.equal(folderFor({ folder: '' }, page), '');
  assert.equal(baseName('https://x.com/a/b/'), 'b');
  assert.equal(baseName('https://x.com/'), 'x.com');
  assert.equal(urlExt('https://x.com/a.JPEG'), 'jpg');
  assert.equal(urlExt('data:image/png;base64,AA'), 'png');
  assert.equal(zipName(page), 'My Gallery 2026 images.zip');
  assert.equal(clean('a<b>:c?.'), 'a b c');
});

t('zip is valid and readable', () => {
  assert.equal(crc32(new TextEncoder().encode('The quick brown fox jumps over the lazy dog')), 0x414fa339);
  const files = [{ name: 'a.txt', bytes: new TextEncoder().encode('hello') }, { name: 'ünïcode/ß.bin', bytes: new Uint8Array(70000).map((_, i) => i % 251) }];
  return makeZip(files).arrayBuffer().then(buf => {
    fs.mkdirSync(path.join(root, 'out'), { recursive: true });
    const f = path.join(root, 'out', 'unit.zip');
    fs.writeFileSync(f, Buffer.from(buf));
    const out = execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("|".join(f"{i.filename}:{i.file_size}" for i in z.infolist())); print(z.read("a.txt").decode())', f]).toString();
    assert.equal(out.trim(), 'a.txt:5|ünïcode/ß.bin:70000\nhello');
    console.log(`unit: ${n} groups passed`);
  });
});
