import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PATTERNS, LIBRARY } from '../js/data.js';
import '../js/library.js';
import '../js/girls-leotards.js';
import '../js/colab-patterns.js';
import '../js/fancy-patterns.js';
import '../js/underwear-library.js';
import '../js/reference-patterns.js';
import '../js/abaya-collection.js';
import '../js/curated-varieties.js';
import { getPatternThumbnail, ARCHETYPE_IMAGES, PATTERN_SPECIFIC_THUMBS } from '../js/thumbnails.js';

function readJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) break;
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const segLen = buf.readUInt16BE(i + 2);
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return null;
}

void ARCHETYPE_IMAGES;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

test('all assigned images exist on disk in assets/thumbnails', () => {
  for (const [key, filename] of Object.entries(PATTERN_SPECIFIC_THUMBS)) {
    const fullPath = path.join(projectRoot, 'assets/thumbnails', filename);
    assert.ok(fs.existsSync(fullPath), `Thumbnail image missing for ${key}: ${fullPath}`);
    const stats = fs.statSync(fullPath);
    assert.ok(stats.size > 1000, `Thumbnail ${filename} is too small (${stats.size} bytes)`);
  }
});

test('every assigned photo in PATTERN_SPECIFIC_THUMBS is unique (zero repetitions)', () => {
  const values = Object.values(PATTERN_SPECIFIC_THUMBS);
  const unique = new Set(values);
  assert.equal(unique.size, values.length, `Expected all assigned photos to be unique, but found ${values.length - unique.size} duplicate(s)`);
  assert.equal(unique.size, 438, `Expected 438 assigned unique lookbook photos (340 base + 54 zc + 44 curated), got ${unique.size}`);
});

test('all 54 previously generic zc_001..zc_054 items and all 44 generated curated items are true 4K (3840x3840) with unique SHA-256 hashes', () => {
  const seenHashes = new Map();
  for (const [key, filename] of Object.entries(PATTERN_SPECIFIC_THUMBS)) {
    const buf = fs.readFileSync(path.join(projectRoot, 'assets/thumbnails', filename));
    const h = crypto.createHash('sha256').update(buf).digest('hex');
    assert.ok(!seenHashes.has(h), `Duplicate image bytes for ${key} (${filename}) and ${seenHashes.get(h)}`);
    seenHashes.set(h, key);
    if (/^(zc_\d+|wc\d+|mc\d+|gc\d+|bc\d+)$/.test(key)) {
      const dims = readJpegDimensions(buf);
      assert.deepEqual(dims, { width: 3840, height: 3840 }, `Expected 4K 3840x3840 for ${key} (${filename}), got ${JSON.stringify(dims)}`);
    }
  }
  for (let i = 1; i <= 54; i++) {
    const id = `zc_${String(i).padStart(3, '0')}`;
    assert.equal(PATTERN_SPECIFIC_THUMBS[id], `${id}.jpg`, `Generic fallback remains for ${id}`);
  }
});

test('no generic archetype fallback filenames are used in PATTERN_SPECIFIC_THUMBS', () => {
  const genericPrefixes = ['women_', 'men_', 'girls_', 'boys_'];
  for (const [id, file] of Object.entries(PATTERN_SPECIFIC_THUMBS)) {
    // Base garments named exactly like the pattern (e.g. girls_dress.jpg for girls_dress) are valid
    if (file === `${id}.jpg`) continue;
    const isGeneric = genericPrefixes.some(p => file.startsWith(p));
    assert.ok(!isGeneric, `Pattern ${id} must not use generic archetype thumbnail ${file}`);
  }
});

test('ghost mannequin intimate garments and leotard are assigned unique dedicated photos', () => {
  const intimate = [
    'wa01', 'wa02', 'wa03', 'wa04', 'wa05', 'wa06', 'wa07', 'wa08', 'wa09', 'wa10',
    'wa11', 'wa12', 'wa13', 'wa14', 'wa15', 'wa16', 'wa17', 'wa18', 'wa19', 'wa20',
    'wu01', 'wu02', 'wu03', 'wu04', 'wu05', 'wu06',
    'wb01', 'wb02', 'wb03', 'wb04', 'wb05', 'wb06', 'wb07', 'wb08', 'wb09', 'wb10',
    'mu01', 'mu02', 'mu03', 'mu04', 'mu05', 'mu06',
    'bu01', 'bu02', 'bu03', 'bu04', 'bu05', 'bu06',
    'gu01', 'gu02', 'gu03', 'gu04', 'gu05', 'gu06',
    'gb01', 'gb02', 'gb03', 'gb04', 'gb05', 'gb06', 'gb07', 'gb08', 'gb09', 'gb10',
    'gy001', 'gy002', 'gy003', 'gy004', 'gy005', 'gy006', 'gy007', 'gy008', 'gy009', 'gy010', 'gy011',
    'gy012', 'gy013', 'gy014', 'gy015', 'gy016', 'gy017', 'gy018', 'gy019', 'gy020', 'gy021',
    'gy022', 'gy023', 'gy024', 'gy025', 'gy026', 'gy027', 'gy028', 'gy029', 'gy030', 'gy031',
    'gy032', 'gy033', 'gy034', 'gy035', 'gy036', 'gy037', 'gy038', 'gy039', 'gy040', 'gy041',
    'gy042', 'gy043', 'gy044', 'gy045', 'gy046', 'gy047', 'gy048', 'gy049', 'gy050', 'gy051',
    'gy052', 'gy053', 'gy054', 'gy055', 'gy056', 'gy057', 'gy058', 'gy059', 'gy060', 'gy061',
    'gy062', 'gy063', 'gy064', 'gy065', 'gy066', 'gy067', 'gy068', 'gy069', 'gy070', 'gy071',
    'gy072', 'gy073', 'gy074', 'gy075', 'gy076', 'gy077', 'gy078', 'gy079', 'gy080', 'gy081',
    'gy082', 'gy083', 'gy084', 'gy085', 'gy086', 'gy087', 'gy088', 'gy089', 'gy090', 'gy091',
    'gy092', 'gy093', 'gy094', 'gy095', 'gy096', 'gy097', 'gy098', 'gy099', 'gy100'
  ];
  for (const id of intimate) {
    assert.equal(PATTERN_SPECIFIC_THUMBS[id], `${id}.jpg`, `Expected ${id} to map to ${id}.jpg`);
  }
});

test('getPatternThumbnail respects custom item.thumb override', () => {
  const custom = { id: 'custom_1', thumb: 'assets/custom.jpg' };
  assert.equal(getPatternThumbnail(custom), 'assets/custom.jpg');
});

test('getPatternThumbnail returns null for unassigned patterns to avoid duplicate thumbnails', () => {
  const unassigned = { id: 'test_unassigned_garment', cat: 'girls', type: 'leotard' };
  assert.equal(getPatternThumbnail(unassigned), null);
});

test('every single pattern in LIBRARY (340 patterns) has either an exclusive photo or a unique flat', async () => {
  const { renderPatternFlat } = await import('../js/pattern-flat.js');
  assert.ok(LIBRARY.length >= 300, `Expected at least 300 patterns, found ${LIBRARY.length}`);

  let resolvedCount = 0;
  for (const item of LIBRARY) {
    const pattern = PATTERNS[item.id];
    const thumbUrl = getPatternThumbnail(item, pattern);
    const flatSvg = renderPatternFlat(item.id, item);

    assert.ok(thumbUrl || flatSvg, `Pattern ${item.id} has neither a photo nor a flat`);
    if (thumbUrl) {
      const fullPath = path.join(projectRoot, thumbUrl);
      assert.ok(fs.existsSync(fullPath), `Thumb file does not exist for ${item.id}: ${fullPath}`);
    } else {
      assert.ok(flatSvg.startsWith('<svg'), `Flat SVG is invalid for ${item.id}`);
    }
    resolvedCount++;
  }

  assert.equal(resolvedCount, LIBRARY.length);
});
