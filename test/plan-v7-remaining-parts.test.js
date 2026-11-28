import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { recordMakerReview, recordSampleApproval, resolveActiveApprovals } from '../js/maker-sample-review.js';
import { createConstructionEvidenceRecord } from '../js/construction-evidence-record.js';
import { createWovenBasicDressProgram, executePatternProgram } from '../js/pattern-program.js';
import { createWovenBasicDressConfiguration } from '../js/dress-configurator.js';
import { migrateProject, previewCommands, acceptCommands } from '../js/project-revisions.js';
import { updateDesignBrief, getGroundedBriefGuidance } from '../js/design-brief.js';
import { compareConceptToPatternDraft } from '../js/concept-draft-compare.js';
import { computeQualityScorecard, createBlankPilotSessionRecord } from '../js/quality-scorecard.js';
import { validatePilotSession } from '../scripts/pilot-evidence.mjs';
import { I18N } from '../js/i18n.js';

test('P7-05: maker and sewn-sample approvals require geometry check, reject emails, and expire automatically on geometry change', () => {
  const unsupported = migrateProject({ projectMeta: { id: 'p-unsup', revision: 0 }, pieces: [{ role: 'bodice-front', outline: [[0, 0], [10, 0], [10, 10], [0, 10]] }] });
  assert.throws(() => recordMakerReview(unsupported, { reviewerId: 'maker-01', verdict: 'approved' }), /approvalRequiresGeometryCheck/);

  const dress = executePatternProgram(createWovenBasicDressProgram('regular'), { chest: 92, waist: 74, hips: 100 });
  const proj = migrateProject({
    projectMeta: { id: 'p-dress', revision: 2 },
    patternConfiguration: createWovenBasicDressConfiguration({ length: 'regular', seamAllowanceCm: 1 }),
    pieces: dress.pieces,
  });

  // Unapproved default remains capped at geometry-checked
  const baseEv = createConstructionEvidenceRecord(proj);
  assert.equal(baseEv.readinessStage, 'geometry-checked');
  assert.equal(baseEv.approvals.productionEligible, false);

  // Reject email addresses in pseudonymous reviewerId & require maker review before sample approval
  assert.throws(() => recordMakerReview(proj, { reviewerId: 'maker@example.com', verdict: 'approved' }), /approvalReviewerInvalid/);
  assert.throws(() => recordSampleApproval(proj, { reviewerId: 'tester-01', fabricUsed: 'cotton poplin' }), /sampleRequiresMakerApproval/);

  proj.makerSampleApprovals = recordMakerReview(proj, { reviewerId: 'maker-01', verdict: 'approved' });
  const revEv = createConstructionEvidenceRecord(proj);
  assert.equal(revEv.readinessStage, 'maker-reviewed');
  assert.equal(revEv.approvals.productionEligible, false);

  proj.makerSampleApprovals = recordSampleApproval(proj, { reviewerId: 'tester-01', fabricUsed: 'linen 180gsm', fitVerdict: 'approved' });
  const sampleEv = createConstructionEvidenceRecord(proj);
  assert.equal(sampleEv.readinessStage, 'sample-approved');
  assert.equal(sampleEv.approvals.productionEligible, true);

  // Mutating piece geometry automatically expires prior approval
  const edited = structuredClone(proj);
  edited.pieces[0].outline[1][0] += 1.5;
  const expiredEv = createConstructionEvidenceRecord(edited);
  assert.equal(expiredEv.readinessStage, 'geometry-checked');
  assert.equal(expiredEv.approvals.productionEligible, false);
  assert.equal(expiredEv.approvals.expiredOnGeometryChange, true);
  assert.equal(resolveActiveApprovals(edited).expiredMaker, true);
});

test('P7-07: lengthenHem and widenSeam commands respect locks, anchor Cut-on-Fold edge, and round-trip revision safely', () => {
  const skirt = migrateProject({
    pieces: [
      {
        role: 'skirt-front',
        cutOnFold: true,
        outline: [[0, 0], [22, 0], [26, 60], [0, 60]],
        notches: [[24, 30], [26, 58]],
        grain: [[6, 5], [6, 55]],
      },
    ],
  });

  const propHem = previewCommands(skirt, [{ type: 'lengthenHem', pieceId: skirt.pieces[0].clothLabId, deltaCm: 5 }]);
  const afterHem = acceptCommands(skirt, propHem);
  assert.equal(afterHem.pieces[0].outline[2][1], 65);
  assert.equal(afterHem.pieces[0].outline[3][1], 65);
  assert.equal(afterHem.pieces[0].outline[0][1], 0);
  assert.equal(afterHem.pieces[0].grain[1][1], 60);

  const propWiden = previewCommands(afterHem, [{ type: 'widenSeam', pieceId: afterHem.pieces[0].clothLabId, deltaCm: 3 }]);
  const afterWiden = acceptCommands(afterHem, propWiden);
  assert.equal(afterWiden.pieces[0].outline[0][0], 0, 'Cut-on-Fold center edge stays anchored at x=0');
  assert.equal(afterWiden.pieces[0].outline[3][0], 0);
  assert.equal(afterWiden.pieces[0].outline[2][0], 29, 'Outer side seam widens by +3 cm');

  assert.throws(() => previewCommands(skirt, [{ type: 'lengthenHem', pieceId: skirt.pieces[0].clothLabId, deltaCm: 99 }]), /commandInvalid/);
  skirt.pieces[0].locked = true;
  assert.throws(() => previewCommands(skirt, [{ type: 'widenSeam', pieceId: skirt.pieces[0].clothLabId, deltaCm: 2 }]), /commandLocked/);

  const brief = updateDesignBrief(null, 'regular-length woven dress, chest 92 cm, waist 74 cm, hips 100 cm', 'en');
  const guideEn = getGroundedBriefGuidance(brief, 'en');
  const guideAr = getGroundedBriefGuidance(brief, 'ar');
  assert.equal(guideEn.family, 'dress');
  assert.ok(guideEn.sourceRef.includes('pattern-program-contract.md'));
  assert.ok(guideAr.tradeoff.length > 10);
});

test('P7-08 / P7-09: compareConceptToPatternDraft surfaces modeled features separately from absent concept details', () => {
  const cmp = compareConceptToPatternDraft({
    concept: { prompt: 'tailored midi skirt with puffed sleeves, shirt collar, and patch pockets' },
    hasSourceImage: true,
    pieces: [{ role: 'skirt-front', name: { en: 'Skirt Front', ar: 'أمام' }, outline: [[0, 0], [20, 0], [24, 60], [0, 60]] }],
    lang: 'en',
  });
  assert.ok(cmp.presentInDraft.some((s) => /Skirt/i.test(s)));
  assert.ok(cmp.absentFromDraft.some((s) => /Sleeve/i.test(s)));
  assert.ok(cmp.absentFromDraft.some((s) => /Collar/i.test(s)));
  assert.ok(cmp.absentFromDraft.some((s) => /Pocket/i.test(s)));
  assert.equal(cmp.unresolvedVisuals.length, 2);
});

test('Plan 7 Quality Scorecard, P7-10 blank session validity, sw.js precache, and EN/AR key parity', () => {
  const blank = createBlankPilotSessionRecord({ sessionId: 'pilot-s01', participantId: 'maker-p01', language: 'ar' });
  assert.doesNotThrow(() => validatePilotSession(blank));

  const dress = executePatternProgram(createWovenBasicDressProgram('short'), { chest: 92, waist: 74, hips: 100 });
  const proj = migrateProject({
    projectMeta: { id: 'sc-1', revision: 1 },
    patternConfiguration: createWovenBasicDressConfiguration({ length: 'short', seamAllowanceCm: 1 }),
    pieces: dress.pieces,
  });
  const sc = computeQualityScorecard({ projects: [proj], activeProviderId: 'browser-local', lang: 'en' });
  assert.equal(sc.schema, 'berrystudio.quality-scorecard.v1');
  assert.equal(sc.totals.totalProjects, 1);
  assert.equal(sc.readinessCounts['geometry-checked'], 1);
  assert.ok(sc.byFamily['woven-basic-dress'].geometryChecked === 1);

  const swSrc = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const mod of ['./js/maker-sample-review.js', './js/concept-draft-compare.js', './js/quality-scorecard.js']) {
    assert.ok(swSrc.includes(mod), `sw.js ASSETS precaches ${mod}`);
  }

  const enKeys = Object.keys(I18N.en).sort();
  const arKeys = Object.keys(I18N.ar).sort();
  assert.deepEqual(arKeys, enKeys);
});
