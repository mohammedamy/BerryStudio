// P7-05 revision- and geometry-fingerprint-bound maker reviews and sewn-sample
// approvals. Approvals expire automatically whenever piece geometry, seams,
// notches, darts, curves, or project revision change.

import {
  assessDeclaredSeamConstruction,
  assessWovenAbayaConstruction,
  assessWovenBodiceConstruction,
  assessWovenDressConstruction,
  assessWovenShirtConstruction,
  assessWovenSkirtConstruction,
  assessWovenTrouserConstruction,
  deriveReadinessStage,
} from './construction-acceptance.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const isRecord = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const skirtRoles = new Set(['skirt-front', 'skirt-back', 'waistband']);
const MAKER_VERDICTS = new Set(['approved', 'changes-requested']);
const SAMPLE_VERDICTS = new Set(['approved', 'retest-needed']);
const isValidReviewer = (s) => typeof s === 'string' && s.trim().length >= 2 && s.trim().length <= 80 && !s.includes('@');
const isIsoString = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));

function roundCoord(n) {
  return Number.isFinite(n) ? Number(n.toFixed(3)) : 0;
}

export function computeGeometryApprovalFingerprint(pieces) {
  const arr = Array.isArray(pieces) ? pieces : [];
  const canonical = arr.map((p) => {
    const o = Array.isArray(p?.outline) ? p.outline : [];
    const xs = o.map((pt) => pt[0]);
    const ys = o.map((pt) => pt[1]);
    const minX = xs.length ? Math.min(...xs) : 0;
    const minY = ys.length ? Math.min(...ys) : 0;
    const normPt = (pt) => Array.isArray(pt) && pt.length >= 2
      ? [roundCoord(pt[0] - minX), roundCoord(pt[1] - minY)]
      : [0, 0];
    return {
      role: typeof p?.role === 'string' ? p.role : '',
      cutOnFold: !!p?.cutOnFold,
      outline: o.map(normPt),
      edges: Array.isArray(p?.edges) ? p.edges.map((e) => ({
        seamId: e?.seamId || '',
        fromIdx: e?.fromIdx ?? -1,
        toIdx: e?.toIdx ?? -1,
      })) : [],
      notches: Array.isArray(p?.notches) ? p.notches.map(normPt) : [],
      darts: Array.isArray(p?.darts) ? p.darts.map((d) => Array.isArray(d) ? d.map(normPt) : []) : [],
      curves: Array.isArray(p?.curves) ? p.curves.map((c) => ({
        fromIdx: c?.fromIdx ?? -1,
        toIdx: c?.toIdx ?? -1,
        c1: c?.c1 ? normPt(c.c1) : null,
        c2: c?.c2 ? normPt(c.c2) : null,
      })) : [],
    };
  });
  const text = JSON.stringify(canonical);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((ch + i) & 0xff), 0x01000193) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function validateMakerSampleApprovals(value) {
  if (!isRecord(value) || value.version !== 1) throw new Error('approvalRecordInvalid');
  const checkEntry = (entry, isSample) => {
    if (entry == null) return;
    if (!isRecord(entry) || !isValidReviewer(entry.reviewerId) || !isIsoString(entry.reviewedAt)) {
      throw new Error('approvalRecordInvalid');
    }
    if (!Number.isSafeInteger(entry.revision) || entry.revision < 0) throw new Error('approvalRecordInvalid');
    if (typeof entry.geometryFingerprint !== 'string' || entry.geometryFingerprint.length < 8) {
      throw new Error('approvalRecordInvalid');
    }
    if (entry.notes != null && (typeof entry.notes !== 'string' || entry.notes.length > 500)) {
      throw new Error('approvalRecordInvalid');
    }
    if (isSample) {
      if (!SAMPLE_VERDICTS.has(entry.fitVerdict)) throw new Error('approvalRecordInvalid');
      if (typeof entry.fabricUsed !== 'string' || !entry.fabricUsed.trim() || entry.fabricUsed.trim().length > 80) {
        throw new Error('approvalRecordInvalid');
      }
    } else if (!MAKER_VERDICTS.has(entry.verdict)) {
      throw new Error('approvalRecordInvalid');
    }
  };
  checkEntry(value.makerReview, false);
  checkEntry(value.sampleApproval, true);
  return true;
}

export function assessConstructionForProject(project) {
  const pieces = Array.isArray(project?.pieces) ? project.pieces : [];
  const roles = [...new Set(pieces.map((p) => (typeof p?.role === 'string' ? p.role : null)).filter(Boolean))].sort();
  const family = project?.patternProgram?.family || project?.patternConfiguration?.family || null;
  const isDress = family === 'woven-basic-dress'
    || (roles.includes('bodice-front') && roles.includes('bodice-back') && roles.includes('skirt-front') && roles.includes('skirt-back'));
  const isShirt = !isDress && (
    family === 'woven-basic-shirt'
    || (roles.includes('bodice-front') && roles.includes('bodice-back') && roles.includes('sleeve') && roles.includes('collar-stand') && roles.includes('collar') && !roles.some((r) => skirtRoles.has(r)) && !roles.includes('trouser-front') && !roles.includes('trouser-back'))
  );
  const isAbaya = !isDress && !isShirt && (
    family === 'woven-modest-abaya'
    || (roles.includes('bodice-front') && roles.includes('bodice-back') && roles.includes('sleeve') && roles.includes('cuff') && !roles.includes('collar-stand') && !roles.some((r) => skirtRoles.has(r)) && !roles.includes('trouser-front') && !roles.includes('trouser-back'))
  );
  const isBodice = !isDress && !isShirt && !isAbaya && (
    family === 'woven-basic-bodice'
    || (roles.includes('bodice-front') && roles.includes('bodice-back') && !roles.some((r) => skirtRoles.has(r)) && !roles.includes('trouser-front') && !roles.includes('trouser-back'))
  );
  const isSkirt = !isDress && !isShirt && !isAbaya && !isBodice && (
    family === 'woven-a-line-skirt'
    || (roles.some((r) => skirtRoles.has(r)) && family !== 'woven-basic-trousers' && !roles.includes('trouser-front') && !roles.includes('trouser-back'))
  );
  const isTrousers = !isDress && !isShirt && !isAbaya && !isBodice && !isSkirt && (
    family === 'woven-basic-trousers'
    || (roles.includes('trouser-front') && roles.includes('trouser-back') && roles.includes('waistband'))
  );
  const hasDeclaredSeam = pieces.some((p) => Array.isArray(p?.edges) && p.edges.some((e) => typeof e?.seamId === 'string' && e.seamId));
  return isDress
    ? assessWovenDressConstruction(pieces)
    : isShirt
      ? assessWovenShirtConstruction(pieces)
      : isAbaya
        ? assessWovenAbayaConstruction(pieces)
        : isBodice
          ? assessWovenBodiceConstruction(pieces)
          : isSkirt
            ? assessWovenSkirtConstruction(pieces)
            : isTrousers
              ? assessWovenTrouserConstruction(pieces)
              : hasDeclaredSeam
                ? assessDeclaredSeamConstruction(pieces)
                : { family: null, decision: 'not-applicable', checks: [], blockers: ['constructionFamilyUnsupported'], makerApproval: null, sampleApproval: null, productionEligible: false };
}

export function resolveActiveApprovals(project) {
  const pieces = Array.isArray(project?.pieces) ? project.pieces : [];
  const fp = computeGeometryApprovalFingerprint(pieces);
  const rev = Number.isSafeInteger(project?.projectMeta?.revision) ? project.projectMeta.revision : 0;
  const raw = project?.makerSampleApprovals;
  if (!isRecord(raw) || raw.version !== 1) {
    return {
      makerApproval: null,
      sampleApproval: null,
      expiredMaker: false,
      expiredSample: false,
      rawMakerReview: null,
      rawSampleApproval: null,
      geometryFingerprint: fp,
    };
  }
  const makerEntry = isRecord(raw.makerReview) ? raw.makerReview : null;
  const makerMatch = Boolean(makerEntry && makerEntry.geometryFingerprint === fp && makerEntry.revision === rev);
  const makerApproval = makerMatch && makerEntry.verdict === 'approved' ? clone(makerEntry) : null;
  const expiredMaker = Boolean(makerEntry && !makerMatch);

  const sampleEntry = isRecord(raw.sampleApproval) ? raw.sampleApproval : null;
  const sampleMatch = Boolean(makerApproval && sampleEntry && sampleEntry.geometryFingerprint === fp && sampleEntry.revision === rev);
  const sampleApproval = sampleMatch && sampleEntry.fitVerdict === 'approved' ? clone(sampleEntry) : null;
  const expiredSample = Boolean(sampleEntry && !sampleMatch);

  return {
    makerApproval,
    sampleApproval,
    expiredMaker,
    expiredSample,
    rawMakerReview: makerEntry ? clone(makerEntry) : null,
    rawSampleApproval: sampleEntry ? clone(sampleEntry) : null,
    geometryFingerprint: fp,
  };
}

export function recordMakerReview(project, { reviewerId, verdict = 'approved', notes = '', reviewedAt = new Date().toISOString() }) {
  if (!isValidReviewer(reviewerId)) throw new Error('approvalReviewerInvalid');
  if (!MAKER_VERDICTS.has(verdict)) throw new Error('approvalRecordInvalid');
  const assessment = assessConstructionForProject(project);
  const baseStage = deriveReadinessStage(assessment);
  if (verdict === 'approved' && baseStage !== 'geometry-checked') {
    throw new Error('approvalRequiresGeometryCheck');
  }
  const fp = computeGeometryApprovalFingerprint(project?.pieces || []);
  const rev = Number.isSafeInteger(project?.projectMeta?.revision) ? project.projectMeta.revision : 0;
  const prevSample = verdict === 'approved' && isRecord(project?.makerSampleApprovals?.sampleApproval)
    && project.makerSampleApprovals.sampleApproval.geometryFingerprint === fp
    && project.makerSampleApprovals.sampleApproval.revision === rev
    ? clone(project.makerSampleApprovals.sampleApproval)
    : null;
  const next = {
    version: 1,
    makerReview: {
      reviewerId: reviewerId.trim(),
      verdict,
      notes: String(notes || '').trim().slice(0, 500),
      reviewedAt,
      revision: rev,
      geometryFingerprint: fp,
    },
    sampleApproval: prevSample,
  };
  validateMakerSampleApprovals(next);
  return next;
}

export function recordSampleApproval(project, { reviewerId, fabricUsed, fitVerdict = 'approved', notes = '', reviewedAt = new Date().toISOString() }) {
  if (!isValidReviewer(reviewerId)) throw new Error('approvalReviewerInvalid');
  if (typeof fabricUsed !== 'string' || !fabricUsed.trim() || fabricUsed.trim().length > 80) {
    throw new Error('approvalFabricInvalid');
  }
  if (!SAMPLE_VERDICTS.has(fitVerdict)) throw new Error('approvalRecordInvalid');
  const resolved = resolveActiveApprovals(project);
  if (!resolved.makerApproval) throw new Error('sampleRequiresMakerApproval');
  const rev = Number.isSafeInteger(project?.projectMeta?.revision) ? project.projectMeta.revision : 0;
  const next = {
    version: 1,
    makerReview: clone(resolved.makerApproval),
    sampleApproval: {
      reviewerId: reviewerId.trim(),
      fabricUsed: fabricUsed.trim(),
      fitVerdict,
      notes: String(notes || '').trim().slice(0, 500),
      reviewedAt,
      revision: rev,
      geometryFingerprint: resolved.geometryFingerprint,
    },
  };
  validateMakerSampleApprovals(next);
  return next;
}
