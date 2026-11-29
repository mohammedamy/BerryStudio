import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createWovenModestAbayaConfiguration,
  validateWovenModestAbayaConfiguration,
  configurationToWovenModestAbayaProgram,
  summarizeWovenModestAbayaConfiguration,
  diffWovenModestAbayaConfiguration,
  serializeWovenModestAbayaConfiguration,
} from '../js/abaya-configurator.js';
import {
  createWovenALineSkirtProgram,
  createWovenBasicBodiceProgram,
  createWovenBasicDressProgram,
  createWovenBasicShirtProgram,
  createWovenBasicTrousersProgram,
  createWovenModestAbayaProgram,
  executePatternProgram,
  validatePatternProgram,
} from '../js/pattern-program.js';
import { MANNEQUIN_CATALOG } from '../js/mannequin-catalog.js';
import { run } from '../js/validate.js';
import { offsetPoly } from '../js/geometry.js';
import { migrateProject } from '../js/project-revisions.js';
import { assessWovenAbayaConstruction } from '../js/construction-acceptance.js';
import { createConstructionPacket, estimateFabricAndNotions } from '../js/construction-packet.js';
import { renderTechnicalFlatFromPieces } from '../js/pattern-flat.js';
import { createConstructionEvidenceRecord } from '../js/construction-evidence-record.js';
import { computeQualityScorecard } from '../js/quality-scorecard.js';
import { recordMakerReview, recordSampleApproval, assessConstructionForProject } from '../js/maker-sample-review.js';
import { updateDesignBrief, prepareBriefDraft, getGroundedBriefGuidance } from '../js/design-brief.js';
import { buildBriefAwareConceptPrompt } from '../js/image-studio.js';
import { getRequiredMeasurementsForFamily } from '../js/measurement-profiles.js';
import { buildReleaseManifest, RELEASE_CACHE_VERSION } from '../js/release-manifest.js';

test('woven-modest-abaya drafts cleanly across all 44 mannequins with zero validator fails/warns and curved necklines', () => {
  for (const mq of MANNEQUIN_CATALOG) {
    for (const [length, sleeve] of [['short', 'wide'], ['regular', 'wide'], ['long', 'fitted']]) {
      const prog = createWovenModestAbayaProgram(length, sleeve);
      assert.equal(validatePatternProgram(prog), true);
      assert.ok(prog.operations.length <= 60, `ops ${prog.operations.length} <= 60`);
      const out = executePatternProgram(prog, mq.measurements);
      assert.deepEqual(out.pieces.map((p) => p.role), ['bodice-front', 'bodice-back', 'sleeve', 'cuff']);
      assert.equal(out.pieces[0].curves.length, 1);
      assert.equal(out.pieces[1].curves.length, 1);
      const report = run(out.pieces, { bodyChestCm: mq.measurements.chest, seamAllowanceCm: 1.5, offsetPoly });
      assert.equal(report.summary.fail, 0, `${mq.id} ${length} ${sleeve} fail`);
      assert.equal(report.summary.warn, 0, `${mq.id} ${length} ${sleeve} warn`);
      const acc = assessWovenAbayaConstruction(out.pieces);
      assert.equal(acc.decision, 'abaya-seams-checked');
      assert.equal(acc.checks.length, 2);
      for (const chk of acc.checks) assert.ok(chk.differenceMm < 0.01);
    }
  }
});

test('abaya-configurator validates, summarizes EN/AR, diffs changes, and round-trips migrateProject', () => {
  const base = createWovenModestAbayaConfiguration();
  const custom = createWovenModestAbayaConfiguration({ length: 'long', sleeve: 'fitted' });
  assert.deepEqual(diffWovenModestAbayaConfiguration(base, custom), [
    { field: 'length', before: 'regular', after: 'long' },
    { field: 'sleeve', before: 'wide', after: 'fitted' },
  ]);
  assert.match(summarizeWovenModestAbayaConfiguration(custom, 'en'), /fitted cuff sleeves/i);
  assert.match(summarizeWovenModestAbayaConfiguration(custom, 'ar'), /عباية منسوجة/);
  assert.throws(() => validateWovenModestAbayaConfiguration({ ...base, sleeve: 'kimono' }), /abayaConfigurationInvalid/);

  const prog = configurationToWovenModestAbayaProgram(custom);
  const out = executePatternProgram(prog, { chest: 96, hips: 104 });
  const migrated = migrateProject({
    pieces: out.pieces,
    patternConfiguration: serializeWovenModestAbayaConfiguration(custom),
    patternProgram: { version: 1, family: 'woven-modest-abaya', operations: prog.operations, measurements: { chest: 96, hips: 104 } },
  });
  assert.equal(migrated.patternConfiguration.family, 'woven-modest-abaya');
  assert.equal(migrated.patternConfiguration.sleeve, 'fitted');
});

test('technical flat renderer, fabric/notions estimator, construction packets & evidence cover all 6 families', () => {
  const meas = { waist: 74, hips: 100, chest: 92, inseam: 76 };
  const samples = [
    ['woven-a-line-skirt', createWovenALineSkirtProgram('regular')],
    ['woven-basic-bodice', createWovenBasicBodiceProgram({ darts: 'waist' })],
    ['woven-basic-dress', createWovenBasicDressProgram('regular')],
    ['woven-basic-trousers', createWovenBasicTrousersProgram('regular')],
    ['woven-basic-shirt', createWovenBasicShirtProgram('regular', 'long')],
    ['woven-modest-abaya', createWovenModestAbayaProgram('long', 'wide')],
  ];

  for (const [family, prog] of samples) {
    const out = executePatternProgram(prog, meas);
    const flatSvg = renderTechnicalFlatFromPieces(out.pieces, family);
    assert.ok(typeof flatSvg === 'string' && flatSvg.startsWith('<svg '), `${family} technical flat`);

    const est = estimateFabricAndNotions(out.pieces, { family });
    assert.ok(est.fabricEstimate.estimatedMeters >= 0.4, `${family} fabric estimate positive`);
    assert.ok(est.notionsEstimate.length >= 2, `${family} notions present`);

    const pkt = createConstructionPacket({ patternConfiguration: { family, seamAllowanceCm: 1.5 }, pieces: out.pieces });
    assert.equal(pkt.supported, true);
    assert.equal(pkt.family, family);
    assert.equal(pkt.readiness.stage, 'geometry-checked');
    assert.equal(pkt.fabricEstimate.fabricWidthCm, 150);
    assert.ok(pkt.notionsEstimate.length >= 2);
    assert.ok(typeof pkt.technicalFlatSvg === 'string' && pkt.technicalFlatSvg.startsWith('<svg '));
  }

  const abayaOut = executePatternProgram(createWovenModestAbayaProgram('regular', 'wide'), { chest: 96, hips: 104 });
  const abayaProj = {
    projectMeta: { id: 'abaya-1', revision: 1, status: 'draft' },
    pieces: abayaOut.pieces,
    patternConfiguration: createWovenModestAbayaConfiguration(),
  };
  assert.equal(assessConstructionForProject(abayaProj).family, 'woven-modest-abaya');
  const reviewed = recordMakerReview(abayaProj, { reviewerId: 'tailor-abaya', verdict: 'approved' });
  const sampled = recordSampleApproval({ ...abayaProj, makerSampleApprovals: reviewed }, { reviewerId: 'tailor-abaya', fabricUsed: 'Korean Nida', fitVerdict: 'approved' });
  const ev = createConstructionEvidenceRecord({ ...abayaProj, makerSampleApprovals: sampled });
  assert.equal(ev.readinessStage, 'sample-approved');
  const sc = computeQualityScorecard({ projects: [{ ...abayaProj, makerSampleApprovals: sampled }] });
  assert.equal(sc.byFamily['woven-modest-abaya'].sampleApproved, 1);
});

test('bilingual abaya briefs, required measurements, image prompts & v123 manifest agree with sw.js', () => {
  const enBrief = updateDesignBrief(null, 'regular-length woven abaya, chest 96 cm, hips 104 cm', 'en');
  assert.equal(prepareBriefDraft(enBrief, { chest: 90, hips: 98 }).decision, 'propose');
  assert.ok(getGroundedBriefGuidance(enBrief, 'en').sourceRef.includes('woven-modest-abaya'));
  assert.match(buildBriefAwareConceptPrompt({ brief: enBrief, category: 'women', lang: 'en' }), /abaya/i);

  const arBrief = updateDesignBrief(null, 'عباية منسوجة بطول عادي، صدر ٩٦ سم، أرداف ١٠٤ سم', 'ar');
  assert.equal(prepareBriefDraft(arBrief, { chest: 90, hips: 98 }).decision, 'propose');
  assert.ok(getGroundedBriefGuidance(arBrief, 'ar').tradeoff.includes('العباية'));
  assert.match(buildBriefAwareConceptPrompt({ brief: arBrief, category: 'women', lang: 'ar' }), /عباية/);

  assert.deepEqual(getRequiredMeasurementsForFamily('woven-modest-abaya', enBrief, 'en').items.map((i) => i.source), ['user', 'user']);

  const manifest = buildReleaseManifest({ generatedAt: '2026-11-29T00:00:00.000Z' });
  assert.ok(manifest.reviewedProgramFamilies.includes('woven-modest-abaya'));
  const swSrc = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(swSrc.includes(`const CACHE = "${RELEASE_CACHE_VERSION}"`));
  assert.ok(swSrc.includes('./js/abaya-configurator.js'));
});
