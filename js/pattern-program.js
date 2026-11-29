// Bounded, declarative pattern-program executor. It deliberately accepts no
// code, loops, branches or arbitrary object fields.
import { dartIntakeAngle } from './darts.js';
const clone = value => JSON.parse(JSON.stringify(value));
const name = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value);
const formula = value => typeof value === 'string' && value.length > 0 && value.length <= 160 && /^[A-Za-z0-9_+\-*/().\s]+$/.test(value);
const point = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const fail = code => { throw new Error(code); };

function evaluate(source, lookup) {
    const tokens = String(source).match(/[A-Za-z_][A-Za-z0-9_]*|\d+\.?\d*|\.\d+|[()+\-*/]/g) || [];
    if (!tokens.length || tokens.join('') !== String(source).replace(/\s/g, '')) fail('programFormula');
    let at = 0;
    const peek = () => tokens[at]; const next = () => tokens[at++];
    const atom = () => {
        const token = next();
        if (token === '(') { const value = expression(); if (next() !== ')') fail('programFormula'); return value; }
        if (/^[0-9.]/.test(token || '')) return Number(token);
        const value = lookup(token); if (!Number.isFinite(value)) fail('programFormula'); return value;
    };
    const unary = () => { if (peek() === '-' || peek() === '+') return next() === '-' ? -unary() : unary(); return atom(); };
    const term = () => { let value = unary(); while (peek() === '*' || peek() === '/') { const op = next(); const right = unary(); if (op === '/' && right === 0) fail('programFormula'); value = op === '*' ? value * right : value / right; } return value; };
    const expression = () => { let value = term(); while (peek() === '+' || peek() === '-') value = next() === '+' ? value + term() : value - term(); return value; };
    const result = expression(); if (at !== tokens.length || !Number.isFinite(result) || Math.abs(result) > 10000) fail('programFormula'); return result;
}

export function validatePatternProgram(program) {
  const rolesByFamily={
    'woven-a-line-skirt':['skirt-front','skirt-back','waistband'],
    'woven-basic-bodice':['bodice-front','bodice-back'],
    'woven-basic-dress':['bodice-front','bodice-back','skirt-front','skirt-back'],
    'woven-basic-trousers':['trouser-front','trouser-back','waistband'],
    'woven-basic-shirt':['bodice-front','bodice-back','sleeve','collar-stand','collar'],
    'woven-modest-abaya':['bodice-front','bodice-back','sleeve','cuff'],
  };
  if (!program || program.version !== 1 || Object.keys(program).some(key => !['version','family','operations'].includes(key)) || !Object.hasOwn(rolesByFamily,program.family) || !Array.isArray(program.operations) || program.operations.length < 1 || program.operations.length > 60) fail('programInvalid');
  const known = new Set(['waist','hips','chest','height','inseam']); const points = new Set(); const pieces = new Set();
  for (const op of program.operations) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) fail('programInvalid');
    if (op.op === 'defineVariable') {
      if (Object.keys(op).some(key => !['op','name','formula'].includes(key)) || !name(op.name) || !formula(op.formula) || known.has(op.name)) fail('programInvalid');
      known.add(op.name);
    } else if (op.op === 'placePoint') {
      if (Object.keys(op).some(key => !['op','name','x','y'].includes(key)) || !name(op.name) || !formula(op.x) || !formula(op.y) || known.has(op.name)) fail('programInvalid');
      known.add(op.name); points.add(op.name);
    } else if (op.op === 'lineBetween') {
      if (Object.keys(op).some(key => !['op','name','from','to'].includes(key)) || !name(op.name) || !name(op.from) || !name(op.to) || !points.has(op.from) || !points.has(op.to) || op.from === op.to || known.has(op.name)) fail('programInvalid');
      known.add(op.name);
    } else if (op.op === 'promotePiece') {
      if (Object.keys(op).some(key => !['op','id','name','nameAr','pointLoop','grain'].includes(key)) || !name(op.id) || typeof op.name !== 'string' || !op.name.trim() || op.name.length > 120 || typeof op.nameAr !== 'string' || !op.nameAr.trim() || op.nameAr.length > 120 || !Array.isArray(op.pointLoop) || op.pointLoop.length < 3 || op.pointLoop.length > 20 || new Set(op.pointLoop).size !== op.pointLoop.length || !op.pointLoop.every(p => name(p) && points.has(p)) || !Array.isArray(op.grain) || op.grain.length !== 2 || !op.grain.every(p => name(p) && points.has(p)) || pieces.has(op.id)) fail('programInvalid');
      pieces.add(op.id);
    } else if (op.op === 'setPieceRole') {
      if (Object.keys(op).some(key => !['op','piece','role','cutOnFold','quantity'].includes(key)) || !pieces.has(op.piece) || !rolesByFamily[program.family].includes(op.role) || typeof op.cutOnFold !== 'boolean' || !Number.isInteger(op.quantity) || op.quantity < 1 || op.quantity > 4) fail('programInvalid');
    } else if (op.op === 'setPieceConstruction') {
      if (Object.keys(op).some(key => !['op','piece','notchPoints','edges'].includes(key)) || !pieces.has(op.piece) || !Array.isArray(op.notchPoints) || !op.notchPoints.every(pointName => name(pointName) && points.has(pointName)) || !Array.isArray(op.edges) || !op.edges.every(edge => edge && typeof edge === 'object' && Object.keys(edge).every(key => ['from','to','seamId'].includes(key)) && name(edge.from) && name(edge.to) && points.has(edge.from) && points.has(edge.to) && edge.from !== edge.to && typeof edge.seamId === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(edge.seamId))) fail('programInvalid');
    } else if (op.op === 'addDart') {
      if (Object.keys(op).some(key => !['op','piece','apex','legA','legC'].includes(key)) || Object.keys(op).length !== 5 || !pieces.has(op.piece) || ![op.apex,op.legA,op.legC].every(p => name(p) && points.has(p)) || new Set([op.apex,op.legA,op.legC]).size !== 3) fail('programInvalid');
    } else if (op.op === 'addCurve') {
      if (Object.keys(op).some(key => !['op','piece','from','to','c1','c2'].includes(key)) || Object.keys(op).length !== 6 || !pieces.has(op.piece) || ![op.from,op.to,op.c1,op.c2].every(p => name(p) && points.has(p)) || op.from === op.to) fail('programInvalid');
    } else fail('programInvalid');
  }
  return true;
}

export function executePatternProgram(program, measurements) {
  validatePatternProgram(program);
  const required = (program.family === 'woven-basic-bodice' || program.family === 'woven-basic-shirt')
    ? ['chest', 'waist']
    : program.family === 'woven-a-line-skirt'
      ? ['waist', 'hips']
      : program.family === 'woven-basic-trousers'
        ? ['waist', 'hips', 'inseam']
        : program.family === 'woven-modest-abaya'
          ? ['chest', 'hips']
          : ['waist', 'hips', 'chest'];
  if (!measurements || !required.every(key => Number.isFinite(measurements[key]) && measurements[key] > 20 && measurements[key] < 200)) fail('programMeasurements');
  const values = Object.assign(Object.create(null), measurements), points = Object.create(null), lines = [], pieces = [];
  for (const op of program.operations) {
    if (op.op === 'defineVariable') values[op.name] = evaluate(op.formula, key => values[key]);
    else if (op.op === 'placePoint') points[op.name] = [evaluate(op.x, key => values[key]), evaluate(op.y, key => values[key])];
    else if (op.op === 'lineBetween') lines.push({name:op.name,from:op.from,to:op.to});
    else if (op.op === 'promotePiece') {
      const outline = op.pointLoop.map(key => points[key]); const grain = op.grain.map(key => points[key]);
      if (outline.some(value => !point(value)) || grain.some(value => !point(value))) fail('programInvalid');
      pieces.push({ key:op.id, name:{en:op.name,ar:op.nameAr}, outline:clone(outline), grain:clone(grain), darts:[], notches:[], curves:[], visible:true, locked:false, _pointIndex:Object.fromEntries(op.pointLoop.map((pointName,index)=>[pointName,index])) });
    } else {
      const piece = pieces.find(item => item.key === op.piece); if (!piece) fail('programInvalid');
      if (op.op === 'setPieceRole') { piece.role = op.role; piece.cutOnFold = op.cutOnFold; piece.quantity = op.quantity; }
      else if (op.op === 'addDart') {
        const dartPts = [points[op.apex], points[op.legA], points[op.legC]];
        if (!dartPts.every(point)) fail('programInvalid');
        const intake = dartIntakeAngle(dartPts);
        if (!(intake > 0.005 && intake < Math.PI * 0.75)) fail('programInvalid');
        piece.darts.push(dartPts.map(pt => clone(pt)));
      } else if (op.op === 'addCurve') {
        const fromIdx = piece._pointIndex?.[op.from];
        const toIdx = piece._pointIndex?.[op.to];
        const c1 = points[op.c1];
        const c2 = points[op.c2];
        if (!Number.isInteger(fromIdx) || !Number.isInteger(toIdx) || (fromIdx + 1) % piece.outline.length !== toIdx || !point(c1) || !point(c2)) fail('programInvalid');
        piece.curves.push({ fromIdx, toIdx, c1: clone(c1), c2: clone(c2) });
      } else {
        piece.notches=op.notchPoints.map(pointName=>clone(points[pointName]));
        piece.edges=op.edges.map(edge=>({fromIdx:piece._pointIndex[edge.from],toIdx:piece._pointIndex[edge.to],seamId:edge.seamId}));
      }
    }
  }
  if (!pieces.length || pieces.some(piece => !piece.role)) fail('programInvalid');
  pieces.forEach(piece => delete piece._pointIndex);
  return { pieces, points: clone(points), lines: clone(lines), variables: Object.fromEntries(Object.entries(values).filter(([key]) => !Object.hasOwn(measurements, key))) };
}

export function createWovenALineSkirtProgram(length) {
    const skirtLength = ({ short: 45, regular: 60, long: 85 })[length]; if (!skirtLength) fail('programInvalid');
    return {
        version: 1, family: 'woven-a-line-skirt', operations: [
            { op: 'defineVariable', name: 'waistQuarter', formula: 'waist/4+1' }, { op: 'defineVariable', name: 'hipQuarter', formula: 'hips/4+2.5' },
            { op: 'defineVariable', name: 'hemQuarter', formula: 'hipQuarter+8' }, { op: 'defineVariable', name: 'skirtLength', formula: String(skirtLength) }, { op: 'defineVariable', name: 'waistbandHeight', formula: '4' },
            { op: 'placePoint', name: 'frontFoldWaist', x: '0', y: '0' }, { op: 'placePoint', name: 'frontSideWaist', x: 'waistQuarter', y: '0' }, { op: 'placePoint', name: 'frontSideNotch', x: 'waistQuarter+(hemQuarter-waistQuarter)/2', y: 'skirtLength/2' }, { op: 'placePoint', name: 'frontSideHem', x: 'hemQuarter', y: 'skirtLength' }, { op: 'placePoint', name: 'frontFoldHem', x: '0', y: 'skirtLength' }, { op: 'placePoint', name: 'frontGrainTop', x: 'waistQuarter/2', y: '5' }, { op: 'placePoint', name: 'frontGrainBottom', x: 'waistQuarter/2', y: 'skirtLength-5' },
            { op: 'lineBetween', name: 'frontSideSeam', from: 'frontSideWaist', to: 'frontSideHem' }, { op: 'promotePiece', id: 'front', name: 'A-line skirt front', nameAr: 'أمام تنورة بقصة A', pointLoop: ['frontFoldWaist', 'frontSideWaist', 'frontSideNotch', 'frontSideHem', 'frontFoldHem'], grain: ['frontGrainTop', 'frontGrainBottom'] }, { op: 'setPieceRole', piece: 'front', role: 'skirt-front', cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: 'front', notchPoints: ['frontSideNotch'], edges: [{ from: 'frontSideWaist', to: 'frontSideHem', seamId: 'skirt-side' }] },
            { op: 'placePoint', name: 'backFoldWaist', x: '0', y: 'skirtLength+12' }, { op: 'placePoint', name: 'backSideWaist', x: 'waistQuarter', y: 'skirtLength+12' }, { op: 'placePoint', name: 'backSideNotch', x: 'waistQuarter+(hemQuarter-waistQuarter)/2', y: 'skirtLength*1.5+12' }, { op: 'placePoint', name: 'backSideHem', x: 'hemQuarter', y: 'skirtLength*2+12' }, { op: 'placePoint', name: 'backFoldHem', x: '0', y: 'skirtLength*2+12' }, { op: 'placePoint', name: 'backGrainTop', x: 'waistQuarter/2', y: 'skirtLength+17' }, { op: 'placePoint', name: 'backGrainBottom', x: 'waistQuarter/2', y: 'skirtLength*2+7' },
            { op: 'lineBetween', name: 'backSideSeam', from: 'backSideWaist', to: 'backSideHem' }, { op: 'promotePiece', id: 'back', name: 'A-line skirt back', nameAr: 'خلف تنورة بقصة A', pointLoop: ['backFoldWaist', 'backSideWaist', 'backSideNotch', 'backSideHem', 'backFoldHem'], grain: ['backGrainTop', 'backGrainBottom'] }, { op: 'setPieceRole', piece: 'back', role: 'skirt-back', cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: 'back', notchPoints: ['backSideNotch'], edges: [{ from: 'backSideWaist', to: 'backSideHem', seamId: 'skirt-side' }] },
            { op: 'placePoint', name: 'bandLeft', x: 'hemQuarter+12', y: '0' }, { op: 'placePoint', name: 'bandRight', x: 'hemQuarter+12+waist/2+2', y: '0' }, { op: 'placePoint', name: 'bandBottomRight', x: 'hemQuarter+12+waist/2+2', y: 'waistbandHeight' }, { op: 'placePoint', name: 'bandBottomLeft', x: 'hemQuarter+12', y: 'waistbandHeight' }, { op: 'placePoint', name: 'bandGrainTop', x: 'hemQuarter+15', y: 'waistbandHeight/2' }, { op: 'placePoint', name: 'bandGrainBottom', x: 'hemQuarter+12+waist/2-1', y: 'waistbandHeight/2' },
            { op: 'promotePiece', id: 'waistband', name: 'Waistband', nameAr: 'حزام الخصر', pointLoop: ['bandLeft', 'bandRight', 'bandBottomRight', 'bandBottomLeft'], grain: ['bandGrainTop', 'bandGrainBottom'] }, { op: 'setPieceRole', piece: 'waistband', role: 'waistband', cutOnFold: false, quantity: 2 },
        ]
    };
}

export function createWovenBasicBodiceProgram(options = {}) {
    const darts = options?.darts ?? 'none';
    if (!['none', 'waist'].includes(darts)) fail('programInvalid');
    if (darts === 'none') {
        return {
            version: 1, family: 'woven-basic-bodice', operations: [
                { op: 'defineVariable', name: 'chestQuarter', formula: 'chest/4+2' }, { op: 'defineVariable', name: 'waistQuarter', formula: 'waist/4+2' }, { op: 'defineVariable', name: 'bodiceLength', formula: '42' },
                { op: 'placePoint', name: 'frontNeck', x: '0', y: '8' }, { op: 'placePoint', name: 'frontShoulder', x: '3', y: '0' }, { op: 'placePoint', name: 'frontArmhole', x: 'chestQuarter-3', y: '0' }, { op: 'placePoint', name: 'frontUnderarm', x: 'chestQuarter', y: '12' }, { op: 'placePoint', name: 'frontSideWaist', x: 'waistQuarter', y: 'bodiceLength' }, { op: 'placePoint', name: 'frontFoldWaist', x: '0', y: 'bodiceLength' }, { op: 'placePoint', name: 'frontGrainTop', x: 'waistQuarter/2', y: '12' }, { op: 'placePoint', name: 'frontGrainBottom', x: 'waistQuarter/2', y: 'bodiceLength-5' },
                { op: 'promotePiece', id: 'front', name: 'Basic woven bodice front', nameAr: 'أمام صدّار منسوج أساسي', pointLoop: ['frontNeck', 'frontShoulder', 'frontArmhole', 'frontUnderarm', 'frontSideWaist', 'frontFoldWaist'], grain: ['frontGrainTop', 'frontGrainBottom'] }, { op: 'setPieceRole', piece: 'front', role: 'bodice-front', cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: 'front', notchPoints: ['frontUnderarm'], edges: [{ from: 'frontUnderarm', to: 'frontSideWaist', seamId: 'bodice-side' }] },
                { op: 'placePoint', name: 'backNeck', x: '0', y: '55' }, { op: 'placePoint', name: 'backShoulder', x: '3', y: '55' }, { op: 'placePoint', name: 'backArmhole', x: 'chestQuarter-3', y: '55' }, { op: 'placePoint', name: 'backUnderarm', x: 'chestQuarter', y: '67' }, { op: 'placePoint', name: 'backSideWaist', x: 'waistQuarter', y: 'bodiceLength+55' }, { op: 'placePoint', name: 'backFoldWaist', x: '0', y: 'bodiceLength+55' }, { op: 'placePoint', name: 'backGrainTop', x: 'waistQuarter/2', y: '67' }, { op: 'placePoint', name: 'backGrainBottom', x: 'waistQuarter/2', y: 'bodiceLength+50' },
                { op: 'promotePiece', id: 'back', name: 'Basic woven bodice back', nameAr: 'خلف صدّار منسوج أساسي', pointLoop: ['backNeck', 'backShoulder', 'backArmhole', 'backUnderarm', 'backSideWaist', 'backFoldWaist'], grain: ['backGrainTop', 'backGrainBottom'] }, { op: 'setPieceRole', piece: 'back', role: 'bodice-back', cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: 'back', notchPoints: ['backUnderarm'], edges: [{ from: 'backUnderarm', to: 'backSideWaist', seamId: 'bodice-side' }] },
            ]
        };
    }
    return {
        version: 1, family: 'woven-basic-bodice', operations: [
            { op: 'defineVariable', name: 'chestQuarter', formula: 'chest/4+2' }, { op: 'defineVariable', name: 'waistQuarter', formula: 'waist/4+4.4' }, { op: 'defineVariable', name: 'bodiceLength', formula: '42' }, { op: 'defineVariable', name: 'dartHalf', formula: '1.2' },
            { op: 'placePoint', name: 'frontNeck', x: '0', y: '8' }, { op: 'placePoint', name: 'frontShoulder', x: '3', y: '0' }, { op: 'placePoint', name: 'frontArmhole', x: 'chestQuarter-3', y: '0' }, { op: 'placePoint', name: 'frontUnderarm', x: 'chestQuarter', y: '12' }, { op: 'placePoint', name: 'frontSideWaist', x: 'waistQuarter', y: 'bodiceLength' }, { op: 'placePoint', name: 'frontFoldWaist', x: '0', y: 'bodiceLength' }, { op: 'placePoint', name: 'frontGrainTop', x: 'waistQuarter*0.22', y: '12' }, { op: 'placePoint', name: 'frontGrainBottom', x: 'waistQuarter*0.22', y: 'bodiceLength-5' },
            { op: 'placePoint', name: 'frontDartApex', x: 'waistQuarter*0.46', y: '24' }, { op: 'placePoint', name: 'frontDartL', x: 'waistQuarter*0.46-dartHalf', y: 'bodiceLength' }, { op: 'placePoint', name: 'frontDartR', x: 'waistQuarter*0.46+dartHalf', y: 'bodiceLength' },
            { op: 'promotePiece', id: 'front', name: 'Basic woven bodice front', nameAr: 'أمام صدّار منسوج أساسي', pointLoop: ['frontNeck', 'frontShoulder', 'frontArmhole', 'frontUnderarm', 'frontSideWaist', 'frontFoldWaist'], grain: ['frontGrainTop', 'frontGrainBottom'] }, { op: 'setPieceRole', piece: 'front', role: 'bodice-front', cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: 'front', notchPoints: ['frontUnderarm'], edges: [{ from: 'frontUnderarm', to: 'frontSideWaist', seamId: 'bodice-side' }] }, { op: 'addDart', piece: 'front', apex: 'frontDartApex', legA: 'frontDartL', legC: 'frontDartR' },
            { op: 'placePoint', name: 'backNeck', x: '0', y: '55' }, { op: 'placePoint', name: 'backShoulder', x: '3', y: '55' }, { op: 'placePoint', name: 'backArmhole', x: 'chestQuarter-3', y: '55' }, { op: 'placePoint', name: 'backUnderarm', x: 'chestQuarter', y: '67' }, { op: 'placePoint', name: 'backSideWaist', x: 'waistQuarter', y: 'bodiceLength+55' }, { op: 'placePoint', name: 'backFoldWaist', x: '0', y: 'bodiceLength+55' }, { op: 'placePoint', name: 'backGrainTop', x: 'waistQuarter*0.22', y: '67' }, { op: 'placePoint', name: 'backGrainBottom', x: 'waistQuarter*0.22', y: 'bodiceLength+50' },
            { op: 'placePoint', name: 'backDartApex', x: 'waistQuarter*0.46', y: '77' }, { op: 'placePoint', name: 'backDartL', x: 'waistQuarter*0.46-dartHalf', y: 'bodiceLength+55' }, { op: 'placePoint', name: 'backDartR', x: 'waistQuarter*0.46+dartHalf', y: 'bodiceLength+55' },
            { op: 'promotePiece', id: 'back', name: 'Basic woven bodice back', nameAr: 'خلف صدّار منسوج أساسي', pointLoop: ['backNeck', 'backShoulder', 'backArmhole', 'backUnderarm', 'backSideWaist', 'backFoldWaist'], grain: ['backGrainTop', 'backGrainBottom'] }, { op: 'setPieceRole', piece: 'back', role: 'bodice-back', cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: 'back', notchPoints: ['backUnderarm'], edges: [{ from: 'backUnderarm', to: 'backSideWaist', seamId: 'bodice-side' }] }, { op: 'addDart', piece: 'back', apex: 'backDartApex', legA: 'backDartL', legC: 'backDartR' },
        ]
    };
}

export function createWovenBasicDressProgram(length) {
    const skirtLength = ({ short: 45, regular: 60, long: 85 })[length]; if (!skirtLength) fail('programInvalid');
    const panel = (id, role, name, nameAr, prefix, y, top, bottom, sideSeam) => [
        { op: 'placePoint', name: `${prefix}Neck`, x: '0', y: String(y) }, { op: 'placePoint', name: `${prefix}Shoulder`, x: '3', y: String(y) }, { op: 'placePoint', name: `${prefix}Armhole`, x: 'chestQuarter-3', y: String(y) }, { op: 'placePoint', name: `${prefix}Underarm`, x: 'chestQuarter', y: String(y + 12) }, { op: 'placePoint', name: `${prefix}SideWaist`, x: 'waistQuarter', y: String(y + 42) }, { op: 'placePoint', name: `${prefix}FoldWaist`, x: '0', y: String(y + 42) }, { op: 'placePoint', name: `${prefix}GrainTop`, x: 'waistQuarter/2', y: String(y + 12) }, { op: 'placePoint', name: `${prefix}GrainBottom`, x: 'waistQuarter/2', y: String(y + 37) },
        { op: 'promotePiece', id, name, nameAr, pointLoop: [`${prefix}Neck`, `${prefix}Shoulder`, `${prefix}Armhole`, `${prefix}Underarm`, `${prefix}SideWaist`, `${prefix}FoldWaist`], grain: [`${prefix}GrainTop`, `${prefix}GrainBottom`] }, { op: 'setPieceRole', piece: id, role, cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: id, notchPoints: [`${prefix}Underarm`], edges: [{ from: `${prefix}Underarm`, to: `${prefix}SideWaist`, seamId: sideSeam }] },
    ];
    const skirt = (id, role, name, nameAr, prefix, y, sideSeam) => [
        { op: 'placePoint', name: `${prefix}FoldWaist`, x: '0', y: String(y) }, { op: 'placePoint', name: `${prefix}SideWaist`, x: 'waistQuarter', y: String(y) }, { op: 'placePoint', name: `${prefix}SideNotch`, x: 'waistQuarter+(hemQuarter-waistQuarter)/2', y: `${y}+skirtLength/2` }, { op: 'placePoint', name: `${prefix}SideHem`, x: 'hemQuarter', y: `${y}+skirtLength` }, { op: 'placePoint', name: `${prefix}FoldHem`, x: '0', y: `${y}+skirtLength` }, { op: 'placePoint', name: `${prefix}GrainTop`, x: 'waistQuarter/2', y: `${y}+5` }, { op: 'placePoint', name: `${prefix}GrainBottom`, x: 'waistQuarter/2', y: `${y}+skirtLength-5` },
        { op: 'promotePiece', id, name, nameAr, pointLoop: [`${prefix}FoldWaist`, `${prefix}SideWaist`, `${prefix}SideNotch`, `${prefix}SideHem`, `${prefix}FoldHem`], grain: [`${prefix}GrainTop`, `${prefix}GrainBottom`] }, { op: 'setPieceRole', piece: id, role, cutOnFold: true, quantity: 1 }, { op: 'setPieceConstruction', piece: id, notchPoints: [`${prefix}SideNotch`], edges: [{ from: `${prefix}SideWaist`, to: `${prefix}SideHem`, seamId: sideSeam }] },
    ];
    return {
        version: 1, family: 'woven-basic-dress', operations: [
            { op: 'defineVariable', name: 'chestQuarter', formula: 'chest/4+2' }, { op: 'defineVariable', name: 'waistQuarter', formula: 'waist/4+2' }, { op: 'defineVariable', name: 'hemQuarter', formula: 'hips/4+10' }, { op: 'defineVariable', name: 'skirtLength', formula: String(skirtLength) },
            ...panel('bodiceFront', 'bodice-front', 'Basic woven dress bodice front', 'أمام صدّار فستان منسوج أساسي', 'bf', 0, 0, 0, 'dress-bodice-side'), ...panel('bodiceBack', 'bodice-back', 'Basic woven dress bodice back', 'خلف صدّار فستان منسوج أساسي', 'bb', 55, 0, 0, 'dress-bodice-side'),
            ...skirt('skirtFront', 'skirt-front', 'Basic woven dress skirt front', 'أمام تنورة فستان منسوج أساسي', 'sf', 110, 'dress-skirt-side'), ...skirt('skirtBack', 'skirt-back', 'Basic woven dress skirt back', 'خلف تنورة فستان منسوج أساسي', 'sb', 110 + skirtLength + 15, 'dress-skirt-side'),
        ]
    };
}

export function createWovenBasicTrousersProgram(length = 'regular') {
    const legFormula = ({ short: 'inseam*0.78', regular: 'inseam', long: 'inseam+6' })[length];
    if (!legFormula) fail('programInvalid');
    return {
        version: 1,
        family: 'woven-basic-trousers',
        operations: [
            { op: 'defineVariable', name: 'waistQ', formula: 'waist/4+1' },
            { op: 'defineVariable', name: 'hipQ', formula: 'hips/4+2' },
            { op: 'defineVariable', name: 'hemHalf', formula: 'hipQ*0.62' },
            { op: 'defineVariable', name: 'rise', formula: 'hips/4+3' },
            { op: 'defineVariable', name: 'legLen', formula: legFormula },
            { op: 'defineVariable', name: 'crotchFront', formula: 'hips/20+1' },
            { op: 'defineVariable', name: 'xBack', formula: 'crotchFront+hipQ+14' },

            { op: 'placePoint', name: 'fOutWaist', x: 'crotchFront+waistQ', y: '0' },
            { op: 'placePoint', name: 'fOutHip', x: 'crotchFront+hipQ', y: 'rise' },
            { op: 'placePoint', name: 'fOutKnee', x: 'crotchFront+(hipQ+hemHalf)/2', y: 'rise+legLen/2' },
            { op: 'placePoint', name: 'fOutHem', x: 'crotchFront+hemHalf', y: 'rise+legLen' },
            { op: 'placePoint', name: 'fInHem', x: 'crotchFront', y: 'rise+legLen' },
            { op: 'placePoint', name: 'fInKnee', x: 'crotchFront/2', y: 'rise+legLen/2' },
            { op: 'placePoint', name: 'fCrotch', x: '0', y: 'rise' },
            { op: 'placePoint', name: 'fCfHip', x: 'crotchFront', y: 'rise*0.72' },
            { op: 'placePoint', name: 'fCfWaist', x: 'crotchFront', y: '0' },
            { op: 'placePoint', name: 'fGrainTop', x: 'crotchFront+hemHalf/2', y: 'rise+4' },
            { op: 'placePoint', name: 'fGrainBottom', x: 'crotchFront+hemHalf/2', y: 'rise+legLen-4' },
            { op: 'lineBetween', name: 'frontOutseam', from: 'fOutWaist', to: 'fOutHem' },
            { op: 'lineBetween', name: 'frontInseam', from: 'fInHem', to: 'fCrotch' },
            {
                op: 'promotePiece',
                id: 'front',
                name: 'Basic woven trouser front leg',
                nameAr: 'الساق الأمامية لبنطلون منسوج أساسي',
                pointLoop: ['fOutWaist', 'fOutHip', 'fOutKnee', 'fOutHem', 'fInHem', 'fInKnee', 'fCrotch', 'fCfHip', 'fCfWaist'],
                grain: ['fGrainTop', 'fGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'front', role: 'trouser-front', cutOnFold: false, quantity: 2 },
            {
                op: 'setPieceConstruction',
                piece: 'front',
                notchPoints: ['fOutKnee', 'fInKnee'],
                edges: [
                    { from: 'fOutWaist', to: 'fOutHem', seamId: 'trouser-outseam' },
                    { from: 'fInHem', to: 'fCrotch', seamId: 'trouser-inseam' },
                ],
            },

            { op: 'placePoint', name: 'bOutWaist', x: 'xBack+crotchFront+waistQ+2', y: '0' },
            { op: 'placePoint', name: 'bOutHip', x: 'xBack+crotchFront+hipQ+2', y: 'rise' },
            { op: 'placePoint', name: 'bOutKnee', x: 'xBack+crotchFront+2+(hipQ+hemHalf)/2', y: 'rise+legLen/2' },
            { op: 'placePoint', name: 'bOutHem', x: 'xBack+crotchFront+hemHalf+2', y: 'rise+legLen' },
            { op: 'placePoint', name: 'bInHem', x: 'xBack+crotchFront', y: 'rise+legLen' },
            { op: 'placePoint', name: 'bInKnee', x: 'xBack+crotchFront/2', y: 'rise+legLen/2' },
            { op: 'placePoint', name: 'bCrotch', x: 'xBack', y: 'rise' },
            { op: 'placePoint', name: 'bCbHip', x: 'xBack+crotchFront', y: 'rise*0.68' },
            { op: 'placePoint', name: 'bCbWaist', x: 'xBack+crotchFront+0.5', y: '-2' },
            { op: 'placePoint', name: 'bGrainTop', x: 'xBack+crotchFront+1+hemHalf/2', y: 'rise+4' },
            { op: 'placePoint', name: 'bGrainBottom', x: 'xBack+crotchFront+1+hemHalf/2', y: 'rise+legLen-4' },
            { op: 'lineBetween', name: 'backOutseam', from: 'bOutWaist', to: 'bOutHem' },
            { op: 'lineBetween', name: 'backInseam', from: 'bInHem', to: 'bCrotch' },
            {
                op: 'promotePiece',
                id: 'back',
                name: 'Basic woven trouser back leg',
                nameAr: 'الساق الخلفية لبنطلون منسوج أساسي',
                pointLoop: ['bOutWaist', 'bOutHip', 'bOutKnee', 'bOutHem', 'bInHem', 'bInKnee', 'bCrotch', 'bCbHip', 'bCbWaist'],
                grain: ['bGrainTop', 'bGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'back', role: 'trouser-back', cutOnFold: false, quantity: 2 },
            {
                op: 'setPieceConstruction',
                piece: 'back',
                notchPoints: ['bOutKnee', 'bInKnee'],
                edges: [
                    { from: 'bOutWaist', to: 'bOutHem', seamId: 'trouser-outseam' },
                    { from: 'bInHem', to: 'bCrotch', seamId: 'trouser-inseam' },
                ],
            },

            { op: 'placePoint', name: 'wbTL', x: '0', y: 'rise+legLen+14' },
            { op: 'placePoint', name: 'wbTR', x: 'waist/2+2', y: 'rise+legLen+14' },
            { op: 'placePoint', name: 'wbBR', x: 'waist/2+2', y: 'rise+legLen+18' },
            { op: 'placePoint', name: 'wbBL', x: '0', y: 'rise+legLen+18' },
            { op: 'placePoint', name: 'wbGrainL', x: '3', y: 'rise+legLen+16' },
            { op: 'placePoint', name: 'wbGrainR', x: 'waist/2-1', y: 'rise+legLen+16' },
            {
                op: 'promotePiece',
                id: 'waistband',
                name: 'Waistband',
                nameAr: 'حزام الخصر',
                pointLoop: ['wbTL', 'wbTR', 'wbBR', 'wbBL'],
                grain: ['wbGrainL', 'wbGrainR'],
            },
            { op: 'setPieceRole', piece: 'waistband', role: 'waistband', cutOnFold: false, quantity: 2 },
        ],
    };
}

export function createWovenBasicShirtProgram(length = 'regular', sleeve = 'long') {
    const shirtLen = ({ short: 56, regular: 64, long: 74 })[length];
    const sleeveLen = ({ short: 24, long: 58 })[sleeve];
    if (!shirtLen || !sleeveLen) fail('programInvalid');
    return {
        version: 1,
        family: 'woven-basic-shirt',
        operations: [
            { op: 'defineVariable', name: 'chestQuarter', formula: 'chest/4+2.5' },
            { op: 'defineVariable', name: 'hemQuarter', formula: 'waist/4+3.5' },
            { op: 'defineVariable', name: 'shirtLen', formula: String(shirtLen) },
            { op: 'defineVariable', name: 'armDepth', formula: '18' },
            { op: 'defineVariable', name: 'sleeveLen', formula: String(sleeveLen) },
            { op: 'defineVariable', name: 'sleeveHalf', formula: 'chestQuarter*0.68' },
            { op: 'defineVariable', name: 'neckFull', formula: 'chest*0.36+6' },

            { op: 'placePoint', name: 'frontNeck', x: '0', y: '7' },
            { op: 'placePoint', name: 'frontHps', x: 'chestQuarter*0.32', y: '0' },
            { op: 'placePoint', name: 'frontShoulderTip', x: 'chestQuarter-2.5', y: '2.5' },
            { op: 'placePoint', name: 'frontUnderarm', x: 'chestQuarter', y: 'armDepth' },
            { op: 'placePoint', name: 'frontSideHem', x: 'hemQuarter', y: 'shirtLen' },
            { op: 'placePoint', name: 'frontFoldHem', x: '0', y: 'shirtLen' },
            { op: 'placePoint', name: 'frontGrainTop', x: 'chestQuarter*0.45', y: '11' },
            { op: 'placePoint', name: 'frontGrainBottom', x: 'chestQuarter*0.45', y: 'shirtLen-6' },
            {
                op: 'promotePiece',
                id: 'front',
                name: 'Basic woven shirt front',
                nameAr: 'أمام قميص منسوج أساسي',
                pointLoop: ['frontNeck', 'frontHps', 'frontShoulderTip', 'frontUnderarm', 'frontSideHem', 'frontFoldHem'],
                grain: ['frontGrainTop', 'frontGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'front', role: 'bodice-front', cutOnFold: true, quantity: 1 },
            {
                op: 'setPieceConstruction',
                piece: 'front',
                notchPoints: ['frontUnderarm'],
                edges: [
                    { from: 'frontHps', to: 'frontShoulderTip', seamId: 'shirt-shoulder' },
                    { from: 'frontUnderarm', to: 'frontSideHem', seamId: 'shirt-side' },
                ],
            },

            { op: 'placePoint', name: 'backNeck', x: '0', y: 'shirtLen+16.5' },
            { op: 'placePoint', name: 'backHps', x: 'chestQuarter*0.32', y: 'shirtLen+14' },
            { op: 'placePoint', name: 'backShoulderTip', x: 'chestQuarter-2.5', y: 'shirtLen+16.5' },
            { op: 'placePoint', name: 'backUnderarm', x: 'chestQuarter', y: 'shirtLen+14+armDepth' },
            { op: 'placePoint', name: 'backSideHem', x: 'hemQuarter', y: 'shirtLen*2+14' },
            { op: 'placePoint', name: 'backFoldHem', x: '0', y: 'shirtLen*2+14' },
            { op: 'placePoint', name: 'backGrainTop', x: 'chestQuarter*0.45', y: 'shirtLen+24' },
            { op: 'placePoint', name: 'backGrainBottom', x: 'chestQuarter*0.45', y: 'shirtLen*2+8' },
            {
                op: 'promotePiece',
                id: 'back',
                name: 'Basic woven shirt back',
                nameAr: 'خلف قميص منسوج أساسي',
                pointLoop: ['backNeck', 'backHps', 'backShoulderTip', 'backUnderarm', 'backSideHem', 'backFoldHem'],
                grain: ['backGrainTop', 'backGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'back', role: 'bodice-back', cutOnFold: true, quantity: 1 },
            {
                op: 'setPieceConstruction',
                piece: 'back',
                notchPoints: ['backUnderarm'],
                edges: [
                    { from: 'backHps', to: 'backShoulderTip', seamId: 'shirt-shoulder' },
                    { from: 'backUnderarm', to: 'backSideHem', seamId: 'shirt-side' },
                ],
            },

            { op: 'placePoint', name: 'slvCrown', x: 'chestQuarter+16+sleeveHalf', y: '0' },
            { op: 'placePoint', name: 'slvBicepR', x: 'chestQuarter+16+sleeveHalf*2', y: '11.5' },
            { op: 'placePoint', name: 'slvWristR', x: 'chestQuarter+16+sleeveHalf+chestQuarter*0.48', y: 'sleeveLen' },
            { op: 'placePoint', name: 'slvWristL', x: 'chestQuarter+16+sleeveHalf-chestQuarter*0.48', y: 'sleeveLen' },
            { op: 'placePoint', name: 'slvBicepL', x: 'chestQuarter+16', y: '11.5' },
            { op: 'placePoint', name: 'slvGrainTop', x: 'chestQuarter+16+sleeveHalf', y: '13.5' },
            { op: 'placePoint', name: 'slvGrainBottom', x: 'chestQuarter+16+sleeveHalf', y: 'sleeveLen-3' },
            {
                op: 'promotePiece',
                id: 'sleeve',
                name: 'Shirt sleeve',
                nameAr: 'كم القميص',
                pointLoop: ['slvCrown', 'slvBicepR', 'slvWristR', 'slvWristL', 'slvBicepL'],
                grain: ['slvGrainTop', 'slvGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'sleeve', role: 'sleeve', cutOnFold: false, quantity: 2 },
            { op: 'setPieceConstruction', piece: 'sleeve', notchPoints: ['slvCrown'], edges: [] },

            { op: 'placePoint', name: 'standTopL', x: 'chestQuarter+16', y: 'shirtLen+14' },
            { op: 'placePoint', name: 'standTopR', x: 'chestQuarter+16+neckFull', y: 'shirtLen+14' },
            { op: 'placePoint', name: 'standBotR', x: 'chestQuarter+17.5+neckFull', y: 'shirtLen+17.2' },
            { op: 'placePoint', name: 'standBotL', x: 'chestQuarter+14.5', y: 'shirtLen+17.2' },
            { op: 'placePoint', name: 'standGrainL', x: 'chestQuarter+19', y: 'shirtLen+15.6' },
            { op: 'placePoint', name: 'standGrainR', x: 'chestQuarter+13+neckFull', y: 'shirtLen+15.6' },
            {
                op: 'promotePiece',
                id: 'collar_stand',
                name: 'Collar stand',
                nameAr: 'قاعدة الياقة',
                pointLoop: ['standTopL', 'standTopR', 'standBotR', 'standBotL'],
                grain: ['standGrainL', 'standGrainR'],
            },
            { op: 'setPieceRole', piece: 'collar_stand', role: 'collar-stand', cutOnFold: false, quantity: 2 },
            {
                op: 'setPieceConstruction',
                piece: 'collar_stand',
                notchPoints: [],
                edges: [{ from: 'standTopL', to: 'standTopR', seamId: 'collar-stand-top' }],
            },

            { op: 'placePoint', name: 'leafBaseL', x: 'chestQuarter+16', y: 'shirtLen+24' },
            { op: 'placePoint', name: 'leafBaseR', x: 'chestQuarter+16+neckFull', y: 'shirtLen+24' },
            { op: 'placePoint', name: 'leafTipR', x: 'chestQuarter+18.5+neckFull', y: 'shirtLen+30.5' },
            { op: 'placePoint', name: 'leafTipL', x: 'chestQuarter+13.5', y: 'shirtLen+30.5' },
            { op: 'placePoint', name: 'leafGrainL', x: 'chestQuarter+19', y: 'shirtLen+27.2' },
            { op: 'placePoint', name: 'leafGrainR', x: 'chestQuarter+13+neckFull', y: 'shirtLen+27.2' },
            {
                op: 'promotePiece',
                id: 'collar_leaf',
                name: 'Shirt collar',
                nameAr: 'ياقة القميص',
                pointLoop: ['leafBaseL', 'leafBaseR', 'leafTipR', 'leafTipL'],
                grain: ['leafGrainL', 'leafGrainR'],
            },
            { op: 'setPieceRole', piece: 'collar_leaf', role: 'collar', cutOnFold: false, quantity: 2 },
            {
                op: 'setPieceConstruction',
                piece: 'collar_leaf',
                notchPoints: [],
                edges: [{ from: 'leafBaseL', to: 'leafBaseR', seamId: 'collar-stand-top' }],
            },
        ],
    };
}

export function createWovenModestAbayaProgram(length = 'regular', sleeve = 'wide') {
    const abayaLen = ({ short: 125, regular: 138, long: 150 })[length];
    const sleeveWidthScale = ({ wide: 0.82, fitted: 0.52 })[sleeve];
    if (!abayaLen || !sleeveWidthScale) fail('programInvalid');
    return {
        version: 1,
        family: 'woven-modest-abaya',
        operations: [
            { op: 'defineVariable', name: 'chestQuarter', formula: 'chest/4+4.5' },
            { op: 'defineVariable', name: 'hemQuarter', formula: 'hips/4+9.5' },
            { op: 'defineVariable', name: 'abayaLen', formula: String(abayaLen) },
            { op: 'defineVariable', name: 'armDepth', formula: '20' },
            { op: 'defineVariable', name: 'sleeveLen', formula: '58' },
            { op: 'defineVariable', name: 'sleeveHalf', formula: 'chestQuarter*0.72' },
            { op: 'defineVariable', name: 'cuffHalf', formula: `chestQuarter*${sleeveWidthScale}` },

            { op: 'placePoint', name: 'frontNeck', x: '0', y: '6.5' },
            { op: 'placePoint', name: 'frontHps', x: 'chestQuarter*0.30', y: '0' },
            { op: 'placePoint', name: 'frontNeckC1', x: 'chestQuarter*0.14', y: '6.5' },
            { op: 'placePoint', name: 'frontNeckC2', x: 'chestQuarter*0.26', y: '3.2' },
            { op: 'placePoint', name: 'frontShoulderTip', x: 'chestQuarter-2', y: '2.2' },
            { op: 'placePoint', name: 'frontUnderarm', x: 'chestQuarter', y: 'armDepth' },
            { op: 'placePoint', name: 'frontSideHem', x: 'hemQuarter', y: 'abayaLen' },
            { op: 'placePoint', name: 'frontFoldHem', x: '0', y: 'abayaLen' },
            { op: 'placePoint', name: 'frontGrainTop', x: 'chestQuarter*0.45', y: '12' },
            { op: 'placePoint', name: 'frontGrainBottom', x: 'chestQuarter*0.45', y: 'abayaLen-8' },
            {
                op: 'promotePiece',
                id: 'front',
                name: 'Modest woven abaya front',
                nameAr: 'أمام عباية منسوجة محتشمة',
                pointLoop: ['frontNeck', 'frontHps', 'frontShoulderTip', 'frontUnderarm', 'frontSideHem', 'frontFoldHem'],
                grain: ['frontGrainTop', 'frontGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'front', role: 'bodice-front', cutOnFold: true, quantity: 1 },
            { op: 'addCurve', piece: 'front', from: 'frontNeck', to: 'frontHps', c1: 'frontNeckC1', c2: 'frontNeckC2' },
            {
                op: 'setPieceConstruction',
                piece: 'front',
                notchPoints: ['frontUnderarm'],
                edges: [
                    { from: 'frontHps', to: 'frontShoulderTip', seamId: 'abaya-shoulder' },
                    { from: 'frontUnderarm', to: 'frontSideHem', seamId: 'abaya-side' },
                ],
            },

            { op: 'placePoint', name: 'backNeck', x: '0', y: 'abayaLen+18.2' },
            { op: 'placePoint', name: 'backHps', x: 'chestQuarter*0.30', y: 'abayaLen+16' },
            { op: 'placePoint', name: 'backNeckC1', x: 'chestQuarter*0.14', y: 'abayaLen+18.2' },
            { op: 'placePoint', name: 'backNeckC2', x: 'chestQuarter*0.26', y: 'abayaLen+17.2' },
            { op: 'placePoint', name: 'backShoulderTip', x: 'chestQuarter-2', y: 'abayaLen+18.2' },
            { op: 'placePoint', name: 'backUnderarm', x: 'chestQuarter', y: 'abayaLen+16+armDepth' },
            { op: 'placePoint', name: 'backSideHem', x: 'hemQuarter', y: 'abayaLen*2+16' },
            { op: 'placePoint', name: 'backFoldHem', x: '0', y: 'abayaLen*2+16' },
            { op: 'placePoint', name: 'backGrainTop', x: 'chestQuarter*0.45', y: 'abayaLen+28' },
            { op: 'placePoint', name: 'backGrainBottom', x: 'chestQuarter*0.45', y: 'abayaLen*2+8' },
            {
                op: 'promotePiece',
                id: 'back',
                name: 'Modest woven abaya back',
                nameAr: 'خلف عباية منسوجة محتشمة',
                pointLoop: ['backNeck', 'backHps', 'backShoulderTip', 'backUnderarm', 'backSideHem', 'backFoldHem'],
                grain: ['backGrainTop', 'backGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'back', role: 'bodice-back', cutOnFold: true, quantity: 1 },
            { op: 'addCurve', piece: 'back', from: 'backNeck', to: 'backHps', c1: 'backNeckC1', c2: 'backNeckC2' },
            {
                op: 'setPieceConstruction',
                piece: 'back',
                notchPoints: ['backUnderarm'],
                edges: [
                    { from: 'backHps', to: 'backShoulderTip', seamId: 'abaya-shoulder' },
                    { from: 'backUnderarm', to: 'backSideHem', seamId: 'abaya-side' },
                ],
            },

            { op: 'placePoint', name: 'slvCrown', x: 'hemQuarter+18+sleeveHalf', y: '0' },
            { op: 'placePoint', name: 'slvBicepR', x: 'hemQuarter+18+sleeveHalf*2', y: '11' },
            { op: 'placePoint', name: 'slvWristR', x: 'hemQuarter+18+sleeveHalf+cuffHalf', y: 'sleeveLen' },
            { op: 'placePoint', name: 'slvWristL', x: 'hemQuarter+18+sleeveHalf-cuffHalf', y: 'sleeveLen' },
            { op: 'placePoint', name: 'slvBicepL', x: 'hemQuarter+18', y: '11' },
            { op: 'placePoint', name: 'slvGrainTop', x: 'hemQuarter+18+sleeveHalf', y: '13' },
            { op: 'placePoint', name: 'slvGrainBottom', x: 'hemQuarter+18+sleeveHalf', y: 'sleeveLen-4' },
            {
                op: 'promotePiece',
                id: 'sleeve',
                name: 'Abaya sleeve',
                nameAr: 'كم العباية',
                pointLoop: ['slvCrown', 'slvBicepR', 'slvWristR', 'slvWristL', 'slvBicepL'],
                grain: ['slvGrainTop', 'slvGrainBottom'],
            },
            { op: 'setPieceRole', piece: 'sleeve', role: 'sleeve', cutOnFold: false, quantity: 2 },
            { op: 'setPieceConstruction', piece: 'sleeve', notchPoints: ['slvCrown'], edges: [] },

            { op: 'placePoint', name: 'cuffTL', x: 'hemQuarter+18', y: 'sleeveLen+10' },
            { op: 'placePoint', name: 'cuffTM', x: 'hemQuarter+18+cuffHalf', y: 'sleeveLen+10' },
            { op: 'placePoint', name: 'cuffTR', x: 'hemQuarter+18+cuffHalf*2', y: 'sleeveLen+10' },
            { op: 'placePoint', name: 'cuffBR', x: 'hemQuarter+18+cuffHalf*2', y: 'sleeveLen+18' },
            { op: 'placePoint', name: 'cuffBL', x: 'hemQuarter+18', y: 'sleeveLen+18' },
            { op: 'placePoint', name: 'cuffGrainL', x: 'hemQuarter+20', y: 'sleeveLen+14' },
            { op: 'placePoint', name: 'cuffGrainR', x: 'hemQuarter+16+cuffHalf*2', y: 'sleeveLen+14' },
            {
                op: 'promotePiece',
                id: 'cuff',
                name: 'Abaya sleeve cuff',
                nameAr: 'سوار كم العباية',
                pointLoop: ['cuffTL', 'cuffTM', 'cuffTR', 'cuffBR', 'cuffBL'],
                grain: ['cuffGrainL', 'cuffGrainR'],
            },
            { op: 'setPieceRole', piece: 'cuff', role: 'cuff', cutOnFold: false, quantity: 2 },
            { op: 'setPieceConstruction', piece: 'cuff', notchPoints: ['cuffTM'], edges: [] },
        ],
    };
}
