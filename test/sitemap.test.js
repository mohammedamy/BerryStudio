import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../', import.meta.url);
const VALID_CHANGEFREQ = new Set(['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']);

test('sitemap.xml lists all 22 valid public URLs resolving to shipped files', () => {
  const xml = fs.readFileSync(new URL('../sitemap.xml', import.meta.url), 'utf8');
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset\b[^>]*xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);

  const urlBlocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  assert.equal(urlBlocks.length, 22, `Expected 22 <url> entries, got ${urlBlocks.length}`);

  const seenLocs = new Set();
  for (const block of urlBlocks) {
    const loc = block.match(/<loc>(https:\/\/berrystudio\.org[^<]*)<\/loc>/)?.[1];
    assert.ok(loc, `Invalid or non-canonical <loc> in block:\n${block}`);
    assert.ok(!seenLocs.has(loc), `Duplicate <loc>: ${loc}`);
    seenLocs.add(loc);

    const lastmod = block.match(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/)?.[1];
    assert.ok(lastmod, `Missing valid YYYY-MM-DD <lastmod> for ${loc}`);

    const changefreq = block.match(/<changefreq>([^<]+)<\/changefreq>/)?.[1];
    assert.ok(VALID_CHANGEFREQ.has(changefreq), `Invalid <changefreq> "${changefreq}" for ${loc}`);

    const priorityStr = block.match(/<priority>([^<]+)<\/priority>/)?.[1];
    const priority = Number(priorityStr);
    assert.ok(Number.isFinite(priority) && priority >= 0 && priority <= 1, `Invalid <priority> "${priorityStr}" for ${loc}`);

    const rel = new URL(loc).pathname.slice(1);
    const localRel = rel === '' ? 'index.html' : (rel.endsWith('/') ? `${rel}index.html` : rel);
    const filePath = path.join(ROOT.pathname, localRel);
    assert.ok(fs.existsSync(filePath) && fs.statSync(filePath).isFile(), `Missing shipped target file ${localRel} for ${loc}`);
  }
});

test('robots.txt, index.html, and deploy-pages.yml expose and deploy sitemap.xml cleanly', () => {
  const robots = fs.readFileSync(new URL('../robots.txt', import.meta.url), 'utf8');
  assert.match(robots, /^User-agent:\s*\*/m);
  assert.match(robots, /^Allow:\s*\//m);
  assert.match(robots, /^Sitemap:\s*https:\/\/berrystudio\.org\/sitemap\.xml$/m);

  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(indexHtml, /<link rel="canonical" href="https:\/\/berrystudio\.org\/">/);
  assert.match(indexHtml, /<link rel="sitemap" type="application\/xml" title="Sitemap" href="\/sitemap\.xml">/);

  const deployYml = fs.readFileSync(new URL('../.github/workflows/deploy-pages.yml', import.meta.url), 'utf8');
  assert.match(deployYml, /\bsitemap\.xml\b/);
  assert.match(deployYml, /\brobots\.txt\b/);
});
