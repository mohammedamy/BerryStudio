import {
  deriveReadinessStage,
} from './construction-acceptance.js';
import { createConstructionPacket } from './construction-packet.js';
import { assessConstructionForProject, resolveActiveApprovals } from './maker-sample-review.js';

const clone = value => JSON.parse(JSON.stringify(value));

// A portable evidence snapshot, not an approval object. It deliberately
// records absence as absence so downstream tools cannot infer production status.
export function createConstructionEvidenceRecord(project, { evaluatedAt = new Date().toISOString() } = {}) {
  const pieces = Array.isArray(project?.pieces) ? project.pieces : [];
  const roles = [...new Set(pieces.map(piece => typeof piece?.role === 'string' ? piece.role : null).filter(Boolean))].sort();
  const assessment = assessConstructionForProject(project);
  const resolved = assessment.decision !== 'not-applicable' && assessment.blockers.length === 0
    ? resolveActiveApprovals(project)
    : { makerApproval: null, sampleApproval: null, expiredMaker: false, expiredSample: false };
  assessment.makerApproval = resolved.makerApproval;
  assessment.sampleApproval = resolved.sampleApproval;
  assessment.productionEligible = Boolean(resolved.makerApproval && resolved.sampleApproval);
  const approvals = {
    makerApproval: assessment.makerApproval,
    sampleApproval: assessment.sampleApproval,
    productionEligible: assessment.productionEligible,
    ...(resolved.expiredMaker || resolved.expiredSample ? { expiredOnGeometryChange: true } : {}),
  };
  return clone({
    schema: 'berrystudio.construction-evidence.v1',
    evaluatedAt,
    project: {
      id: typeof project?.projectMeta?.id === 'string' ? project.projectMeta.id : null,
      revision: Number.isSafeInteger(project?.projectMeta?.revision) ? project.projectMeta.revision : null,
      pieceCount: pieces.length,
      roles,
      briefPresent: !!project?.brief,
      patternProgramFamily: typeof project?.patternProgram?.family === 'string' ? project.patternProgram.family : null,
    },
    readinessStage: deriveReadinessStage(assessment),
    assessment,
    packet: createConstructionPacket(project),
    approvals,
    limitations: [
      'This record measures only declared geometry evidence.',
      'It does not verify material behavior, fit, assembly, grading, maker review or a sewn sample.',
    ],
  });
}
