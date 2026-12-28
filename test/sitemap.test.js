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

function collectDocsHtmlFiles(dirRel) {
  const absDir = path.join(ROOT.pathname, dirRel);
  const out = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) out.push(...collectDocsHtmlFiles(rel));
    else if (entry.name.endsWith('.html')) out.push(rel);
  }
  return out.sort();
}

test('every HTML entry in sitemap.xml declares matching canonical and sitemap links without self-duplicate hreflang', () => {
  const xml = fs.readFileSync(new URL('../sitemap.xml', import.meta.url), 'utf8');
  assert.doesNotMatch(xml, /<xhtml:link\b/, 'sitemap.xml must not emit self-referential duplicate hreflang tags');

  const locs = [...xml.matchAll(/<loc>(https:\/\/berrystudio\.org[^<]*)<\/loc>/g)].map((m) => m[1]);
  for (const loc of locs) {
    if (loc.endsWith('.pdf')) continue;
    const rel = new URL(loc).pathname.slice(1);
    const localRel = rel === '' ? 'index.html' : (rel.endsWith('/') ? `${rel}index.html` : rel);
    const html = fs.readFileSync(path.join(ROOT.pathname, localRel), 'utf8');
    assert.ok(
      html.includes(`<link rel="canonical" href="${loc}"`),
      `${localRel} must declare <link rel="canonical" href="${loc}">`,
    );
    assert.match(html, /<link\s+rel="sitemap"[^>]*href="(?:\/|https:\/\/berrystudio\.org\/)sitemap\.xml"/, `${localRel} must link to sitemap.xml`);
  }
});

test('internal navigation avoids non-canonical index.html links and docs pages remain statically crawlable', () => {
  const docsFiles = collectDocsHtmlFiles('docs');
  assert.equal(docsFiles.length, 15);

  const htmlFiles = ['index.html', 'body.html', '3d-test.html', 'privacy.html', 'cloth-lab/index.html', ...docsFiles];
  for (const rel of htmlFiles) {
    const html = fs.readFileSync(path.join(ROOT.pathname, rel), 'utf8');
    assert.doesNotMatch(html, /\bhref=["'][^"']*index\.html(?:[#?][^"']*)?["']/, `${rel} contains non-canonical index.html href`);
  }

  const docsJs = fs.readFileSync(new URL('../docs/docs.js', import.meta.url), 'utf8');
  assert.doesNotMatch(docsJs, /\bhref:\s*["'][^"']*index\.html["']/, 'docs/docs.js NAV must use directory URLs');

  const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.doesNotMatch(manifest.start_url, /index\.html/);
  for (const shortcut of manifest.shortcuts || []) {
    assert.doesNotMatch(shortcut.url, /index\.html/);
    assert.doesNotMatch(shortcut.url, /\?/, `manifest shortcut ${shortcut.url} must not use unhandled query parameters`);
  }

  for (const rel of docsFiles) {
    const html = fs.readFileSync(path.join(ROOT.pathname, rel), 'utf8');
    assert.match(html, /<html\b[^>]*\bdata-doclang="en"/, `${rel} must default data-doclang="en" for static crawling`);
    const navMatch = html.match(/<div id="docsNav" class="docs-nav">([\s\S]*?)<\/div>\s*<\/nav>/);
    assert.ok(navMatch, `${rel} missing #docsNav container`);
    assert.match(navMatch[1], /<a\b[^>]*href="[^"]*faq\.html"/, `${rel} #docsNav missing static faq.html link`);
    assert.match(navMatch[1], /<a\b[^>]*href="[^"]*BerryStudio-Arabic-Guide\.pdf"/, `${rel} #docsNav missing static Arabic PDF link`);
  }

  const faqHtml = fs.readFileSync(new URL('../docs/faq.html', import.meta.url), 'utf8');
  const jsonLd = faqHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(jsonLd, 'docs/faq.html must include FAQPage JSON-LD');
  const parsed = JSON.parse(jsonLd);
  assert.equal(parsed['@type'], 'FAQPage');
  assert.ok(Array.isArray(parsed.mainEntity) && parsed.mainEntity.length >= 7);
});

test('sw.js, js/, top-level pages, and deploy-pages.yml prevent canonical leaks and orphan pages', () => {
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.doesNotMatch(sw, /\.\/index\.html/, 'sw.js must not precache or fall back to ./index.html');

  const jsDir = path.join(ROOT.pathname, 'js');
  for (const entry of fs.readdirSync(jsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(jsDir, entry.name), 'utf8');
    const codeLines = src.split('\n').filter((line) => !line.trimStart().startsWith('//'));
    for (const line of codeLines) {
      assert.doesNotMatch(
        line,
        /(?:location\.href\s*=|window\.open\(|\.href\s*=)[^\n;]*index\.html/,
        `js/${entry.name} navigates to non-canonical index.html: ${line.trim()}`,
      );
    }
  }

  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const target of ['docs/', 'body.html', 'privacy.html']) {
    assert.ok(
      indexHtml.includes(`href="${target}"`),
      `index.html must statically link to ${target}`,
    );
  }

  for (const rel of ['index.html', 'body.html', '3d-test.html', 'privacy.html']) {
    const html = fs.readFileSync(path.join(ROOT.pathname, rel), 'utf8');
    const h1Count = (html.match(/<h1\b/gi) || []).length;
    assert.equal(h1Count, 1, `${rel} must declare exactly one <h1>, found ${h1Count}`);
  }

  const deployYml = fs.readFileSync(new URL('../.github/workflows/deploy-pages.yml', import.meta.url), 'utf8');
  assert.match(deployYml, /rm\s+-rf\s+_site\/docs\/audits\s+_site\/docs\/\*\.md/);
});
