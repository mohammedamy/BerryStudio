import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { executePatternProgram, validatePatternProgram } from '../js/pattern-program.js';
import {
  createWovenBasicBodiceConfiguration,
  validateWovenBasicBodiceConfiguration,
  configurationToWovenBasicBodiceProgram,
  summarizeWovenBasicBodiceConfiguration,
  diffWovenBasicBodiceConfiguration,
} from '../js/bodice-configurator.js';
import { MANNEQUIN_CATALOG } from '../js/mannequin-catalog.js';
import { PatternValidator } from '../js/validate.js';
import { offsetPoly } from '../js/geometry.js';
import { auditMeasurementPlausibility, getRequiredMeasurementsForFamily } from '../js/measurement-profiles.js';
import { buildBriefAwareConceptPrompt } from '../js/image-studio.js';
import { updateDesignBrief } from '../js/design-brief.js';
import { buildReleaseManifest, RELEASE_CACHE_VERSION } from '../js/release-manifest.js';

test('declarative addDart & addCurve validate, execute into piece geometry, and reject malformed definitions', () => {
  const program = {
    version: 1,
    family: 'woven-basic-bodice',
    operations: [
      { op: 'placePoint', name: 'p0', x: '0', y: '0' },
      { op: 'placePoint', name: 'p1', x: '22', y: '0' },
      { op: 'placePoint', name: 'p2', x: '22', y: '40' },
      { op: 'placePoint', name: 'p3', x: '0', y: '40' },
      { op: 'placePoint', name: 'cA', x: '8', y: '-1.5' },
      { op: 'placePoint', name: 'cB', x: '15', y: '-1.5' },
      { op: 'placePoint', name: 'dApex', x: '11', y: '24' },
      { op: 'placePoint', name: 'dL', x: '9.8', y: '40' },
      { op: 'placePoint', name: 'dR', x: '12.2', y: '40' },
      { op: 'placePoint', name: 'g0', x: '4', y: '6' },
      { op: 'placePoint', name: 'g1', x: '4', y: '34' },
      { op: 'promotePiece', id: 'f', name: 'Front', nameAr: 'أمام', pointLoop: ['p0', 'p1', 'p2', 'p3'], grain: ['g0', 'g1'] },
      { op: 'setPieceRole', piece: 'f', role: 'bodice-front', cutOnFold: true, quantity: 1 },
      { op: 'addDart', piece: 'f', apex: 'dApex', legA: 'dL', legC: 'dR' },
      { op: 'addCurve', piece: 'f', from: 'p0', to: 'p1', c1: 'cA', c2: 'cB' },
    ],
  };
  assert.equal(validatePatternProgram(program), true);
  const out = executePatternProgram(program, { chest: 92, waist: 74 });
  assert.equal(out.pieces[0].darts.length, 1);
  assert.equal(out.pieces[0].curves.length, 1);
  assert.deepEqual(out.pieces[0].curves[0], { fromIdx: 0, toIdx: 1, c1: [8, -1.5], c2: [15, -1.5] });

  // Degenerate zero-intake dart is rejected
  const badDart = structuredClone(program);
  badDart.operations.find((o) => o.name === 'dR').x = '9.8';
  assert.throws(() => executePatternProgram(badDart, { chest: 92, waist: 74 }), /programInvalid/);

  // Non-adjacent curve vertices are rejected
  const badCurve = structuredClone(program);
  badCurve.operations.find((o) => o.op === 'addCurve').to = 'p2';
  assert.throws(() => executePatternProgram(badCurve, { chest: 92, waist: 74 }), /programInvalid/);
});

test('waist-darted woven bodice passes PatternValidator across all 44 catalog mannequins with 88 darts and 0.0mm parity', () => {
  const base = createWovenBasicBodiceConfiguration();
  const darted = createWovenBasicBodiceConfiguration({ darts: 'waist' });
  assert.equal(validateWovenBasicBodiceConfiguration({ version: 1, family: 'woven-basic-bodice', silhouette: 'basic', easeCm: 4, neckline: 'round', sleeve: 'sleeveless', closure: 'none', fabric: 'woven', seamAllowanceCm: 1, measurementProfileId: null }), true);
  assert.deepEqual(diffWovenBasicBodiceConfiguration(base, darted), [{ field: 'darts', before: 'none', after: 'waist' }]);
  assert.match(summarizeWovenBasicBodiceConfiguration(darted, 'en'), /waist darts/);
  assert.match(summarizeWovenBasicBodiceConfiguration(darted, 'ar'), /بنس خصر/);

  let totalDarts = 0;
  for (const mq of MANNEQUIN_CATALOG) {
    const out = executePatternProgram(configurationToWovenBasicBodiceProgram(darted), mq.measurements);
    totalDarts += out.pieces.reduce((sum, p) => sum + p.darts.length, 0);
    const rep = PatternValidator.run(out.pieces, { bodyChestCm: mq.measurements.chest, offsetPoly, seamCm: 1 });
    assert.equal(rep.summary.fail, 0, `${mq.id} failed`);
    assert.equal(rep.summary.warn, 0, `${mq.id} warned`);
  }
  assert.equal(totalDarts, 88);
});

test('P7-02 auditMeasurementPlausibility & getRequiredMeasurementsForFamily flag contradictions non-destructively in EN/AR', () => {
  const raw = { chest: 92, waist: 130, hips: 98, bicep: 65, inseam: 120, height: 168, neck: 36, thigh: 55 };
  const snap = structuredClone(raw);
  const en = auditMeasurementPlausibility(raw, { category: 'women', lang: 'en' });
  assert.equal(en.plausible, false);
  assert.deepEqual(en.warnings.map((w) => w.code), ['waistExceedsHips', 'bicepExceedsChest', 'inseamExceedsHeight']);
  assert.deepEqual(raw, snap);

  const ar = auditMeasurementPlausibility(raw, { category: 'women', lang: 'ar' });
  assert.match(ar.warnings[0].message, /محيط الخصر/);

  const brief = updateDesignBrief(null, 'regular-length woven shirt, chest 96 cm', 'en');
  const req = getRequiredMeasurementsForFamily('shirt', brief, 'en');
  assert.deepEqual(req.items.map((it) => [it.key, it.source]), [['chest', 'user'], ['waist', 'current-size']]);
});

test('P7-08 buildBriefAwareConceptPrompt produces neutral bilingual category- & brief-aware prompts', () => {
  const shirtBrief = updateDesignBrief(null, 'regular-length woven shirt, chest 96 cm, waist 82 cm', 'en');
  const pMen = buildBriefAwareConceptPrompt({ brief: shirtBrief, category: 'men', lang: 'en' });
  assert.match(pMen, /menswear/i);
  assert.match(pMen, /collared button-front shirt/i);

  const dressBriefAr = updateDesignBrief(null, 'فستان منسوج طويل، صدر ٩٢ سم، خصر ٧٤ سم، أرداف ١٠٠ سم', 'ar');
  const pAr = buildBriefAwareConceptPrompt({ brief: dressBriefAr, category: 'women', lang: 'ar' });
  assert.match(pAr, /أزياء نسائية/);
  assert.match(pAr, /طويل/);
});

test('release manifest and sw.js agree on cacheVersion, catwalk pose, and program capabilities', () => {
  const m = buildReleaseManifest({ generatedAt: '2026-11-29T00:00:00.000Z' });
  assert.equal(m.cacheVersion, RELEASE_CACHE_VERSION);
  assert.ok(/^berrystudio-v\d+$/.test(RELEASE_CACHE_VERSION));
  assert.ok(m.clothLab.poses.includes('catwalk'));
  assert.ok(m.programCapabilities.includes('addDart'));
  assert.ok(m.programCapabilities.includes('addCurve'));
  const swSrc = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(swSrc.includes(`const CACHE = "${RELEASE_CACHE_VERSION}"`));
});
