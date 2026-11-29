// Plan 7 §5 Quality Scorecard aggregator and P7-10 blank session initializer.
import { createConstructionEvidenceRecord } from './construction-evidence-record.js';
import { PatternValidator } from './validate.js';
import { compareConceptToPatternDraft } from './concept-draft-compare.js';

const clone = (v) => JSON.parse(JSON.stringify(v));

function resolveProjectFamily(project) {
  const explicit = project?.patternProgram?.family || project?.patternConfiguration?.family || project?.brief?.fields?.family?.value;
  if (explicit) return explicit;
  const roles = new Set((project?.pieces || []).map((p) => p?.role).filter(Boolean));
  if (roles.has('trouser-front') || roles.has('trouser-back')) return 'woven-basic-trousers';
  if (roles.has('bodice-front') && roles.has('skirt-front')) return 'woven-basic-dress';
  if (roles.has('skirt-front')) return 'woven-a-line-skirt';
  if (roles.has('bodice-front') && roles.has('sleeve') && roles.has('collar-stand')) return 'woven-basic-shirt';
  if (roles.has('bodice-front') && roles.has('sleeve') && roles.has('cuff') && !roles.has('collar-stand')) return 'woven-modest-abaya';
  if (roles.has('bodice-front')) return 'woven-basic-bodice';
  return 'custom-or-library';
}

export function computeQualityScorecard({ projects = [], activeProviderId = 'none', lang = 'en' } = {}) {
  const list = Array.isArray(projects) ? projects : [];
  const readinessCounts = {
    unsupported: 0,
    draft: 0,
    'geometry-checked': 0,
    'maker-reviewed': 0,
    'sample-approved': 0,
  };
  let validGeometryCount = 0;
  let validationFailureCount = 0;
  let expiredApprovals = 0;
  let lockedBriefFields = 0;
  let lockedFieldViolations = 0;
  let lockedPieces = 0;
  let totalRevisions = 0;
  let pieceCount = 0;
  let declaredSeamPairs = 0;
  let notchesCount = 0;
  let dartsCount = 0;
  let conceptGapsCount = 0;
  const byFamily = {};
  const byLanguage = {};

  for (const project of list) {
    const pieces = Array.isArray(project?.pieces) ? project.pieces : [];
    const family = resolveProjectFamily(project);
    const pLang = project?.brief?.language || lang || 'en';
    byFamily[family] ||= { projects: 0, geometryChecked: 0, makerReviewed: 0, sampleApproved: 0, validationFailures: 0 };
    byLanguage[pLang] ||= { projects: 0, lockedViolations: 0, validGeometry: 0 };
    byFamily[family].projects++;
    byLanguage[pLang].projects++;

    pieceCount += pieces.length;
    totalRevisions += Number.isSafeInteger(project?.projectMeta?.revision) ? project.projectMeta.revision : 0;
    for (const p of pieces) {
      if (p?.locked) lockedPieces++;
      notchesCount += Array.isArray(p?.notches) ? p.notches.length : 0;
      dartsCount += Array.isArray(p?.darts) ? p.darts.length : 0;
    }

    const briefFields = project?.brief?.fields && typeof project.brief.fields === 'object' ? Object.values(project.brief.fields) : [];
    lockedBriefFields += briefFields.filter((f) => f?.locked === true).length;
    for (const turn of project?.brief?.turns || []) {
      const turnLocks = (turn?.issues || []).filter((i) => i?.code === 'locked').length;
      lockedFieldViolations += turnLocks;
      byLanguage[pLang].lockedViolations += turnLocks;
    }

    if (pieces.length) {
      const val = PatternValidator.run(pieces, {});
      if (val.summary?.fail === 0) {
        validGeometryCount++;
        byLanguage[pLang].validGeometry++;
      } else {
        validationFailureCount++;
        byFamily[family].validationFailures++;
      }
    }

    const ev = createConstructionEvidenceRecord(project || { pieces: [] });
    const stage = ev.readinessStage || 'unsupported';
    if (Object.hasOwn(readinessCounts, stage)) readinessCounts[stage]++;
    declaredSeamPairs += Array.isArray(ev.assessment?.checks) ? ev.assessment.checks.length : 0;
    if (ev.approvals?.expiredOnGeometryChange) expiredApprovals++;
    if (stage === 'geometry-checked') byFamily[family].geometryChecked++;
    else if (stage === 'maker-reviewed') { byFamily[family].geometryChecked++; byFamily[family].makerReviewed++; }
    else if (stage === 'sample-approved') { byFamily[family].geometryChecked++; byFamily[family].makerReviewed++; byFamily[family].sampleApproved++; }

    const studio = project?.imageStudio;
    const concept = studio?.concepts?.find((c) => c.id === studio.selectedId) || null;
    if (concept || studio?.source) {
      const cmp = compareConceptToPatternDraft({ concept, hasSourceImage: Boolean(studio?.source), pieces, brief: project?.brief || null, lang: pLang });
      conceptGapsCount += cmp.absentFromDraft.length;
    }
  }

  return clone({
    schema: 'berrystudio.quality-scorecard.v1',
    generatedAt: new Date().toISOString(),
    providerId: activeProviderId || 'none',
    totals: {
      totalProjects: list.length,
      validGeometryCount,
      validationFailureCount,
      expiredApprovals,
      lockedBriefFields,
      lockedFieldViolations,
      lockedPieces,
      totalRevisions,
      pieceCount,
      declaredSeamPairs,
      notchesCount,
      dartsCount,
      conceptGapsCount,
    },
    readinessCounts,
    byFamily,
    byLanguage,
  });
}

export function createBlankPilotSessionRecord({
  sessionId = 'session-local-01',
  participantId = 'pilot-01',
  role = 'designer-maker',
  language = 'en',
  sequence = 'baseline-first',
} = {}) {
  const safeId = (v, fallback) => /^[a-z0-9][a-z0-9_-]{2,63}$/i.test(String(v || '')) ? String(v) : fallback;
  return {
    schema: 'berrystudio.pilot-session.v1',
    sessionId: safeId(sessionId, 'session-local-01'),
    participantId: safeId(participantId, 'pilot-01'),
    role: ['designer', 'maker', 'designer-maker'].includes(role) ? role : 'designer-maker',
    language: language === 'ar' ? 'ar' : 'en',
    comparison: {
      protocolId: 'p7-10-woven-skirt-comparison-v1',
      baselineTaskId: 'skirt-a',
      berryTaskId: 'skirt-b',
      sequence: sequence === 'berry-first' ? 'berry-first' : 'baseline-first',
    },
    consentConfirmed: false,
    status: 'not-run',
    startedAt: null,
    completedAt: null,
    outcome: {
      reviewedExport: null,
      unaided: null,
      baselineMinutes: null,
      completionMinutes: null,
      assistanceEvents: 0,
    },
    activityDates: [],
    defects: [],
    makerReview: {
      verdict: 'pending',
      reviewerId: null,
      reviewedAt: null,
      evidence: [],
    },
    sampleStatus: 'not-made',
  };
}
