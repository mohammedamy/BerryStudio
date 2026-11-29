// V6 project storage and bounded command contract. All operations are pure.
import { ensureClothPieceIds } from './cloth-workflow-contract.js';
import { validateMultimodalProposal } from './multimodal-proposal.js';
import { validateWovenALineSkirtConfiguration } from './skirt-configurator.js';
import { validateWovenBasicBodiceConfiguration } from './bodice-configurator.js';
import { validateWovenBasicDressConfiguration } from './dress-configurator.js';
import { validateWovenBasicTrousersConfiguration } from './trouser-configurator.js';
import { validateWovenBasicShirtConfiguration } from './shirt-configurator.js';
import { validateWovenModestAbayaConfiguration } from './abaya-configurator.js';
import { validateMakerSampleApprovals } from './maker-sample-review.js';

const clone = value => JSON.parse(JSON.stringify(value));
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const coordinate = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isFinite(n) && Math.abs(n) <= 100000);
const fail = code => { throw new Error(code); };

// Preserve project-domain data while the canvas owns only drafting fields.
export function projectContext(source) {
  const canvasFields = ['app', 'version', 'projectMeta', 'pieces', 'texts', 'points', 'cons', 'sketch', 'variables', 'view'];
  return clone(Object.fromEntries(Object.entries(source).filter(([key]) => !canvasFields.includes(key))));
}

export function migrateProject(input) {
  const source = Array.isArray(input) ? { pieces: input } : input;
  if (!record(source) || (source.version != null && ![1, 2].includes(source.version))) fail('projectVersion');
  if (!Array.isArray(source.pieces) || source.pieces.length > 1000) fail('projectInvalid');
  for (const p of source.pieces) {
    if (!record(p) || !Array.isArray(p.outline) || p.outline.length < 3 || !p.outline.every(coordinate)) fail('projectInvalid');
    if (p.name != null && typeof p.name !== 'string' && (!record(p.name) || Object.values(p.name).some(value => typeof value !== 'string'))) fail('projectInvalid');
    for (const key of ['notches', 'grain']) if (p[key] != null && (!Array.isArray(p[key]) || !p[key].every(coordinate))) fail('projectInvalid');
    if (p.darts != null && (!Array.isArray(p.darts) || !p.darts.every(d => Array.isArray(d) && d.every(coordinate)))) fail('projectInvalid');
    if (p.curves != null && (!Array.isArray(p.curves) || !p.curves.every(c => record(c) && coordinate(c.c1) && coordinate(c.c2)))) fail('projectInvalid');
  }
  for (const key of ['texts', 'points', 'cons', 'sketch']) if (source[key] != null && (!Array.isArray(source[key]) || !source[key].every(record))) fail('projectInvalid');
  for (const point of [...(source.texts || []), ...(source.points || [])]) if (!coordinate([point.x, point.y])) fail('projectInvalid');
  for (const text of source.texts || []) if (typeof text.text !== 'string') fail('projectInvalid');
  for (const stroke of source.sketch || []) if (!Array.isArray(stroke.pts) || !stroke.pts.every(coordinate)) fail('projectInvalid');
  if (source.variables != null && !record(source.variables)) fail('projectInvalid');
  if (source.projectMeta != null && (!record(source.projectMeta) || typeof source.projectMeta.id !== 'string' || !source.projectMeta.id || !Number.isSafeInteger(source.projectMeta.revision) || source.projectMeta.revision < 0)) fail('projectInvalid');
  if (source.multimodalProposal != null) {
    try { validateMultimodalProposal(source.multimodalProposal); }
    catch { fail('projectInvalid'); }
  }
  if (source.makerSampleApprovals != null) {
    try { validateMakerSampleApprovals(source.makerSampleApprovals); }
    catch { fail('projectInvalid'); }
  }
  if (source.patternConfiguration != null) {
    try {
      if(source.patternConfiguration.family==='woven-a-line-skirt') validateWovenALineSkirtConfiguration(source.patternConfiguration);
      else if(source.patternConfiguration.family==='woven-basic-bodice') validateWovenBasicBodiceConfiguration(source.patternConfiguration);
      else if(source.patternConfiguration.family==='woven-basic-dress') validateWovenBasicDressConfiguration(source.patternConfiguration);
      else if(source.patternConfiguration.family==='woven-basic-trousers') validateWovenBasicTrousersConfiguration(source.patternConfiguration);
      else if(source.patternConfiguration.family==='woven-basic-shirt') validateWovenBasicShirtConfiguration(source.patternConfiguration);
      else if(source.patternConfiguration.family==='woven-modest-abaya') validateWovenModestAbayaConfiguration(source.patternConfiguration);
      else fail('projectInvalid');
    }
    catch { fail('projectInvalid'); }
  }
  const result = clone(source);
  for (const piece of result.pieces) {
    if (typeof piece.name === 'string') piece.name = {en:piece.name,ar:piece.name};
    piece.name ??= {en:'Pattern piece',ar:'قطعة باترون'};
  }
  ensureClothPieceIds(result.pieces);
  result.app = 'BerryStudio'; result.version = 2;
  result.projectMeta ??= { id: crypto.randomUUID(), revision: 0, status: 'draft' };
  for (const key of ['texts', 'points', 'cons', 'sketch']) result[key] ??= [];
  result.variables ??= {};
  return result;
}

// Ignore camera and transient text hitboxes, but include every persisted design field.
export function projectFingerprint(project) {
  const { view: _view, ...content } = project;
  return JSON.stringify(content, (key, value) => ['_sx', '_sy', '_w', '_h'].includes(key) ? undefined : value);
}

function execute(project, commands) {
  if (!Array.isArray(commands) || !commands.length || commands.length > 100) fail('commandInvalid');
  const next = clone(project);
  for (const command of commands) {
    if (!record(command)) fail('commandInvalid');
    const keys = {
      translate: ['type', 'pieceId', 'dx', 'dy'],
      rename: ['type', 'pieceId', 'name'],
      color: ['type', 'pieceId', 'color'],
      lengthenHem: ['type', 'pieceId', 'deltaCm'],
      widenSeam: ['type', 'pieceId', 'deltaCm'],
    }[command.type];
    if (!keys || Object.keys(command).some(k => !keys.includes(k))) fail('commandInvalid');
    const p = next.pieces.find(piece => piece.clothLabId === command.pieceId);
    if (!p) fail('commandPieceMissing');
    if (p.locked) fail('commandLocked');
    if (command.type === 'translate') {
      if (![command.dx, command.dy].every(n => Number.isFinite(n) && Math.abs(n) <= 1000)) fail('commandInvalid');
      const move = ([x, y]) => [x + command.dx, y + command.dy];
      for (const key of ['outline', 'notches', 'grain']) if (p[key]) p[key] = p[key].map(move);
      if (p.darts) p.darts = p.darts.map(d => d.map(move));
      if (p.curves) p.curves = p.curves.map(c => ({ ...c, c1: move(c.c1), c2: move(c.c2) }));
    } else if (command.type === 'rename') {
      if (typeof command.name !== 'string' || !command.name.trim() || command.name.length > 120 || /[<>]/.test(command.name) || [...command.name].some(c => c.charCodeAt(0) < 32)) fail('commandInvalid');
      p.name = { en: command.name.trim(), ar: command.name.trim() };
    } else if (command.type === 'lengthenHem') {
      if (!Number.isFinite(command.deltaCm) || command.deltaCm === 0 || command.deltaCm < -30 || command.deltaCm > 40) fail('commandInvalid');
      const ys = p.outline.map(pt => pt[1]);
      const minY = Math.min(...ys), maxY = Math.max(...ys), h = maxY - minY;
      if (h + command.deltaCm < 4) fail('commandInvalid');
      const hemBandY = minY + h * 0.70;
      const moveHem = ([x, y]) => y >= hemBandY ? [x, +(y + command.deltaCm).toFixed(4)] : [x, y];
      p.outline = p.outline.map(moveHem);
      if (p.notches) p.notches = p.notches.map(moveHem);
      if (p.darts) p.darts = p.darts.map(d => d.map(moveHem));
      if (p.curves) p.curves = p.curves.map(c => ({ ...c, c1: moveHem(c.c1), c2: moveHem(c.c2) }));
      if (Array.isArray(p.grain) && p.grain.length === 2) {
        const hi = p.grain[0][1] >= p.grain[1][1] ? 0 : 1;
        if (p.grain[hi][1] >= minY + h * 0.5) p.grain[hi] = [p.grain[hi][0], +(p.grain[hi][1] + command.deltaCm).toFixed(4)];
      }
    } else if (command.type === 'widenSeam') {
      if (!Number.isFinite(command.deltaCm) || command.deltaCm === 0 || command.deltaCm < -8 || command.deltaCm > 12) fail('commandInvalid');
      const xs = p.outline.map(pt => pt[0]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), w = maxX - minX;
      if (w + command.deltaCm < 4) fail('commandInvalid');
      const anchorX = minX + w * 0.15;
      const spanX = Math.max(1e-4, w * 0.85);
      const widen = ([x, y]) => {
        const t = x <= anchorX ? 0 : Math.min(1, (x - anchorX) / spanX);
        return [+(x + command.deltaCm * t).toFixed(4), y];
      };
      p.outline = p.outline.map(widen);
      if (p.notches) p.notches = p.notches.map(widen);
      if (p.darts) p.darts = p.darts.map(d => d.map(widen));
      if (p.curves) p.curves = p.curves.map(c => ({ ...c, c1: widen(c.c1), c2: widen(c.c2) }));
    } else {
      if (typeof command.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(command.color)) fail('commandInvalid');
      p.color = command.color;
    }
  }
  next.projectMeta.revision++;
  next.projectMeta.status = 'draft';
  next.projectMeta.approval = null;
  return migrateProject(next);
}

export function previewCommands(project, commands) {
  const before = migrateProject(project);
  const after = execute(before, commands);
  return { base: projectFingerprint(before), commands: clone(commands), before, after };
}

export function acceptCommands(current, proposal) {
  const project = migrateProject(current);
  if (projectFingerprint(project) !== proposal.base) fail('commandStale');
  // Never trust the preview's mutable after-state as executable input.
  return execute(project, proposal.commands);
}
