// P7-05: a portable, honest construction handoff for supported drafts.
// It reports declared geometry and cut intent; it never upgrades evidence
// into maker, fit, or production approval.
import { renderTechnicalFlatFromPieces } from './pattern-flat.js';

const clone = value => JSON.parse(JSON.stringify(value));
const skirtRoles = new Set(['skirt-front', 'skirt-back', 'waistband']);
const bodiceRoles = new Set(['bodice-front', 'bodice-back']);
const shirtRoles = new Set(['bodice-front', 'bodice-back', 'sleeve', 'collar-stand', 'collar']);
const abayaRoles = new Set(['bodice-front', 'bodice-back', 'sleeve', 'cuff']);
const dressRoles = new Set(['bodice-front', 'bodice-back', 'skirt-front', 'skirt-back']);
const trouserRoles = new Set(['trouser-front', 'trouser-back', 'waistband']);
const STANDARD_LIMITATIONS = [
  'Bounding-shelf fabric yardage is an indicative geometric estimate only; it excludes directional nap, plaid/stripe matching, and fabric shrinkage testing.',
  'This packet does not validate seam allowance offsets or prove physical fit, assembly, grading, maker review, or a sewn sample.',
];

export function estimateFabricAndNotions(pieces, { fabricWidthCm = 150, seamAllowanceCm = 1, family = null } = {}) {
  const arr = Array.isArray(pieces) ? pieces : [];
  const widthCm = Number.isFinite(fabricWidthCm) && fabricWidthCm >= 40 ? fabricWidthCm : 150;
  const sa = Number.isFinite(seamAllowanceCm) && seamAllowanceCm >= 0 ? seamAllowanceCm : 1;
  const rects = [];
  let areaCm2 = 0;

  for (const p of arr) {
    const o = Array.isArray(p?.outline) ? p.outline : [];
    if (o.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const pt of o) {
      if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) continue;
    const rawW = Math.max(1, maxX - minX);
    const rawH = Math.max(1, maxY - minY);
    const fullW = (p?.cutOnFold ? rawW * 2 : rawW) + 2 * sa;
    const fullH = rawH + 2 * sa;
    const qty = Number.isInteger(p?.quantity) && p.quantity > 0 ? Math.min(p.quantity, 8) : 1;
    for (let i = 0; i < qty; i++) {
      areaCm2 += fullW * fullH;
      rects.push({ w: fullW, h: fullH });
    }
  }

  rects.sort((a, b) => b.h - a.h || b.w - a.w);
  let rowX = 0;
  let rowH = 0;
  let totalHeightCm = 0;
  for (const r of rects) {
    const rw = Math.min(widthCm, r.w);
    if (rowX + rw > widthCm && rowX > 0) {
      totalHeightCm += rowH;
      rowX = 0;
      rowH = 0;
    }
    rowX += rw;
    if (r.h > rowH) rowH = r.h;
  }
  totalHeightCm += rowH;

  const bufferedCm = totalHeightCm * 1.1;
  const estimatedMeters = bufferedCm > 0 ? Math.ceil((bufferedCm / 100) * 20) / 20 : 0;
  const fabricEstimate = {
    fabricWidthCm: widthCm,
    estimatedMeters: +estimatedMeters.toFixed(2),
    estimatedCm: Math.round(estimatedMeters * 100),
    pieceAreaSqM: +(areaCm2 / 10000).toFixed(3),
    method: 'bounding-shelf-10pct-buffer',
  };

  const notionsByFamily = {
    'woven-a-line-skirt': ['All-purpose polyester thread spool (matching shade)', 'Zipper & hook-and-eye closure (verify placement with maker)', 'Fusible waistband interfacing (strip matching waist circumference)'],
    'woven-basic-bodice': ['All-purpose polyester thread spool (matching shade)', 'Bias neck/armhole finishing tape or facing interfacing (maker review)'],
    'woven-basic-dress': ['All-purpose polyester thread spool (matching shade)', 'Invisible or center-back dress zipper (maker review)'],
    'woven-basic-trousers': ['All-purpose polyester thread spool (matching shade)', 'Trouser zipper fly set & waistband hook/bar closure (maker review)', 'Fusible waistband interfacing'],
    'woven-basic-shirt': ['All-purpose polyester thread spool (matching shade)', 'Lightweight fusible collar & stand interfacing', '7–8 shirt buttons (~11 mm, verify placket spacing)'],
    'woven-modest-abaya': ['All-purpose polyester thread spool (matching shade)', 'Optional cuff interfacing & front snap/hook closures (maker choice)'],
  };
  const notionsEstimate = (notionsByFamily[family] || ['All-purpose polyester thread spool']).slice();
  return { fabricEstimate, notionsEstimate };
}

function edgeLength(piece, edge) {
  const outline = piece?.outline;
  if (!Array.isArray(outline) || !Number.isInteger(edge?.fromIdx) || !Number.isInteger(edge?.toIdx)) return null;
  if (edge.fromIdx < 0 || edge.toIdx < 0 || edge.fromIdx >= outline.length || edge.toIdx >= outline.length || edge.fromIdx === edge.toIdx) return null;
  let total = 0;
  for (let index = edge.fromIdx; index !== edge.toIdx; index = (index + 1) % outline.length) {
    const a = outline[index], b = outline[(index + 1) % outline.length];
    if (!Array.isArray(a) || !Array.isArray(b) || !a.every(Number.isFinite) || !b.every(Number.isFinite)) return null;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total > 0 ? Math.round(total * 1000) / 1000 : null;
}

function declaredSeams(pieces) {
  const groups = new Map();
  pieces.forEach(piece => (piece.edges || []).forEach(edge => {
    if (typeof edge?.seamId !== 'string' || !edge.seamId) return;
    const entries = groups.get(edge.seamId) || [];
    entries.push({ piece, edge }); groups.set(edge.seamId, entries);
  }));
  return [...groups.entries()].map(([id, entries]) => ({
    id,
    declared: entries.length === 2,
    participants: entries.map(({ piece, edge }) => ({ pieceKey: piece.key || null, lengthCm: edgeLength(piece, edge) })),
  }));
}

function buildCutList(pieces) {
  return pieces.map(piece => ({
    key: piece.key || null,
    name: piece.name || { en: piece.key || 'Piece', ar: piece.key || 'قطعة' },
    role: piece.role,
    quantity: Number.isInteger(piece.quantity) ? piece.quantity : 1,
    cutOnFold: piece.cutOnFold === true,
    grainline: Array.isArray(piece.grain) && piece.grain.length >= 2 ? 'declared' : 'missing',
    notchCount: Array.isArray(piece.notches) ? piece.notches.length : 0,
  }));
}

export function createConstructionPacket(project) {
  const rawPieces = Array.isArray(project?.pieces) ? project.pieces : [];
  const configFamily = project?.patternConfiguration?.family || null;
  const programFamily = project?.patternProgram?.family || null;
  const seamAllowanceCm = Number.isFinite(project?.patternConfiguration?.seamAllowanceCm)
    ? project.patternConfiguration.seamAllowanceCm
    : null;

  const dressPieces = rawPieces.filter(piece => dressRoles.has(piece?.role));
  const dressSupported = configFamily === 'woven-basic-dress'
    || programFamily === 'woven-basic-dress'
    || (
      dressPieces.some(piece => piece.role === 'bodice-front')
      && dressPieces.some(piece => piece.role === 'bodice-back')
      && dressPieces.some(piece => piece.role === 'skirt-front')
      && dressPieces.some(piece => piece.role === 'skirt-back')
    );

  if (dressSupported) {
    const seams = declaredSeams(dressPieces);
    const bodiceSide = seams.find(seam => seam.id === 'dress-bodice-side');
    const skirtSide = seams.find(seam => seam.id === 'dress-skirt-side');
    const checked = !!(bodiceSide?.declared && skirtSide?.declared);
    const { fabricEstimate, notionsEstimate } = estimateFabricAndNotions(dressPieces, { seamAllowanceCm: seamAllowanceCm ?? 1, family: 'woven-basic-dress' });
    return clone({
      schema: 'berrystudio.construction-packet.v1',
      supported: true,
      family: 'woven-basic-dress',
      seamAllowanceCm,
      patternConfiguration: project?.patternConfiguration || null,
      cutList: buildCutList(dressPieces),
      declaredSeams: seams,
      fabricEstimate,
      notionsEstimate,
      technicalFlatSvg: renderTechnicalFlatFromPieces(dressPieces, 'woven-basic-dress'),
      instructions: [
        { step: 1, instruction: 'Cut bodice front, bodice back, skirt front, and skirt back on the fold, respecting declared grainlines.' },
        { step: 2, instruction: 'Transfer the declared underarm and skirt side-seam notches before assembly.' },
        { step: 3, instruction: checked ? 'Match and sew the declared dress bodice side seam and skirt side seam separately.' : 'Review and align bodice and skirt side-seam pairings before sewing.' },
        { step: 4, instruction: 'Joining the bodice waist to the skirt waist remains unverified because the waist join is not declared in this block.' },
        { step: 5, instruction: 'Shoulder seams, neckline finish, armhole finish, and any closure remain unverified and require maker construction decisions.' },
        { step: 6, instruction: 'Confirm bodice bust/waist ease and skirt length on a sewn toile before final cutting.' },
      ],
      readiness: {
        stage: checked ? 'geometry-checked' : 'draft',
        geometry: checked ? 'declared-dress-seams' : 'incomplete',
        waistJoin: 'not-verified',
        necklineAndArmhole: 'not-verified',
        closure: 'not-verified',
        makerApproval: null,
        sampleApproval: null,
        productionEligible: false,
      },
      limitations: STANDARD_LIMITATIONS,
    });
  }

  const shirtPieces = rawPieces.filter(piece => shirtRoles.has(piece?.role));
  const hasLowerRoles = rawPieces.some(piece => skirtRoles.has(piece?.role) || trouserRoles.has(piece?.role));
  const shirtSupported = !hasLowerRoles && (
    configFamily === 'woven-basic-shirt'
    || programFamily === 'woven-basic-shirt'
    || (
      shirtPieces.some(piece => piece.role === 'bodice-front')
      && shirtPieces.some(piece => piece.role === 'bodice-back')
      && shirtPieces.some(piece => piece.role === 'sleeve')
      && shirtPieces.some(piece => piece.role === 'collar-stand')
      && shirtPieces.some(piece => piece.role === 'collar')
    )
  );

  if (shirtSupported) {
    const seams = declaredSeams(shirtPieces);
    const shirtShoulder = seams.find(seam => seam.id === 'shirt-shoulder');
    const shirtSide = seams.find(seam => seam.id === 'shirt-side');
    const collarTop = seams.find(seam => seam.id === 'collar-stand-top');
    const checked = !!(shirtShoulder?.declared && shirtSide?.declared && collarTop?.declared);
    const { fabricEstimate, notionsEstimate } = estimateFabricAndNotions(shirtPieces, { seamAllowanceCm: seamAllowanceCm ?? 1.5, family: 'woven-basic-shirt' });
    return clone({
      schema: 'berrystudio.construction-packet.v1',
      supported: true,
      family: 'woven-basic-shirt',
      seamAllowanceCm,
      patternConfiguration: project?.patternConfiguration || null,
      cutList: buildCutList(shirtPieces),
      declaredSeams: seams,
      fabricEstimate,
      notionsEstimate,
      technicalFlatSvg: renderTechnicalFlatFromPieces(shirtPieces, 'woven-basic-shirt'),
      instructions: [
        { step: 1, instruction: 'Cut the shirt front and back on the fold, plus 2 sleeves, 2 collar stands, and 2 shirt collar leaves respecting grainlines.' },
        { step: 2, instruction: 'Fuse interfacing to the upper collar leaf and outer collar stand before assembly.' },
        { step: 3, instruction: checked ? 'Sew the declared collar-stand top seam (`collar-stand-top`) and join the declared front/back shoulder seam (`shirt-shoulder`).' : 'Review declared shoulder and collar-stand seam pairings before sewing.' },
        { step: 4, instruction: 'Setting the sleeves into the armscye and easing sleeve-cap fullness remain unverified construction steps requiring maker checks.' },
        { step: 5, instruction: checked ? 'Match underarm notches and sew the declared shirt side seams (`shirt-side`).' : 'Align shirt side-seam notches before closing side seams.' },
        { step: 6, instruction: 'Center-front button placket spacing, neckband attachment, and sewn-sample fit remain unverified until reviewed on fabric.' },
      ],
      readiness: {
        stage: checked ? 'geometry-checked' : 'draft',
        geometry: checked ? 'declared-shirt-seams' : 'incomplete',
        armholeSleeveEase: 'not-verified',
        neckbandJoin: 'not-verified',
        buttonPlacket: 'not-verified',
        makerApproval: null,
        sampleApproval: null,
        productionEligible: false,
      },
      limitations: STANDARD_LIMITATIONS,
    });
  }

  const abayaPieces = rawPieces.filter(piece => abayaRoles.has(piece?.role));
  const abayaSupported = !hasLowerRoles && (
    configFamily === 'woven-modest-abaya'
    || programFamily === 'woven-modest-abaya'
    || (
      abayaPieces.some(piece => piece.role === 'bodice-front')
      && abayaPieces.some(piece => piece.role === 'bodice-back')
      && abayaPieces.some(piece => piece.role === 'sleeve')
      && abayaPieces.some(piece => piece.role === 'cuff')
      && !rawPieces.some(piece => piece?.role === 'collar-stand')
    )
  );

  if (abayaSupported) {
    const seams = declaredSeams(abayaPieces);
    const abayaShoulder = seams.find(seam => seam.id === 'abaya-shoulder');
    const abayaSide = seams.find(seam => seam.id === 'abaya-side');
    const checked = !!(abayaShoulder?.declared && abayaSide?.declared);
    const { fabricEstimate, notionsEstimate } = estimateFabricAndNotions(abayaPieces, { seamAllowanceCm: seamAllowanceCm ?? 1.5, family: 'woven-modest-abaya' });
    return clone({
      schema: 'berrystudio.construction-packet.v1',
      supported: true,
      family: 'woven-modest-abaya',
      seamAllowanceCm,
      patternConfiguration: project?.patternConfiguration || null,
      cutList: buildCutList(abayaPieces),
      declaredSeams: seams,
      fabricEstimate,
      notionsEstimate,
      technicalFlatSvg: renderTechnicalFlatFromPieces(abayaPieces, 'woven-modest-abaya'),
      instructions: [
        { step: 1, instruction: 'Cut modest abaya front and back on the fold (or add center-front overlap allowance if cutting an open-front abaya), plus 2 sleeves and 2 cuffs.' },
        { step: 2, instruction: 'Transfer underarm and sleeve-crown notches cleanly before joining seams.' },
        { step: 3, instruction: checked ? 'Join the declared abaya shoulder seams (`abaya-shoulder`) right sides together and finish neckline edge.' : 'Review declared abaya shoulder seam pairings before sewing.' },
        { step: 4, instruction: 'Set the sleeves into the armscye matching the sleeve crown notch; sleeve-cap ease and armhole binding remain maker-verified.' },
        { step: 5, instruction: checked ? 'Sew the declared full abaya side seams (`abaya-side`) and underarm sleeve seam continuously from cuff to hem.' : 'Align full side-seam underarm notches before closing side seams.' },
        { step: 6, instruction: 'Attach cuffs at sleeve wrists, test drape sweep, and record maker/sample sign-off before final cutting.' },
      ],
      readiness: {
        stage: checked ? 'geometry-checked' : 'draft',
        geometry: checked ? 'declared-abaya-seams' : 'incomplete',
        armholeAndCuffJoin: 'not-verified',
        frontOpeningAndNeckline: 'not-verified',
        makerApproval: null,
        sampleApproval: null,
        productionEligible: false,
      },
      limitations: STANDARD_LIMITATIONS,
    });
  }

  const bodicePieces = rawPieces.filter(piece => bodiceRoles.has(piece?.role));
  const bodiceSupported = !hasLowerRoles && (
    configFamily === 'woven-basic-bodice'
    || programFamily === 'woven-basic-bodice'
    || (bodicePieces.some(piece => piece.role === 'bodice-front') && bodicePieces.some(piece => piece.role === 'bodice-back'))
  );

  if (bodiceSupported) {
    const seams = declaredSeams(bodicePieces);
    const bodiceSide = seams.find(seam => seam.id === 'bodice-side');
    const checked = !!bodiceSide?.declared;
    const { fabricEstimate, notionsEstimate } = estimateFabricAndNotions(bodicePieces, { seamAllowanceCm: seamAllowanceCm ?? 1, family: 'woven-basic-bodice' });
    return clone({
      schema: 'berrystudio.construction-packet.v1',
      supported: true,
      family: 'woven-basic-bodice',
      seamAllowanceCm,
      patternConfiguration: project?.patternConfiguration || null,
      cutList: buildCutList(bodicePieces),
      declaredSeams: seams,
      fabricEstimate,
      notionsEstimate,
      technicalFlatSvg: renderTechnicalFlatFromPieces(bodicePieces, 'woven-basic-bodice'),
      instructions: [
        { step: 1, instruction: 'Cut the front and back bodice pieces on the fold, respecting declared grainlines.' },
        { step: 2, instruction: 'Transfer the declared underarm side-seam notches before assembly.' },
        { step: 3, instruction: checked ? 'Match and sew the declared bodice side seams with right sides together.' : 'Review bodice side-seam pairing before sewing.' },
        { step: 4, instruction: 'Shoulder seam join, neckline finish, armhole finish, and closure remain unverified because they are not declared in this block.' },
        { step: 5, instruction: 'Confirm chest/waist ease and armhole depth on a sewn toile before cutting final fabric.' },
      ],
      readiness: {
        stage: checked ? 'geometry-checked' : 'draft',
        geometry: checked ? 'declared-bodice-seam' : 'incomplete',
        shoulderAndNeckline: 'not-verified',
        armholeFinish: 'not-verified',
        closure: 'not-verified',
        makerApproval: null,
        sampleApproval: null,
        productionEligible: false,
      },
      limitations: STANDARD_LIMITATIONS,
    });
  }

  const trouserPieces = rawPieces.filter(piece => trouserRoles.has(piece?.role));
  const trouserSupported = configFamily === 'woven-basic-trousers'
    || programFamily === 'woven-basic-trousers'
    || (trouserPieces.some(piece => piece.role === 'trouser-front') && trouserPieces.some(piece => piece.role === 'trouser-back'));

  if (trouserSupported) {
    const seams = declaredSeams(trouserPieces);
    const outseam = seams.find(seam => seam.id === 'trouser-outseam');
    const inseam = seams.find(seam => seam.id === 'trouser-inseam');
    const waistband = trouserPieces.find(piece => piece.role === 'waistband');
    const checked = !!(outseam?.declared && inseam?.declared);
    const { fabricEstimate, notionsEstimate } = estimateFabricAndNotions(trouserPieces, { seamAllowanceCm: seamAllowanceCm ?? 1, family: 'woven-basic-trousers' });
    return clone({
      schema: 'berrystudio.construction-packet.v1',
      supported: true,
      family: 'woven-basic-trousers',
      seamAllowanceCm,
      patternConfiguration: project?.patternConfiguration || null,
      cutList: buildCutList(trouserPieces),
      declaredSeams: seams,
      fabricEstimate,
      notionsEstimate,
      technicalFlatSvg: renderTechnicalFlatFromPieces(trouserPieces, 'woven-basic-trousers'),
      instructions: [
        { step: 1, instruction: 'Cut 2 front legs, 2 back legs, and 2 waistband pieces, respecting grainline alignment along each leg panel.' },
        { step: 2, instruction: 'Transfer the declared outseam and inseam knee notches before assembly.' },
        { step: 3, instruction: checked ? 'Join each front leg to its matching back leg along the declared outseam and inseam edges matching knee notches.' : 'Review and align leg outseam/inseam pairings before sewing.' },
        { step: 4, instruction: 'Crotch rise, seat curve, and fly/closure assembly remain review items because curved crotch-rise shaping and closure tolerances require maker verification.' },
        { step: 5, instruction: waistband ? 'Waistband attachment and any closure remain review items because no waistband join or closure is declared in this draft.' : 'A waistband is not declared; resolve the waist finish before cutting.' },
        { step: 6, instruction: 'Confirm stride ease and balance on a sewn toile before final hemming or production cutting.' },
      ],
      readiness: {
        stage: checked ? 'geometry-checked' : 'draft',
        geometry: checked ? 'declared-trouser-seams' : 'incomplete',
        crotchCurve: 'not-verified',
        waistbandAttachment: 'not-verified',
        closure: 'not-verified',
        makerApproval: null,
        sampleApproval: null,
        productionEligible: false,
      },
      limitations: STANDARD_LIMITATIONS,
    });
  }

  const pieces = rawPieces.filter(piece => skirtRoles.has(piece?.role));
  const supported = configFamily === 'woven-a-line-skirt'
    || programFamily === 'woven-a-line-skirt'
    || pieces.some(piece => piece.role === 'skirt-front');
  const seams = declaredSeams(pieces);
  const sideSeam = seams.find(seam => seam.id === 'skirt-side');
  const waistband = pieces.find(piece => piece.role === 'waistband');
  const instructions = supported ? [
    { step: 1, instruction: 'Cut each listed piece, respecting fold and grainline declarations.' },
    { step: 2, instruction: 'Transfer the declared side-seam notches before assembly.' },
    { step: 3, instruction: sideSeam?.declared ? 'Match and sew the declared skirt side seam; press the seam as appropriate for the fabric.' : 'Do not sew the side seam until its pairing is reviewed.' },
    { step: 4, instruction: waistband ? 'Waistband attachment and any closure remain review items because no waistband join or closure is declared in this draft.' : 'A waistband is not declared; resolve the waist finish before cutting.' },
    { step: 5, instruction: 'Confirm fit on a sample before final hemming or production cutting.' },
  ] : [];
  const est = supported
    ? estimateFabricAndNotions(pieces, { seamAllowanceCm: seamAllowanceCm ?? 1, family: 'woven-a-line-skirt' })
    : { fabricEstimate: null, notionsEstimate: [] };
  return clone({
    schema: 'berrystudio.construction-packet.v1',
    supported,
    family: supported ? 'woven-a-line-skirt' : null,
    seamAllowanceCm,
    patternConfiguration: project?.patternConfiguration || null,
    cutList: buildCutList(pieces),
    declaredSeams: seams,
    fabricEstimate: est.fabricEstimate,
    notionsEstimate: est.notionsEstimate,
    technicalFlatSvg: supported ? renderTechnicalFlatFromPieces(pieces, 'woven-a-line-skirt') : null,
    instructions,
    readiness: {
      stage: !supported ? 'unsupported' : sideSeam?.declared ? 'geometry-checked' : 'draft',
      geometry: sideSeam?.declared ? 'declared-side-seam' : 'incomplete',
      waistbandAttachment: 'not-verified',
      closure: 'not-verified',
      makerApproval: null,
      sampleApproval: null,
      productionEligible: false,
    },
    limitations: STANDARD_LIMITATIONS,
  });
}