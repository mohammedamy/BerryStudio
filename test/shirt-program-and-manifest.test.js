import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MANNEQUIN_CATALOG } from '../js/mannequin-catalog.js';
import { PatternValidator } from '../js/validate.js';
import { offsetPoly } from '../js/geometry.js';
import {
  createWovenBasicShirtConfiguration,
  validateWovenBasicShirtConfiguration,
  configurationToWovenBasicShirtProgram,
  summarizeWovenBasicShirtConfiguration,
  diffWovenBasicShirtConfiguration,
  serializeWovenBasicShirtConfiguration,
} from '../js/shirt-configurator.js';
import { executePatternProgram } from '../js/pattern-program.js';
import { assessWovenShirtConstruction } from '../js/construction-acceptance.js';
import { createConstructionPacket } from '../js/construction-packet.js';
import { createConstructionEvidenceRecord } from '../js/construction-evidence-record.js';
import { recordMakerReview, recordSampleApproval, assessConstructionForProject } from '../js/maker-sample-review.js';
import { migrateProject } from '../js/project-revisions.js';
import { updateDesignBrief, prepareBriefDraft, getGroundedBriefGuidance } from '../js/design-brief.js';
import { computeQualityScorecard } from '../js/quality-scorecard.js';
import { buildReleaseManifest, RELEASE_CACHE_VERSION } from '../js/release-manifest.js';

test('woven-basic-shirt passes deterministic geometry checks across all 44 catalog mannequins and 6 variants (264 instances)', () => {
  let checked = 0;
  for (const mq of MANNEQUIN_CATALOG) {
    for (const length of ['short', 'regular', 'long']) {
      for (const sleeve of ['short', 'long']) {
        const cfg = createWovenBasicShirtConfiguration({ length, sleeve });
        assert.equal(validateWovenBasicShirtConfiguration(cfg), true);
        const prog = configurationToWovenBasicShirtProgram(cfg);
        assert.ok(prog.operations.length <= 60);
        const out = executePatternProgram(prog, mq.measurements);
        assert.deepEqual(out.pieces.map((p) => p.role), ['bodice-front', 'bodice-back', 'sleeve', 'collar-stand', 'collar']);

        const rep = PatternValidator.run(out.pieces, { bodyChestCm: mq.measurements.chest, offsetPoly, seamCm: 1.5 });
        assert.equal(rep.summary.fail, 0, `${mq.id} ${length}/${sleeve} failed`);
        assert.equal(rep.summary.warn, 0, `${mq.id} ${length}/${sleeve} warned`);

        const acc = assessWovenShirtConstruction(out.pieces);
        assert.equal(acc.family, 'woven-basic-shirt');
        assert.equal(acc.decision, 'shirt-seams-checked');
        for (const chk of acc.checks) {
          assert.ok(chk.differenceMm <= 1e-6, `${mq.id} ${chk.seamId} mismatch ${chk.differenceMm}`);
        }
        checked++;
      }
    }
  }
  assert.equal(checked, 264);
});

test('shirt-configurator validates options, summarizes EN/AR, diffs changes, and round-trips through migrateProject', () => {
  const base = createWovenBasicShirtConfiguration();
  const custom = createWovenBasicShirtConfiguration({ length: 'long', sleeve: 'short' });
  assert.deepEqual(
    diffWovenBasicShirtConfiguration(base, custom),
    [
      { field: 'length', before: 'regular', after: 'long' },
      { field: 'sleeve', before: 'long', after: 'short' },
    ],
  );
  assert.match(summarizeWovenBasicShirtConfiguration(custom, 'en'), /classic woven shirt/i);
  assert.match(summarizeWovenBasicShirtConfiguration(custom, 'ar'), /قميص منسوج/);
  assert.throws(() => validateWovenBasicShirtConfiguration({ ...base, sleeve: 'raglan' }), /shirtConfigurationInvalid/);

  const prog = configurationToWovenBasicShirtProgram(custom);
  const out = executePatternProgram(prog, { chest: 96, waist: 82 });
  const migrated = migrateProject({
    pieces: out.pieces,
    patternConfiguration: serializeWovenBasicShirtConfiguration(custom),
    patternProgram: { version: 1, family: 'woven-basic-shirt', operations: prog.operations, measurements: { chest: 96, waist: 82 } },
  });
  assert.equal(migrated.patternConfiguration.family, 'woven-basic-shirt');
  assert.equal(migrated.patternConfiguration.sleeve, 'short');
});

test('woven-basic-shirt takes precedence over woven-basic-bodice across packet, maker review, and scorecard', () => {
  const mq = MANNEQUIN_CATALOG[0];
  const cfg = createWovenBasicShirtConfiguration({ length: 'regular', sleeve: 'long' });
  const out = executePatternProgram(configurationToWovenBasicShirtProgram(cfg), mq.measurements);
  const project = {
    projectMeta: { id: 'shirt-proj', revision: 2, status: 'draft' },
    pieces: out.pieces,
    patternConfiguration: serializeWovenBasicShirtConfiguration(cfg),
    patternProgram: { version: 1, family: 'woven-basic-shirt', operations: [], measurements: mq.measurements },
  };
  assert.equal(assessConstructionForProject(project).family, 'woven-basic-shirt');
  const pkt = createConstructionPacket(project);
  assert.equal(pkt.family, 'woven-basic-shirt');
  assert.equal(pkt.readiness.stage, 'geometry-checked');
  assert.equal(pkt.instructions.length, 6);

  const reviewed = recordMakerReview(project, { reviewerId: 'tailor-02', verdict: 'approved' });
  const sampled = recordSampleApproval({ ...project, makerSampleApprovals: reviewed }, { reviewerId: 'tailor-02', fabricUsed: 'Cotton Poplin 130gsm', fitVerdict: 'approved' });
  const ev = createConstructionEvidenceRecord({ ...project, makerSampleApprovals: sampled });
  assert.equal(ev.readinessStage, 'sample-approved');
  assert.equal(ev.approvals.productionEligible, true);

  // Mutating revision expires shirt approval immediately
  const expired = createConstructionEvidenceRecord({ ...project, projectMeta: { ...project.projectMeta, revision: 3 }, makerSampleApprovals: sampled });
  assert.equal(expired.approvals.expiredOnGeometryChange, true);
  assert.equal(expired.approvals.productionEligible, false);

  const sc = computeQualityScorecard({ projects: [{ ...project, makerSampleApprovals: sampled }] });
  assert.ok(sc.byFamily['woven-basic-shirt']);
  assert.equal(sc.byFamily['woven-basic-shirt'].sampleApproved, 1);
  assert.equal(sc.readinessCounts['sample-approved'], 1);
});

test('design-brief extracts EN & AR woven shirts and corpus p7-07 includes shirt cases', () => {
  const enBrief = updateDesignBrief(null, 'regular-length woven shirt, chest 96 cm, waist 82 cm', 'en');
  const enPrep = prepareBriefDraft(enBrief, { chest: 92, waist: 74, hips: 98 });
  assert.equal(enPrep.decision, 'propose');
  assert.equal(enPrep.prompt, 'regular-length woven shirt');
  assert.ok(getGroundedBriefGuidance(enBrief, 'en').sourceRef.includes('woven-basic-shirt'));

  const arBrief = updateDesignBrief(null, 'قميص منسوج بطول عادي، صدر ٩٦ سم، خصر ٨٢ سم', 'ar');
  const arPrep = prepareBriefDraft(arBrief, { chest: 92, waist: 74, hips: 98 });
  assert.equal(arPrep.decision, 'propose');
  assert.equal(arPrep.prompt, 'regular-length woven shirt');
  assert.ok(getGroundedBriefGuidance(arBrief, 'ar').tradeoff.includes('القميص'));

  const corpus = JSON.parse(readFileSync(new URL('../evaluation/p7-07/corpus.json', import.meta.url), 'utf8'));
  assert.ok(corpus.cases.some((c) => c.id === 'en-supported-shirt'));
  assert.ok(corpus.cases.some((c) => c.id === 'ar-supported-shirt'));
});

test('release manifest matches sw.js v121 cache and precaches new Plan 7 modules', () => {
  const manifest = buildReleaseManifest({ generatedAt: '2026-11-29T00:00:00.000Z' });
  assert.equal(manifest.schema, 'berrystudio.release-manifest.v1');
  assert.deepEqual(manifest.reviewedProgramFamilies, [
    'woven-a-line-skirt',
    'woven-basic-bodice',
    'woven-basic-dress',
    'woven-basic-trousers',
    'woven-basic-shirt',
    'woven-modest-abaya',
  ]);
  assert.equal(manifest.mannequinCatalog.totalCount, 44);
  assert.deepEqual(manifest.clothLab.fitMaps, ['none', 'strain', 'pressure', 'xray']);

  const swSrc = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(swSrc.includes(`const CACHE = "${RELEASE_CACHE_VERSION}"`));
  assert.ok(swSrc.includes('./js/shirt-configurator.js'));
  assert.ok(swSrc.includes('./js/release-manifest.js'));
});
