// Converts a postMessage payload from the root BerryStudio app (see
// js/app.js's buildClothLabPayload/syncClothLab) into raw pieces + roles +
// a best-effort seam suggestion, ready to seed useSeamEditor.
//
// BerryStudio-Upgrade-Plan WP-6: pieces that declare a `role` (js/data.js,
// js/ai.js, js/fancy-patterns.js all now attach role/cutOnFold/bilateral/
// edges at construction time — see pattern/roles.js) go through the THIN
// METADATA-PATH VALIDATOR below — no name guessing, no geometric
// classification of WHAT a piece is. Only pieces with no declared role (or
// an unrecognized one — legacy saved projects, hand-typed piece names)
// fall back to CLASSIFY_LEGACY, the original closed-world name-matching
// classifier this file used exclusively before WP-6. Both paths feed the
// same rawPieces/roles/edgeInstructions/seamInstructions/recognized/skipped
// collections, so a payload can freely mix metadata-bearing and legacy
// pieces (e.g. an old saved project touched up with newer patterns).
//
// The caller (App.jsx) always lands the result in the Seams debug view for
// human review before simulating; nothing here ever calls setGarment
// directly.
import { resolveSchemaRole } from './roles.js'
import { FABRIC_IDS } from '../cloth/fabricPresets.js'
import { computeBodyDims } from '../body/computeBodyDims.js'
import { placePiece } from './placement.js'

// ---------- CLASSIFY_LEGACY: role classification (mirrors js/app.js's classifyPart) ----------

const IGNORE_RE = /waistband|collar|cuff|sash|tie|gusset|facing|pocket|lining|\bband\b/i
const SLEEVE_EXCLUDE_RE = /sleeveless|بدون\s*أكمام|بلا\s*أكمام|كمر|محكم|كمثر|مكتمل/i
const NON_SLEEVE_PART_RE = /\b(front|back|bodice|dress|blouse|shirt|t-shirt|tee|top|tunic|vest|jacket|coat|skirt|trouser|pant|shorts|hem\s*band|binding|cuff|placket|facing|collar|yoke|pocket|lining)\b|مقدمة|خلفية|صدرية|فستان|بلوزة|قميص|توب|صديري|فانلة|تنورة|تحبيك|شريط|بطانة|ياقة/i
const EXPLICIT_SLEEVE_TAIL_RE = /\bsleeve(?:\s+(?:upper|under|front|back|panel|cap|top))?s?\s*$/i
const AR_SLEEVE_LEAD_RE = /^[\s\-_/]*(?:كم|الكم)(?=$|[\s\-_/])/
const SKIRT_RE = /skirt|تنور/i
const TROUSERS_RE = /trouser|بنطل|pant|\bleg\s*(?:panel|front|back|seam)|\bleg\b(?!\s*opening)/i
const FRONT_RE = /front|أمام/i
const BACK_RE = /back|خلف/i

function isSleeveLabel(labelEn = '', labelAr = '') {
  const combined = `${labelEn} ${labelAr}`.trim()
  if (!combined || SLEEVE_EXCLUDE_RE.test(combined)) return false
  if (/\b(?:hem\s*band|binding|cuff|placket|facing)\b|تحبيك|شريط|أسورة/i.test(combined)) return false
  const enTrim = String(labelEn || '').trim()
  const arTrim = String(labelAr || '').trim()
  if (EXPLICIT_SLEEVE_TAIL_RE.test(enTrim) || AR_SLEEVE_LEAD_RE.test(arTrim) || AR_SLEEVE_LEAD_RE.test(enTrim)) return true
  if (NON_SLEEVE_PART_RE.test(combined)) return false
  return /\bsleeves?\b/i.test(combined) || /(?:^|[\s\-_/])(?:كم|الكم)(?=$|[\s\-_/])/.test(combined)
}

// Returns one of: 'sleeve' | 'bodice-front' | 'bodice-back' | 'skirt-front' |
// 'skirt-back' | {ignore:true} | {unrecognized:true} — never guesses front
// vs back when neither name pattern matches.
function classifyLegacy(labelEn, labelAr = '') {
  const name = (labelEn || '').toLowerCase()
  if (IGNORE_RE.test(name)) return { ignore: true, reason: 'accessory piece (no 3D placement for it yet)' }
  if (isSleeveLabel(labelEn, labelAr)) return 'sleeve'
  if (TROUSERS_RE.test(name)) return { ignore: true, reason: 'trousers/leg pieces aren’t supported in 3D yet' }
  const isSkirt = SKIRT_RE.test(name)
  if (FRONT_RE.test(name)) return isSkirt ? 'skirt-front' : 'bodice-front'
  if (BACK_RE.test(name)) return isSkirt ? 'skirt-back' : 'bodice-back'
  return { unrecognized: true, reason: 'couldn’t tell if this is a front or back piece from its name' }
}

// WP-49: js/app.js's Layer Props panel lets a user explicitly mark ANY
// piece 'upper' or 'lower' body (js/body-zone.js), specifically to correct
// cases like this classifier's own name-guessing getting it wrong — e.g. a
// duplicated/hand-edited piece still named "Front Panel" that's actually a
// lower-body panel. classifyLegacy() above only sees the name, so a piece
// with no "skirt"/"trouser" keyword defaults to 'bodice-*' regardless of
// what it's actually for. This corrects that classification when the
// piece's own declared bodyZone disagrees, WITHOUT touching front-vs-back
// (still name-derived — never guessed) or the ignore/unrecognized/sleeve
// outcomes (an explicit zone can't turn an ignored accessory into a panel,
// or resolve a front-vs-back guess classifyLegacy couldn't make at all).
function applyBodyZoneOverride(cls, bodyZone) {
  if (typeof cls !== 'string' || (bodyZone !== 'upper' && bodyZone !== 'lower')) return cls
  if (bodyZone === 'lower' && cls === 'bodice-front') return 'skirt-front'
  if (bodyZone === 'lower' && cls === 'bodice-back') return 'skirt-back'
  if (bodyZone === 'upper' && cls === 'skirt-front') return 'bodice-front'
  if (bodyZone === 'upper' && cls === 'skirt-back') return 'bodice-back'
  return cls
}

// ---------- geometry (shared by both paths) ----------

function bbox(outline) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of outline) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return { minX, minY, maxX, maxY }
}

// Undo js/canvas.js's layoutPieces() cursor-position shift — every piece
// Canvas.getPieces() returns has already been translated so its own bbox min
// lands at an arbitrary "where this sits in the 2D layout grid" position, not
// "center-front = 0". Confirmed directly against a live payload: a piece
// authored with outline X starting at 0 arrived with minX=4 (or 42.5, or
// 106.5 — whatever the next open slot in the layout row was).
function relocalize(outline) {
  const { minX, minY } = bbox(outline)
  return outline.map(([x, y]) => [x - minX, y - minY])
}

// A half (cut-on-fold) piece's closing edge — outline[last] back to
// outline[0] — sits at the piece's own leftmost extent and runs roughly
// vertically (small X span relative to the piece's total width). Still used
// by classifyLegacy's path (geometric detection, no declared metadata to
// trust); the metadata path trusts a declared `cutOnFold` instead of
// re-deriving this.
function isFoldPiece(outline) {
  const n = outline.length
  if (n < 3) return false
  const { minX, maxX } = bbox(outline)
  const width = maxX - minX
  if (width <= 0) return false
  const first = outline[0], last = outline[n - 1]
  const edgeDX = Math.abs(first[0] - last[0])
  const edgeAvgX = (first[0] + last[0]) / 2
  return edgeDX < width * 0.25 && edgeAvgX < minX + width * 0.4
}

// Mirrors the "interior" points (everything except the two fold-edge
// endpoints, which stay as single shared vertices) across X=0 and appends
// them in reverse, producing one full closed polygon out of a half piece.
// Assumes `outline` is already relocalized (fold edge at/near X=0).
// Normalizes unsewn narrow upright collar bands (e.g. bomber rib bands) to ~96%
// neck circumference before triangulation so segments wrap smoothly without chord cutting.
function normalizeUnsewnCollarBandWidth(pts, schemaRole, edges, collarBoxH, neckTargetCm) {
  if ((schemaRole !== 'collar-band' && schemaRole !== 'collar-stand') || (edges && edges.length) || collarBoxH > 10) {
    return pts
  }
  const uBox = bbox(pts)
  const uW = uBox.maxX - uBox.minX
  if (!(uW > 2 && uW < neckTargetCm * 0.85)) return pts
  const uCx = 0.5 * (uBox.minX + uBox.maxX)
  const scaleX = (neckTargetCm * 0.96) / uW
  return pts.map(([x, y]) => [uCx + (x - uCx) * scaleX, y])
}

function normalizeUnsewnBeltOutline(pts, schemaRole, placement, edges, beltTargetCm) {
  if (schemaRole !== 'belt' || placement !== 'attachWaist' || (edges && edges.length) || pts.length < 4 || pts.length > 6) {
    return pts
  }
  const b = bbox(pts)
  const w = b.maxX - b.minX
  const h = b.maxY - b.minY
  if (!(w > 2 && w < beltTargetCm * 0.85 && h > 0.5 && h <= 14)) return pts
  const shifted = pts.map(([x, y]) => {
    const lx = x - b.minX
    const nx = lx >= w * 0.5 ? (beltTargetCm - Math.min(2.0, b.maxX - x)) : Math.min(2.0, lx)
    return [nx, y - b.minY]
  })
  const out = []
  const SUBDIV = 12
  for (let i = 0; i < shifted.length; i++) {
    const a = shifted[i], c = shifted[(i + 1) % shifted.length]
    out.push(a)
    if (Math.abs(c[1] - a[1]) <= h * 0.35 && Math.abs(c[0] - a[0]) >= beltTargetCm * 0.35) {
      for (let k = 1; k < SUBDIV; k++) {
        const t = k / SUBDIV
        out.push([a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t])
      }
    }
  }
  return out
}

function unfoldPiece(outline) {
  let src = outline
  if (
    outline.length >= 4 &&
    Math.abs(outline[0][0]) < 1e-3 &&
    Math.abs(outline[1][0]) < 1e-3 &&
    Math.abs(outline[outline.length - 1][0]) > 0.05
  ) {
    src = [outline[1], ...outline.slice(2), outline[0]]
  }
  const n = src.length
  const interior = src.slice(1, n - 1)
  const mirrored = interior.slice().reverse().map(([x, y]) => [-x, y])
  return src.concat(mirrored)
}

// Duplicates into a SEPARATE mirrored outline (for sleeves and, since WP-6,
// any other `bilateral` piece: the root app draws one symmetric piece
// standing in for a mirrored L/R pair).
function mirrorOutline(outline) {
  return outline.slice().reverse().map(([x, y]) => [-x, y])
}

// Transforms declared edge index ranges to refer to the correct points in a
// MIRROR-DUPLICATED copy of a piece (see mirrorOutline): mirroring reverses
// point order and negates X, so a forward walk [fromIdx,toIdx] in the
// original corresponds to a forward walk [n-1-toIdx, n-1-fromIdx] in the
// mirrored copy (same physical curve, opposite winding).
function mirrorEdgeIndices(edges, n) {
  return edges.map((e) => ({ ...e, fromIdx: (n - 1 - e.toIdx + n) % n, toIdx: (n - 1 - e.fromIdx + n) % n }))
}

// Locates the shoulder/side (or waist/side, for a skirt panel) seam-worthy
// edges on an unfolded full torso/hip outline, by VALUE rather than a fixed
// point index — robust to different source generators producing different
// point counts/hem shapes. Point 0 is always the fold-line's shared top
// vertex (center-front/back neck or waist) by construction of unfoldPiece.
// Used by BOTH paths: classifyLegacy's simple front/back panels, and the
// metadata path's princess-center panels (post-unfold, its rightSide/
// leftSide split IS the princess seam — see convertAppPattern below).
//
// WP-61: `necklineEndIdx` (optional, ONLY ever set when a piece declares
// its own `p.necklineEndIdx` — never geometrically guessed) carves the
// neckline/waist-top curve out as its own named `rightNeckline`/
// `leftNeckline` region, instead of it being silently swallowed into
// `rightSide`/`leftSide` (which used to make a piece's neckline curve
// unreachable for anything wanting to seam an accessory — a collar, a
// leotard's neckline binding — to just that curve specifically, since
// `rightSide` already claimed every point on it as "the side seam,"
// and two different seams can't legitimately share a point). Omitting
// it (every caller not yet updated to pass it, and every piece that
// doesn't declare it) reproduces today's exact behavior byte-for-byte —
// `rightTop`/`leftTop` stay the tiny 1-segment shoulder-corner edge they
// always were, `rightSide`/`leftSide` stay unchanged, zero regression
// risk for the ~200+ patterns that don't use this. When present, it's
// an index into the piece's OWN original (pre-unfold) outline — same
// coordinate space `princessSeamId`/`edges` already use, and for the
// same reason: indices 0..n_orig-1 land at the identical position in
// the unfolded outline (unfoldPiece() appends the mirrored copy after
// them, never renumbers the original points) — a mirrored copy is at
// `unfoldedLen - i` (derived from unfoldPiece's own doubling: appended
// point k = mirror(original[n_orig-2-k]), placed at unfolded index
// n_orig+k; solving for i = n_orig-2-k gives unfolded index
// 2*n_orig-2-i = unfoldedLen-i).
// WP-61 code-review fix: `necklineEndIdx` alone only narrows where the
// side-seam claim STARTS — its far end (`rightHemIdx`/`leftHemIdx`, the
// geometric hem search) still ran all the way to the natural hem/fold
// point regardless, so it still swallowed a leotard's ENTIRE hip-to-leg-
// to-gusset region as part of "the side seam," same collision problem
// necklineEndIdx was built to solve, just at the other end — confirmed
// by direct reproduction (a leg-opening-binding seam declared exactly
// this way still silently never formed). `sideEndIdx` is the symmetric
// counterpart: narrows where the claim ENDS, same optional/opt-in
// contract, same coordinate space, same zero-regression guarantee when
// omitted (`rightSide`'s end stays `rightHemIdx`, unchanged).
function signedArea2(pts) {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]
    a += x1 * y2 - x2 * y1
  }
  return a
}

function dedupeConsecutive(outline) {
  const out = []
  for (const pt of outline) {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-5) out.push([pt[0], pt[1]])
  }
  if (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-5) {
    out.pop()
  }
  return out
}

// Decomposes ANY one-piece sleeve polygon (curved set-in, puff, butterfly/wide,
// raglan, 5-point pentagon, or 4-point user-drawn rectangle/trapezoid) into its
// 4 anatomical seam edges while leaving the bottom wrist/cuff edge 100% free:
//   - capFront:  underarmFront -> capTop   (sews to Front Bodice armhole)
//   - capBack:   capTop -> underarmBack    (sews to Back Bodice armhole)
//   - backSeam:  underarmBack -> cuffBack  (sews to frontSeam to close tube)
//   - [free]:    cuffBack -> cuffFront     (open arm exit!)
//   - frontSeam: cuffFront -> underarmFront
function prepareRightSleeve(rawOutline) {
  let pts = dedupeConsecutive(rawOutline)
  if (pts.length < 4) return { outline: rawOutline, edges: null }
  if (signedArea2(pts) < 0) pts = pts.slice().reverse()

  function findCuffPair(p) {
    const { minX, minY, maxX, maxY } = bbox(p)
    const w = Math.max(1e-6, maxX - minX), h = Math.max(1e-6, maxY - minY)
    const botTol = Math.max(2.5, h * 0.12)
    let cands = []
    for (let i = 0; i < p.length; i++) {
      if (maxY - p[i][1] <= botTol) cands.push(i)
    }
    if (cands.length < 2) {
      cands = []
      for (let i = 0; i < p.length; i++) {
        if ((p[i][1] - minY) / h >= 0.75) cands.push(i)
      }
    }
    if (cands.length < 2) {
      cands = p.map((_, i) => i).sort((a, b) => p[b][1] - p[a][1]).slice(0, 2)
    }
    let cuffBack = cands[0], bestBack = -Infinity
    for (const i of cands) {
      const score = 0.55 * ((p[i][0] - minX) / w) + 0.85 * ((p[i][1] - minY) / h)
      if (score > bestBack) { bestBack = score; cuffBack = i }
    }
    let cuffFront = -1, bestFront = -Infinity
    for (const i of cands) {
      if (i === cuffBack) continue
      const score = 0.55 * (1 - (p[i][0] - minX) / w) + 0.85 * ((p[i][1] - minY) / h)
      if (score > bestFront) { bestFront = score; cuffFront = i }
    }
    if (cuffFront < 0) return null
    return { cuffBack, cuffFront, minX, minY, w, h }
  }

  function buildUpperArc(n, cuffFront, cuffBack) {
    const arc = []
    let i = cuffFront, guard = 0
    while (true) {
      arc.push(i)
      if (i === cuffBack) break
      i = (i + 1) % n
      if (++guard > n) return null
    }
    return arc
  }

  function insertMidAfter(arr, idxA) {
    const idxB = (idxA + 1) % arr.length
    const mid = [(arr[idxA][0] + arr[idxB][0]) / 2, (arr[idxA][1] + arr[idxB][1]) / 2]
    const next = arr.slice()
    next.splice(idxA + 1, 0, mid)
    return next
  }

  let pair = findCuffPair(pts)
  if (!pair) return { outline: pts, edges: null }
  let upperArc = buildUpperArc(pts.length, pair.cuffFront, pair.cuffBack)
  if (!upperArc || upperArc.length < 4) return { outline: pts, edges: null }

  // A 4-point rectangular/trapezoidal sleeve has only 2 upper corners
  // (underarmFront and underarmBack) with no crown midpoint between them;
  // insert the exact collinear top midpoint so capFront and capBack split cleanly.
  if (upperArc.length === 4) {
    pts = insertMidAfter(pts, upperArc[1])
    pair = findCuffPair(pts)
    upperArc = buildUpperArc(pts.length, pair.cuffFront, pair.cuffBack)
  }

  const m = upperArc.length
  const midTargetX = (pts[upperArc[1]][0] + pts[upperArc[m - 2]][0]) / 2
  let minCapY = Infinity
  for (let j = 1; j <= m - 2; j++) if (pts[upperArc[j]][1] < minCapY) minCapY = pts[upperArc[j]][1]
  const yTieTol = Math.max(0.05, pair.h * 0.006)
  let capPos = 1, bestDistX = Infinity
  for (let j = 1; j <= m - 2; j++) {
    const [x, y] = pts[upperArc[j]]
    if (y <= minCapY + yTieTol) {
      const dx = Math.abs(x - midTargetX)
      if (dx < bestDistX) { bestDistX = dx; capPos = j }
    }
  }

  if (capPos === 1) {
    pts = insertMidAfter(pts, upperArc[1])
    pair = findCuffPair(pts)
    upperArc = buildUpperArc(pts.length, pair.cuffFront, pair.cuffBack)
    capPos = 2
  } else if (capPos === upperArc.length - 2) {
    pts = insertMidAfter(pts, upperArc[upperArc.length - 3])
    pair = findCuffPair(pts)
    upperArc = buildUpperArc(pts.length, pair.cuffFront, pair.cuffBack)
    capPos = upperArc.length - 3
  }

  const mFinal = upperArc.length
  const capMaxY = pair.minY + pair.h * 0.48
  let underarmFrontPos = 1, minFrontX = Infinity
  for (let j = 1; j < capPos; j++) {
    if (pts[upperArc[j]][1] > capMaxY) continue
    const x = pts[upperArc[j]][0]
    if (x < minFrontX - 1e-4) { minFrontX = x; underarmFrontPos = j }
  }
  let underarmBackPos = mFinal - 2, maxBackX = -Infinity
  for (let j = capPos + 1; j <= mFinal - 2; j++) {
    if (pts[upperArc[j]][1] > capMaxY) continue
    const x = pts[upperArc[j]][0]
    if (x >= maxBackX - 1e-4) { maxBackX = x; underarmBackPos = j }
  }

  const underarmFront = upperArc[underarmFrontPos]
  const capTop = upperArc[capPos]
  const underarmBack = upperArc[underarmBackPos]
  const { cuffBack, cuffFront } = pair

  return {
    outline: pts,
    edges: [
      { name: 'capFront', from: underarmFront, to: capTop },
      { name: 'capBack', from: capTop, to: underarmBack },
      { name: 'backSeam', from: underarmBack, to: cuffBack },
      { name: 'frontSeam', from: cuffFront, to: underarmFront },
    ],
  }
}

// Extracts frontSeam, backSeam, and full armscye cap edges on a 2-piece sleeve panel:
// - `sleeve-upper`: capFront (underarmFront -> capTop) + capBack (capTop -> underarmBack)
// - `sleeve-under`: capUnderFront (underarmFront -> axillaMid) + capUnderBack (axillaMid -> underarmBack)
function prepareTwoPieceSleevePanel(rawOutline, schemaRole = 'sleeve-under') {
  let pts = dedupeConsecutive(rawOutline)
  if (pts.length < 4) return { outline: rawOutline, edges: null }
  if (signedArea2(pts) < 0) pts = pts.slice().reverse()

  function findCuffAndArc(p) {
    const { minX, minY, maxX, maxY } = bbox(p)
    const w = Math.max(1e-6, maxX - minX), h = Math.max(1e-6, maxY - minY)
    const botTol = Math.max(2.5, h * 0.12)
    let cands = []
    for (let i = 0; i < p.length; i++) {
      if (maxY - p[i][1] <= botTol) cands.push(i)
    }
    if (cands.length < 2) {
      cands = []
      for (let i = 0; i < p.length; i++) {
        if ((p[i][1] - minY) / h >= 0.72) cands.push(i)
      }
    }
    if (cands.length < 2) {
      cands = p.map((_, i) => i).sort((a, b) => p[b][1] - p[a][1]).slice(0, 2)
    }
    let cuffBack = cands[0], bestBack = -Infinity
    for (const i of cands) {
      const score = 0.55 * ((p[i][0] - minX) / w) + 0.85 * ((p[i][1] - minY) / h)
      if (score > bestBack) { bestBack = score; cuffBack = i }
    }
    let cuffFront = -1, bestFront = -Infinity
    for (const i of cands) {
      if (i === cuffBack) continue
      const score = 0.55 * (1 - (p[i][0] - minX) / w) + 0.85 * ((p[i][1] - minY) / h)
      if (score > bestFront) { bestFront = score; cuffFront = i }
    }
    if (cuffFront < 0) return null
    const upperArc = []
    let cur = cuffFront, guard = 0
    while (true) {
      upperArc.push(cur)
      if (cur === cuffBack) break
      cur = (cur + 1) % p.length
      if (++guard > p.length) return null
    }
    return { cuffFront, cuffBack, upperArc, minX, minY, w, h }
  }

  let info = findCuffAndArc(pts)
  if (!info || info.upperArc.length < 4) return { outline: pts, edges: null }
  if (info.upperArc.length === 4) {
    const u0 = info.upperArc[1], u1 = info.upperArc[2]
    const mid = [(pts[u0][0] + pts[u1][0]) / 2, (pts[u0][1] + pts[u1][1]) / 2]
    const next = pts.slice()
    next.splice(u0 + 1, 0, mid)
    pts = next
    info = findCuffAndArc(pts)
    if (!info || info.upperArc.length < 5) return { outline: pts, edges: null }
  }

  const { cuffFront, cuffBack, upperArc, h } = info
  const m = upperArc.length
  const underarmFront = upperArc[1]
  const underarmBack = upperArc[m - 2]
  if (underarmFront === underarmBack) return { outline: pts, edges: null }

  if (schemaRole === 'sleeve-upper') {
    const midTargetX = (pts[underarmFront][0] + pts[underarmBack][0]) / 2
    let topY = Infinity
    for (let j = 1; j <= m - 2; j++) if (pts[upperArc[j]][1] < topY) topY = pts[upperArc[j]][1]
    const tolY = Math.max(0.05, h * 0.006)
    let capPos = Math.floor(m / 2), bestDX = Infinity
    for (let j = 2; j <= m - 3; j++) {
      const [px, py] = pts[upperArc[j]]
      if (py <= topY + tolY) {
        const dx = Math.abs(px - midTargetX)
        if (dx < bestDX) { bestDX = dx; capPos = j }
      }
    }
    const capTop = upperArc[capPos]
    return {
      outline: pts,
      edges: [
        { name: 'capFront', from: underarmFront, to: capTop },
        { name: 'capBack', from: capTop, to: underarmBack },
        { name: 'backSeam', from: underarmBack, to: cuffBack },
        { name: 'frontSeam', from: cuffFront, to: underarmFront },
      ],
    }
  }

  // `sleeve-under`: split top underarm arch cleanly at its horizontal midpoint so front
  // half connects to lower front armhole and back half connects to lower back armhole.
  const midTargetX = (pts[underarmFront][0] + pts[underarmBack][0]) / 2
  let midPos = Math.floor(m / 2), bestDX = Infinity
  for (let j = 2; j <= m - 3; j++) {
    const dx = Math.abs(pts[upperArc[j]][0] - midTargetX)
    if (dx < bestDX) { bestDX = dx; midPos = j }
  }
  const axillaMid = upperArc[midPos]
  return {
    outline: pts,
    edges: [
      { name: 'capUnderFront', from: underarmFront, to: axillaMid },
      { name: 'capUnderBack', from: axillaMid, to: underarmBack },
      { name: 'backSeam', from: underarmBack, to: cuffBack },
      { name: 'frontSeam', from: cuffFront, to: underarmFront },
    ],
  }
}

// Subdivides a 4-point cut-on-fold bodice half (e.g. girls_dress or a user-drawn
// rectangle/trapezoid [[0,0],[w,1],[w,len],[0,len]]) with an exact collinear
// underarm vertex on its outer edge so armhole and side-seam can split cleanly.
// Also handles 5-point cut-on-fold robes (e.g. thobe) whose outer point sits at
// full waist/backLen depth so the armhole stops ~22cm below the shoulder.
function subdivideFoldBodiceArmhole(local) {
  if (local.length === 4) {
    const shoulder = local[1], hem = local[2]
    const segH = hem[1] - shoulder[1]
    if (segH <= 4) return local
    const t = Math.min(0.48, Math.max(0.18, 18 / segH))
    const underarm = [shoulder[0] + (hem[0] - shoulder[0]) * t, shoulder[1] + segH * t]
    return [local[0], shoulder, underarm, hem, local[3]]
  }
  if (local.length === 5 && local[1][1] <= 4 && local[2][1] - local[1][1] > 28 && local[1][0] >= 10) {
    const p1 = local[1], p2 = local[2]
    const dy = p2[1] - p1[1]
    const t = Math.min(0.48, 22 / dy)
    const underarm = [p1[0] + (p2[0] - p1[0]) * t, p1[1] + dy * t]
    return [local[0], p1, underarm, p2, local[3], local[4]]
  }
  return local
}

// When a cut-on-fold upper-body panel goes straight from center-neck local[0]
// (x ≈ 0) to the outer shoulder tip local[1] (x >= 12 cm) in a single segment,
// insert a collinear neck-shoulder junction at 36% of that top span so 0 -> 1
// stays an open neckline hole and only 1 -> 2 is sewn as the shoulder seam.
function subdivideFoldBodiceNeckOpening(local) {
  if (local.length < 4) return local
  const p0 = local[0], p1 = local[1]
  if (p0[0] > 2 || p1[0] < 12) return local
  const { minY, maxY } = bbox(local)
  const h = Math.max(1, maxY - minY)
  if (Math.abs(p1[1] - p0[1]) > h * 0.16) return local
  const tNeck = 0.36
  const neckShoulder = [p0[0] + (p1[0] - p0[0]) * tNeck, p0[1] + (p1[1] - p0[1]) * tNeck]
  return [p0, neckShoulder, ...local.slice(1)]
}

// Same collinear underarm subdivision for a symmetric 4-point full-width (non-fold)
// rectangular/trapezoidal bodice panel when sleeves are present.
function subdivideFullRectBodiceArmhole(local) {
  if (local.length !== 4) return local
  const { minX, minY, maxX, maxY } = bbox(local)
  const w = maxX - minX, h = maxY - minY
  if (w <= 4 || h <= 4) return local
  const topW = Math.abs(local[1][0] - local[0][0])
  const botW = Math.abs(local[2][0] - local[3][0])
  if (Math.abs(local[0][1] - local[1][1]) > h * 0.15 || Math.abs(local[2][1] - local[3][1]) > h * 0.15) return local
  if (Math.abs(topW - botW) > w * 0.2) return local
  const t = Math.min(0.48, Math.max(0.18, 18 / h))
  const rightUnderarm = [local[1][0] + (local[2][0] - local[1][0]) * t, local[1][1] + (local[2][1] - local[1][1]) * t]
  const leftUnderarm = [local[0][0] + (local[3][0] - local[0][0]) * t, local[0][1] + (local[3][1] - local[0][1]) * t]
  return [local[0], local[1], rightUnderarm, local[2], local[3], leftUnderarm]
}

function turnAngleDeg(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1]
  const vx = c[0] - b[0], vy = c[1] - b[1]
  const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy)
  if (lu < 1e-6 || lv < 1e-6) return 0
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)))
  return (Math.acos(cos) * 180) / Math.PI
}

function deriveTorsoEdgeInstructions(outline, { includeTop, necklineEndIdx, sideEndIdx } = {}) {
  const n = outline.length
  const half = Math.floor(n / 2) // unfoldPiece is symmetric: n = 2*(orig-1)
  let rightHemIdx = 1, rightHemY = -Infinity
  for (let i = 1; i <= half; i++) if (outline[i][1] > rightHemY) { rightHemY = outline[i][1]; rightHemIdx = i }
  let leftHemIdx = half + 1, leftHemY = -Infinity
  for (let i = half + 1; i < n; i++) if (outline[i][1] > leftHemY) { leftHemY = outline[i][1]; leftHemIdx = i }

  // Unfolded curved skirt / hip panels (`womens_dress` skirt_front/back, ballet skirts):
  // isolate the true side seam from the outer waist corner down to the outer hem corner
  // so curved waist or hem contours are never absorbed into side seams.
  if (!includeTop && necklineEndIdx == null && sideEndIdx == null && n >= 8 && Math.abs(outline[0][0]) < 1e-3 && Math.abs(outline[half][0]) < 1e-3) {
    let sMinY = Infinity, sMaxY = -Infinity
    for (let i = 0; i <= half; i++) {
      if (outline[i][1] < sMinY) sMinY = outline[i][1]
      if (outline[i][1] > sMaxY) sMaxY = outline[i][1]
    }
    const spanH = Math.max(1, sMaxY - sMinY)
    let topCorner = 1, bestTopX = -Infinity
    for (let i = 1; i <= Math.max(1, half - 2); i++) {
      if (outline[i][1] <= sMinY + spanH * 0.20 && outline[i][0] > bestTopX) {
        bestTopX = outline[i][0]
        topCorner = i
      }
    }
    let botCorner = rightHemIdx
    for (let i = topCorner + 1; i <= half - 1; i++) {
      if (outline[i][1] >= sMaxY - spanH * 0.08) {
        botCorner = i
        break
      }
    }
    if (botCorner > topCorner && n - topCorner > n - botCorner) {
      return [
        { name: 'rightSide', from: topCorner, to: botCorner },
        { name: 'leftSide', from: n - botCorner, to: n - topCorner },
      ]
    }
  }

  const rightSideEnd = sideEndIdx != null ? sideEndIdx : rightHemIdx
  const leftSideStart = sideEndIdx != null ? n - sideEndIdx : leftHemIdx
  const h = Math.max(1, rightHemY - outline[0][1])
  const cx0 = outline[0][0]
  const hasNeckStep = includeTop &&
    necklineEndIdx == null &&
    rightSideEnd >= 3 &&
    Math.abs(outline[half][0] - cx0) <= Math.max(2, Math.abs(outline[1][0] - cx0) * 0.35) &&
    outline[1][0] > cx0 + 2 &&
    outline[2][0] > outline[1][0] + 4 &&
    Math.abs(outline[2][1] - outline[0][1]) <= h * 0.16 &&
    Math.abs((outline[1][0] - cx0) + (outline[n - 1][0] - cx0)) < 1

  const rightTopFrom = hasNeckStep ? 1 : 0
  const rightTopTo = hasNeckStep ? 2 : 1
  const leftTopFrom = hasNeckStep ? n - 2 : n - 1
  const leftTopTo = hasNeckStep ? n - 1 : 0
  const rightNeckEnd = necklineEndIdx != null ? necklineEndIdx : rightTopTo
  const leftNeckEnd = necklineEndIdx != null ? n - necklineEndIdx : leftTopFrom

  const out = []
  if (includeTop) out.push({ name: 'rightTop', from: rightTopFrom, to: rightTopTo })
  if (rightNeckEnd !== rightSideEnd) out.push({ name: 'rightSide', from: rightNeckEnd, to: rightSideEnd })
  if (includeTop) out.push({ name: 'leftTop', from: leftTopFrom, to: leftTopTo })
  if (leftSideStart !== leftNeckEnd) out.push({ name: 'leftSide', from: leftSideStart, to: leftNeckEnd })
  return out
}

// When sleeves are present in the garment, splits an upper-body front/back panel's
// right and left contours into distinct shoulder (optional), armhole, and side-seam
// edges so the front armhole sews to sleeve capFront, the back armhole sews to
// sleeve capBack, and only the true underarm-to-hem side seams weld front-to-back.
function deriveSleevedTorsoEdges(outline, { includeTop, necklineEndIdx, sideEndIdx, edges, curves } = {}) {
  const n = outline.length
  const half = Math.floor(n / 2)
  let rightHemIdx = 1, rightHemY = -Infinity
  for (let i = 1; i <= half; i++) if (outline[i][1] > rightHemY) { rightHemY = outline[i][1]; rightHemIdx = i }
  let leftHemIdx = half + 1, leftHemY = -Infinity
  for (let i = half + 1; i < n; i++) if (outline[i][1] > leftHemY) { leftHemY = outline[i][1]; leftHemIdx = i }

  const rightSideEnd = sideEndIdx != null ? sideEndIdx : rightHemIdx
  const leftSideStart = sideEndIdx != null ? n - sideEndIdx : leftHemIdx
  if (rightSideEnd < 2 || leftSideStart >= n - 1) {
    return deriveTorsoEdgeInstructions(outline, { includeTop, necklineEndIdx, sideEndIdx })
  }

  let minY = Infinity, maxY = -Infinity
  for (let i = 0; i <= rightSideEnd; i++) {
    if (outline[i][1] < minY) minY = outline[i][1]
    if (outline[i][1] > maxY) maxY = outline[i][1]
  }
  const h = Math.max(1, maxY - minY)

  let crownIdx = 0, shoulderIdx = 1
  const cx0 = outline[0][0]
  const dx1 = outline[1][0] - cx0
  const dxLast = outline[n - 1][0] - cx0
  const unfoldedSymmetric = Math.abs(dx1 + dxLast) < Math.max(1, Math.abs(dx1) * 0.2) &&
    Math.abs(outline[1][1] - outline[n - 1][1]) < 1 &&
    Math.abs(outline[half][0] - cx0) < Math.max(1, Math.abs(dx1) * 0.35)
  const earlyDeclaredSide = (edges || []).find((e) => e && e.seamId && e.toIdx === rightSideEnd && e.fromIdx >= 0 && e.fromIdx < rightSideEnd)
  let declaredUnderarmOverride = null

  if (necklineEndIdx != null) {
    crownIdx = necklineEndIdx
    shoulderIdx = necklineEndIdx
    if (
      earlyDeclaredSide?.seamId === 'leotardSide' &&
      earlyDeclaredSide.fromIdx === crownIdx + 1 &&
      crownIdx + 2 < rightSideEnd
    ) {
      const p0 = outline[crownIdx], p1 = outline[crownIdx + 1], p2 = outline[crownIdx + 2]
      const sdx = p1[0] - p0[0], sdy = Math.abs(p1[1] - p0[1])
      if (sdx >= 3.0 && sdx > sdy * 1.35 && turnAngleDeg(p0, p1, p2) >= 26) {
        shoulderIdx = crownIdx + 1
        declaredUnderarmOverride = shoulderIdx + 1
      }
    }
  } else {
    let minIdx = 0
    for (let i = 1; i < rightSideEnd; i++) {
      if (outline[i][1] < outline[minIdx][1] - 1e-4) minIdx = i
    }
    // Scooped/curved neckline: center-front/back (index 0) sits deeper than the
    // high-point shoulder (minIdx > 0), so leave 0 -> minIdx free as the neck hole.
    if (minIdx > 0 && outline[0][1] > outline[minIdx][1] + 0.4) {
      crownIdx = minIdx
      shoulderIdx = minIdx
      if (minIdx + 1 < rightSideEnd - 1) {
        const p0 = outline[minIdx], p1 = outline[minIdx + 1], p2 = outline[minIdx + 2]
        const dx = p1[0] - p0[0], dy = Math.abs(p1[1] - p0[1])
        if (p1[1] <= minY + h * 0.16 && dx > dy && turnAngleDeg(p0, p1, p2) >= 26) {
          shoulderIdx = minIdx + 1
        }
      }
      if (shoulderIdx === minIdx && minIdx >= 2 && outline[minIdx][0] - outline[minIdx - 1][0] >= 2.0) {
        crownIdx = minIdx - 1
      }
    } else if (
      unfoldedSymmetric &&
      rightSideEnd >= 3 &&
      dx1 > 2 &&
      outline[2][0] > outline[1][0] + 4 &&
      Math.abs(outline[2][1] - outline[0][1]) <= h * 0.16
    ) {
      // Leave 0 -> 1 (and n-1 -> 0) open as the neck hole; sew 1 -> 2 (and n-2 -> n-1) as shoulder seams
      crownIdx = 1
      shoulderIdx = 2
    } else {
      crownIdx = 0
      shoulderIdx = 1
    }
  }

  // Locate underarmIdx along shoulderIdx + 1 .. rightSideEnd - 1:
  // 1) Authoritative declared side seam ending at rightSideEnd (library.js, leotards, ref_b_tee).
  let underarmIdx = declaredUnderarmOverride
  const declaredSide = earlyDeclaredSide && earlyDeclaredSide.fromIdx >= shoulderIdx
    ? earlyDeclaredSide
    : null
  if (underarmIdx == null && declaredSide) {
    underarmIdx = declaredSide.fromIdx
  }
  // 2) If declaredSide starts right at shoulderIdx (e.g. lower body below a separate yoke),
  //    this panel sits below the armhole and has no armhole of its own.
  if (underarmIdx === shoulderIdx) {
    return deriveTorsoEdgeInstructions(outline, { includeTop, necklineEndIdx, sideEndIdx })
  }
  if (underarmIdx == null) {
    if (shoulderIdx + 1 >= rightSideEnd) {
      return deriveTorsoEdgeInstructions(outline, { includeTop, necklineEndIdx, sideEndIdx })
    }
    if (shoulderIdx + 2 === rightSideEnd) {
      underarmIdx = shoulderIdx + 1
    } else {
      const armCurve = (curves || outline.curves || []).find(
        (c) => c && c.fromIdx >= crownIdx && c.fromIdx <= shoulderIdx + 1 && c.toIdx > shoulderIdx && c.toIdx < rightSideEnd && outline[c.toIdx][1] <= minY + h * 0.6
      )
      if (armCurve) {
        underarmIdx = armCurve.toIdx
      } else {
        const cands = []
        for (let i = shoulderIdx + 1; i < rightSideEnd; i++) {
          if (outline[i][1] <= minY + h * 0.58) cands.push(i)
        }
        if (!cands.length) {
          underarmIdx = shoulderIdx + 1
        } else {
          const peak = cands.find((i) => outline[i + 1][0] <= outline[i][0] + 0.5 && outline[i][1] > outline[shoulderIdx][1] + 2.0)
          const subdividedRobeUnderarm = peak == null && cands.length >= 2 &&
            outline[cands[0]][1] - outline[shoulderIdx][1] >= 12 &&
            outline[cands[0]][1] - outline[shoulderIdx][1] <= 26 &&
            outline[cands[1]][1] - outline[shoulderIdx][1] > 32
          underarmIdx = peak != null ? peak : (subdividedRobeUnderarm ? cands[0] : cands[cands.length - 1])
        }
      }
    }
  }

  // Split smooth shoulder+armhole Bezier curves (e.g. library.js plainBodicePanel)
  // at the outer shoulder crest so shoulder seams form and armhole length matches sleeves.
  if (
    shoulderIdx === crownIdx && necklineEndIdx == null && underarmIdx - shoulderIdx >= 5 &&
    outline[underarmIdx][1] - outline[shoulderIdx][1] >= 8 &&
    outline[shoulderIdx + 2][1] - outline[shoulderIdx][1] <= 4.5 &&
    outline[shoulderIdx + 2][0] - outline[shoulderIdx][0] >= 3.0 &&
    outline[shoulderIdx + 2][0] < outline[underarmIdx][0] - 2.5 &&
    !edges?.some((e) => e && e.seamId && e.fromIdx >= shoulderIdx && e.toIdx <= shoulderIdx + 2)
  ) {
    shoulderIdx = shoulderIdx + 2
  }

  // Mirror right-side landmarks to the left half. Unfolded fold pieces satisfy
  // mirror(i) = n - i (with 0 -> 0); full-width symmetric rectangles (e.g. 6-pt
  // subdivided rectangle) map leftSide (4->5) and leftArmhole (5->0).
  let leftUnderarmIdx, leftShoulderIdx, leftCrownIdx
  if (unfoldedSymmetric) {
    leftUnderarmIdx = n - underarmIdx
    leftShoulderIdx = n - shoulderIdx
    leftCrownIdx = crownIdx === 0 ? 0 : n - crownIdx
  } else {
    // Full-width non-unfolded symmetric piece (e.g. [topL(0), topR(1), underR(2), botR(3), botL(4), underL(5)])
    leftShoulderIdx = 0
    leftCrownIdx = 0
    leftUnderarmIdx = leftSideStart + 1 < n ? leftSideStart + 1 : null
    for (let i = leftSideStart + 1; i < n; i++) {
      if (Math.abs(outline[i][1] - outline[underarmIdx][1]) < h * 0.15) { leftUnderarmIdx = i; break }
    }
    if (leftUnderarmIdx == null || leftUnderarmIdx <= leftSideStart) {
      return deriveTorsoEdgeInstructions(outline, { includeTop, necklineEndIdx, sideEndIdx })
    }
  }

  const out = []
  if (includeTop && shoulderIdx > crownIdx && unfoldedSymmetric) {
    out.push({ name: 'rightTop', from: crownIdx, to: shoulderIdx })
  }
  if (underarmIdx > shoulderIdx) out.push({ name: 'rightArmhole', from: shoulderIdx, to: underarmIdx })
  if (rightSideEnd > underarmIdx) out.push({ name: 'rightSide', from: underarmIdx, to: rightSideEnd })
  if (leftUnderarmIdx > leftSideStart) out.push({ name: 'leftSide', from: leftSideStart, to: leftUnderarmIdx })
  if (leftShoulderIdx !== leftUnderarmIdx) out.push({ name: 'leftArmhole', from: leftUnderarmIdx, to: leftShoulderIdx })
  if (includeTop && shoulderIdx > crownIdx && unfoldedSymmetric) {
    out.push({ name: 'leftTop', from: leftShoulderIdx, to: leftCrownIdx })
  }
  return out
}

// Extracts shoulder, armhole, and outer side-seam spans on a princess side panel
// (`bodice-front-side` / `bodice-back-side`), whose index 0..pEnd is the declared
// princess curve (hem -> inner shoulder) and pEnd..n-1 walks shoulder -> armhole -> side.
function derivePrincessSideExtraEdges(local, edges, curves) {
  const n = local.length
  const pEdge = edges?.[0]
  if (!pEdge || pEdge.fromIdx !== 0 || !(pEdge.toIdx > 0 && pEdge.toIdx < n - 2)) return null
  const pEnd = pEdge.toIdx
  const { minY, maxY } = bbox(local)
  const h = Math.max(1, maxY - minY)
  const hasShoulderStep = pEnd + 1 < n - 2 &&
    local[pEnd + 1][0] > local[pEnd][0] + 0.5 &&
    local[pEnd + 1][1] <= local[pEnd][1] + h * 0.08
  const shoulderTip = hasShoulderStep ? pEnd + 1 : pEnd
  if (shoulderTip + 1 >= n - 1) return null

  let underarmIdx = null
  const armCurve = (curves || local.curves || []).find(
    (c) => c && c.fromIdx === shoulderTip && c.toIdx > shoulderTip && c.toIdx < n - 1
  )
  if (armCurve) {
    underarmIdx = armCurve.toIdx
  } else {
    let bestX = -Infinity
    for (let i = shoulderTip + 1; i < n - 1; i++) {
      if (local[i][1] <= minY + h * 0.6 && local[i][0] > bestX) {
        bestX = local[i][0]
        underarmIdx = i
      }
    }
  }
  if (underarmIdx == null || underarmIdx <= shoulderTip || underarmIdx >= n - 1) return null

  const out = []
  if (shoulderTip > pEnd) out.push({ name: 'shoulder', fromIdx: pEnd, toIdx: shoulderTip })
  out.push({ name: 'armhole', fromIdx: shoulderTip, toIdx: underarmIdx })
  out.push({ name: 'outerSide', fromIdx: underarmIdx, toIdx: n - 1 })
  return out
}

function deriveGoreSideEdges(outline) {
  const n = outline.length
  if (n < 4) return null
  const { minY, maxY } = bbox(outline)
  const h = Math.max(1e-4, maxY - minY)
  const topTol = minY + h * 0.10
  const botTol = maxY - h * 0.10
  let rTop = -1, rTopX = -Infinity
  let rBot = -1, rBotX = -Infinity
  let lBot = -1, lBotX = Infinity
  let lTop = -1, lTopX = Infinity
  for (let i = 0; i < n; i++) {
    const [x, y] = outline[i]
    if (y <= topTol) {
      if (x > rTopX) { rTopX = x; rTop = i }
      if (x < lTopX) { lTopX = x; lTop = i }
    }
    if (y >= botTol) {
      if (x > rBotX) { rBotX = x; rBot = i }
      if (x < lBotX) { lBotX = x; lBot = i }
    }
  }
  if (rTop < 0 || rBot < 0 || lBot < 0 || lTop < 0) return null
  if (new Set([rTop, rBot, lBot, lTop]).size !== 4) return null
  const stepsR = (rBot - rTop + n) % n
  const stepsL = (lTop - lBot + n) % n
  if (stepsR < 1 || stepsL < 1 || stepsR + stepsL > n - 2) return null
  return [
    { name: 'goreRight', from: rTop, to: rBot },
    { name: 'goreLeft', from: lBot, to: lTop },
  ]
}

function edgeArcLen(outline, fromIdx, toIdx) {
  const n = outline.length
  let i = fromIdx, len = 0, guard = 0
  while (i !== toIdx) {
    const nxt = (i + 1) % n
    len += Math.hypot(outline[nxt][0] - outline[i][0], outline[nxt][1] - outline[i][1])
    i = nxt
    if (++guard > n) break
  }
  return len
}

function deriveSportBraSideEdges(outline) {
  const n = outline.length
  const half = Math.floor(n / 2)
  if (n < 6) return []
  let rightHemIdx = 1, rightHemY = -Infinity
  for (let i = 1; i <= half; i++) if (outline[i][1] > rightHemY) { rightHemY = outline[i][1]; rightHemIdx = i }
  let leftHemIdx = half + 1, leftHemY = -Infinity
  for (let i = half + 1; i < n; i++) if (outline[i][1] > leftHemY) { leftHemY = outline[i][1]; leftHemIdx = i }
  let underarmIdx = -1, bestX = -Infinity
  for (let i = 1; i < rightHemIdx; i++) {
    if (outline[i][0] > bestX) { bestX = outline[i][0]; underarmIdx = i }
  }
  if (underarmIdx <= 0 || underarmIdx >= rightHemIdx) return []
  const leftUnderarmIdx = n - underarmIdx
  if (leftUnderarmIdx <= leftHemIdx) return []
  return [
    { name: 'rightSide', from: underarmIdx, to: rightHemIdx },
    { name: 'leftSide', from: leftHemIdx, to: leftUnderarmIdx },
  ]
}

// Picks the vertex `k` along `fromIdx .. toIdx - minTailSegs` whose cumulative
// Euclidean arc length is closest to `totalArc * targetFrac`.
function pickArcSplitIndex(outline, fromIdx, toIdx, targetFrac, minTailSegs = 1) {
  if (!outline?.length || toIdx - fromIdx < 2) return fromIdx + 1
  const maxIdx = Math.max(fromIdx + 1, toIdx - minTailSegs)
  const cum = [0]
  for (let i = fromIdx; i < toIdx; i++) {
    const a = outline[i], b = outline[i + 1]
    cum.push(cum[cum.length - 1] + (a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0))
  }
  const total = cum[cum.length - 1]
  if (!(total > 1e-4)) return fromIdx + Math.max(1, Math.round((toIdx - fromIdx) * targetFrac))
  const want = total * targetFrac
  let bestIdx = fromIdx + 1, bestErr = Infinity
  for (let k = fromIdx + 1; k <= maxIdx; k++) {
    const err = Math.abs(cum[k - fromIdx] - want)
    if (err < bestErr) { bestErr = err; bestIdx = k }
  }
  return bestIdx
}

// Inserts sorted fractional intermediate vertices `tList` in `(0, 1)` along
// segment `segStart -> (segStart + 1) % pts.length` and shifts authored edge
// indices strictly beyond `segStart` (including pre-unfolded `>= pts.length` indices).
function insertSegmentSubdivisions(pts, edges, segStart, tList) {
  const n = pts.length
  if (!n || segStart < 0 || segStart >= n || !tList.length) return { outline: pts, edges }
  const nextIdx = (segStart + 1) % n
  const a = pts[segStart], b = pts[nextIdx]
  const inserted = tList.map((t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
  const outline = [...pts.slice(0, segStart + 1), ...inserted, ...pts.slice(segStart + 1)]
  const add = inserted.length
  const preUnfoldLen = 2 * (n - 1)
  const shiftIdx = (idx) => {
    if (idx <= segStart) return idx
    if (idx < n) return idx + add
    // Pre-unfolded mirrored index `U - k` shifts by +add when `k > segStart`,
    // and by +2*add when `k <= segStart` (`idx >= preUnfoldLen - segStart`).
    return idx >= preUnfoldLen - segStart ? idx + 2 * add : idx + add
  }
  const adjEdges = edges?.map((e) => (!e ? e : { ...e, fromIdx: shiftIdx(e.fromIdx), toIdx: shiftIdx(e.toIdx) }))
  return { outline, edges: adjEdges }
}

const ZONE_FLIP = { frontPanel: 'hipPanelFront', backPanel: 'hipPanelBack', hipPanelFront: 'frontPanel', hipPanelBack: 'backPanel' }

function getGoreRingAngle(text) {
  if (/\bback_0\b|\(back\)/i.test(text)) return -Math.PI
  if (/\bright_0(?:_1)?\b|\(right_0\)/i.test(text)) return -0.75 * Math.PI
  if (/\bright_1(?:_2)?\b|\(right_1\)/i.test(text)) return -0.50 * Math.PI
  if (/\bright_2(?:_3)?\b|\(right_2\)/i.test(text)) return -0.25 * Math.PI
  if (/\bfront_7\b|\(front\)/i.test(text)) return 0
  if (/\bleft_2(?:_6)?\b|\(left_2\)/i.test(text)) return 0.25 * Math.PI
  if (/\bleft_1(?:_5)?\b|\(left_1\)/i.test(text)) return 0.50 * Math.PI
  if (/\bleft_0(?:_4)?\b|\(left_0\)/i.test(text)) return 0.75 * Math.PI
  return null
}

function analyzeNonBilateralLegCrotch(outline, side) {
  const { minX, maxX, minY, maxY } = bbox(outline)
  const h = Math.max(1e-4, maxY - minY)
  const midX = 0.5 * (minX + maxX)
  let bestPt = null
  let bestScore = -Infinity
  for (const pt of outline) {
    const fracY = (pt[1] - minY) / h
    if (fracY < 0.12 || fracY > 0.85) continue
    const score = Math.abs(pt[0] - midX) - 0.1 * Math.abs(fracY - 0.45) * h
    if (score > bestScore) { bestScore = score; bestPt = pt }
  }
  if (!bestPt) return null
  const sMedial = bestPt[0] >= midX ? 1 : -1
  return {
    crotchYCm: bestPt[1] - minY,
    flipU: sMedial * side > 0,
  }
}

function findShortVerticalBeltEnds(outline) {
  const n = outline.length
  if (n < 4) return null
  const { minX, maxX, minY, maxY } = bbox(outline)
  const h = maxY - minY
  if (h <= 1e-4 || (maxX - minX) <= h * 1.5) return null
  let rEdge = null, lEdge = null
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const a = outline[i], b = outline[j]
    if (Math.abs(b[1] - a[1]) < h * 0.4) continue
    const avgX = 0.5 * (a[0] + b[0])
    if (avgX >= maxX - 1.5 && !rEdge) rEdge = { fromIdx: i, toIdx: j }
    else if (avgX <= minX + 1.5 && !lEdge) lEdge = { fromIdx: i, toIdx: j }
  }
  return (rEdge && lEdge) ? { rEdge, lEdge } : null
}

function resolveEffectivePlacement(p, resolved, pairGoresAsHipPanels, hasUpperPanels = true) {
  const label = (p.label && p.label.en) || p.id || ''
  const bilingualLabel = `${label} ${(p.label && p.label.ar) || ''}`
  const bilingual = `${bilingualLabel} ${p.id || ''}`
  const schemaRole = resolved.role
  let declared = pairGoresAsHipPanels && schemaRole === 'skirt-front-gore'
    ? 'hipPanelFront'
    : pairGoresAsHipPanels && schemaRole === 'skirt-back-gore'
      ? 'hipPanelBack'
      : resolved.placement
  const cutOnFold = p.cutOnFold ?? resolved.cutOnFold
  if (schemaRole === 'belt' && (
    /\bhalf[-\s]*belt\b|\bback[-\s]*belt\b|back\s*belt|martingale|نصف\s*حزام|حزام\s*خلفي/i.test(bilingualLabel) ||
    (/backbelt/i.test(p.id || '') && !/tie\s*belt|waist\s*belt/i.test(bilingualLabel))
  )) {
    declared = 'attachWaistBack'
  }
  if (!hasUpperPanels && (schemaRole === 'placket-facing' || schemaRole === 'facing' || schemaRole === 'lapel-facing')) {
    declared = 'attachWaistBack'
  }
  if (schemaRole === 'elastic-band') {
    if (/waist|خصر|كمر|waistelastic/i.test(bilingual)) {
      declared = 'attachWaist'
    } else if (/underbust|band\s*elastic|bandelastic|\bbra\b|صدرية/i.test(bilingual)) {
      declared = 'attachUnderbust'
    }
  } else if (schemaRole === 'lining' && /gusset|crotch|دكة/i.test(bilingual)) {
    declared = 'attachCrotch'
  } else if (schemaRole === 'other' || schemaRole === 'pocket') {
    if (!/underarm|إبط/i.test(bilingual) && /crotch|gusset|دكة\s*الجسم/i.test(bilingual)) {
      declared = 'attachCrotch'
    } else if (/neckline\s*binding|keyhole\s*binding|armhole\s*binding|تحبيك\s*(?:فتحة\s*الرقبة|فتحة\s*القفل|حلقة\s*الكم)/i.test(bilingual)) {
      declared = 'attachNeck'
    } else if (/leg\s*opening\s*binding|تحبيك\s*فتحة\s*الساق/i.test(bilingual)) {
      declared = 'attachHem'
    } else if (/cross[-\s]?back\s*strap|\bstrap\b|حزام\s*الظهر|حمالة/i.test(bilingual)) {
      declared = 'attachStrap'
    } else if (/mesh\s*back|back\s*panel|لوحة\s*شبك\s*خلفية/i.test(bilingual)) {
      declared = 'attachBodyBack'
    } else if (/center\s*bridge|\bbridge\b|الجسر\s*الأوسط/i.test(bilingual)) {
      declared = 'attachBust'
    }
  } else if (schemaRole === 'band' && cutOnFold) {
    if (/front|أمام/i.test(bilingual)) declared = 'frontPanel'
    else if (/back|خلف/i.test(bilingual)) declared = 'backPanel'
  }
  return (p.bodyZone && p.bodyZone !== resolved.zone && ZONE_FLIP[declared])
    ? ZONE_FLIP[declared]
    : declared
}

const FABRIC_NAME_TO_ID = new Set(FABRIC_IDS)

const SLEEVE_ROLES = new Set(['sleeve', 'cap-sleeve', 'puff-sleeve', 'butterfly-sleeve'])
// Roles that get bilateral duplication but NOT auto-seamed (drape from
// placement + gravity alone this pass — see pattern/roles.js's header for
// the "unstitched but well-placed" precedent this follows).
const UNSEAMED_BILATERAL_ROLES = new Set(['hood', 'godet'])

const UNTWISTABLE_ROLES = new Set([
  'frontPanel', 'backPanel', 'hipPanelFront', 'hipPanelBack',
  'legFront', 'legBack', 'goreFront', 'goreBack', 'goreSideLeft', 'goreSideRight',
  'attachNeck', 'attachHem', 'attachBust', 'attachUnderbust', 'attachStrap', 'sleeve',
])

function resolveGoreSeamTargets(goreByRole, edgeInstructions, seamInstructions, pushClaimedEdge, pairGoresAsHipPanels, placementHints = null) {
  if (pairGoresAsHipPanels) return
  if (
    goreByRole.goreFront.length === 1 && goreByRole.goreSideRight.length === 1 &&
    goreByRole.goreBack.length === 1 && goreByRole.goreSideLeft.length === 1 &&
    !Object.values(goreByRole).some(([g]) => g.hasAuthoredEdges)
  ) {
    const ring = [goreByRole.goreFront[0], goreByRole.goreSideRight[0], goreByRole.goreBack[0], goreByRole.goreSideLeft[0]]
    const derived = ring.map((g) => deriveGoreSideEdges(g.outline))
    if (derived.every(Boolean)) {
      const pairs = [
        [0, 1, 'front_to_sideRight'],
        [1, 2, 'sideRight_to_back'],
        [2, 3, 'back_to_sideLeft'],
        [3, 0, 'sideLeft_to_front'],
      ]
      const valid = pairs.every(([ai, bi]) => {
        const aLen = edgeArcLen(ring[ai].outline, derived[ai][0].from, derived[ai][0].to)
        const bLen = edgeArcLen(ring[bi].outline, derived[bi][1].from, derived[bi][1].to)
        return Math.min(aLen, bLen) > 1e-3 && Math.max(aLen, bLen) / Math.min(aLen, bLen) <= 1.75
      })
      if (valid) {
        ring.forEach((g, idx) => {
          if (placementHints) placementHints[g.id] = { ...(placementHints[g.id] || {}), goreSpan: Math.PI * 0.48 }
          for (const e of derived[idx]) pushClaimedEdge(g.id, e.name, e.from, e.to, g.outline.length)
        })
        for (const [ai, bi, tag] of pairs) {
          seamInstructions.push({
            id: `goreRing_${tag}`,
            a: { piece: ring[ai].id, edge: 'goreRight' },
            b: { piece: ring[bi].id, edge: 'goreLeft' },
            reverse: true,
          })
        }
      }
    }
    return
  }

  if (
    goreByRole.goreFront.length === 1 && goreByRole.goreBack.length === 1 &&
    goreByRole.goreSideRight.length === 0 && goreByRole.goreSideLeft.length === 0 &&
    !goreByRole.goreFront[0].hasAuthoredEdges && !goreByRole.goreBack[0].hasAuthoredEdges
  ) {
    const gf = goreByRole.goreFront[0], gb = goreByRole.goreBack[0]
    const df = deriveGoreSideEdges(gf.outline), db = deriveGoreSideEdges(gb.outline)
    if (df && db) {
      const lenFR = edgeArcLen(gf.outline, df[0].from, df[0].to)
      const lenFL = edgeArcLen(gf.outline, df[1].from, df[1].to)
      const lenBR = edgeArcLen(gb.outline, db[0].from, db[0].to)
      const lenBL = edgeArcLen(gb.outline, db[1].from, db[1].to)
      const ratioOk = (x, y) => Math.min(x, y) > 1e-3 && Math.max(x, y) / Math.min(x, y) <= 1.45
      if (ratioOk(lenFR, lenBL) && ratioOk(lenFL, lenBR)) {
        if (placementHints) {
          placementHints[gf.id] = { ...(placementHints[gf.id] || {}), goreSpan: Math.PI * 0.94 }
          placementHints[gb.id] = { ...(placementHints[gb.id] || {}), goreSpan: Math.PI * 0.94 }
        }
        for (const e of df) pushClaimedEdge(gf.id, e.name, e.from, e.to, gf.outline.length)
        for (const e of db) pushClaimedEdge(gb.id, e.name, e.from, e.to, gb.outline.length)
        seamInstructions.push(
          { id: 'gorePair_right', a: { piece: gf.id, edge: 'goreRight' }, b: { piece: gb.id, edge: 'goreLeft' }, reverse: true },
          { id: 'gorePair_left', a: { piece: gf.id, edge: 'goreLeft' }, b: { piece: gb.id, edge: 'goreRight' }, reverse: true },
        )
      }
    }
  }
}

// The single entry point. Never throws — always returns a best-effort
// result; anything it couldn't use is in `skipped` with a human-readable
// reason, ready to surface near the "Garment:" label.
export function convertAppPattern(payload) {
  const rawPieces = []
  const roles = {}
  const edgeInstructions = [] // {pieceId, edgeName, fromIdx, toIdx}
  const seamInstructions = [] // full seam objects, same shape as TSHIRT_SEAMS
  const recognized = []
  const skipped = []
  const placementHints = {}

  const bySlot = { frontPanel: [], backPanel: [], hipPanelFront: [], hipPanelBack: [] }
  const princessCenters = { front: null, back: null }
  const princessSides = { front: [], back: [] }
  const goreByRole = { goreFront: [], goreSideRight: [], goreBack: [], goreSideLeft: [] }
  const sleeves = []
  const twoPieceSleeves = { upper: [], under: [] }
  const openFrontPairs = []
  const leoColorBlockYokes = { front: null, back: null }
  const layeredFronts = []
  const layeredBacks = []
  const vestFronts = []
  const vestBacks = []
  const peplumFronts = []
  const peplumBacks = []
  const closedBlazerFrontPairs = []
  let briefFrontId = null
  let briefBackId = null
  let briefWaistId = null
  let briefLegPair = null
  const briefGussets = []
  let sportBraFrontId = null
  let sportBraBackId = null
  let sportBraBandId = null
  let jacketOuterFront = null // { rId, lId, rShoulderEdge, rArmEdge, rArmLowerEdge, lShoulderEdge, lArmEdge, lArmLowerEdge }
  let jacketOuterBack = null  // { pieceId, rShoulderEdge, rArmEdge, rArmLowerEdge, lShoulderEdge, lArmEdge, lArmLowerEdge }
  let wrapCoatFrontR = null
  let wrapCoatFrontL = null
  let wrapCoatBack = null
  const seamIdEdges = {} // seamId -> [{pieceId, fromIdx, toIdx, reverse, cutOnFold}] — resolved into seams after the main loop

  const claimedIndices = {} // pieceId -> Set<pointIdx>
  function edgeIndexSet(outlineLen, fromIdx, toIdx) {
    const idxs = new Set()
    let i = fromIdx, guard = 0
    while (true) {
      idxs.add(i)
      if (i === toIdx) break
      i = (i + 1) % outlineLen
      if (++guard > outlineLen) break // malformed — bail rather than loop forever
    }
    return idxs
  }
  function pushEdge(pieceId, edgeName, from, to) {
    edgeInstructions.push({ pieceId, edgeName, fromIdx: from, toIdx: to })
  }
  function pushClaimedEdge(pieceId, edgeName, from, to, outlineLen) {
    pushEdge(pieceId, edgeName, from, to)
    const set = (claimedIndices[pieceId] ||= new Set())
    for (const i of edgeIndexSet(outlineLen, from, to)) set.add(i)
  }
  function hasInteriorOverlap(pid, len, fromIdx, toIdx) {
    const claimed = claimedIndices[pid]
    if (!claimed) return false
    for (const idx of edgeIndexSet(len, fromIdx, toIdx)) {
      if (claimed.has(idx) && idx !== fromIdx && idx !== toIdx) return true
    }
    return false
  }
  function addOrientedSeam(seamId, pieceA, edgeA, pieceB, edgeB, forceReverse = null, preferHorizontal = false) {
    const pA = rawPieces.find((p) => p.id === pieceA)
    const pB = rawPieces.find((p) => p.id === pieceB)
    const eA = edgeInstructions.find((e) => e.pieceId === pieceA && e.edgeName === edgeA)
    const eB = edgeInstructions.find((e) => e.pieceId === pieceB && e.edgeName === edgeB)
    if (!pA || !pB || !eA || !eB) return
    let rev = forceReverse
    if (rev === null) {
      const dxA = pA.outline[eA.toIdx][0] - pA.outline[eA.fromIdx][0]
      const dyA = pA.outline[eA.toIdx][1] - pA.outline[eA.fromIdx][1]
      const dxB = pB.outline[eB.toIdx][0] - pB.outline[eB.fromIdx][0]
      const dyB = pB.outline[eB.toIdx][1] - pB.outline[eB.fromIdx][1]
      if (!preferHorizontal && Math.abs(dyA) > 0.05 && Math.abs(dyB) > 0.05) {
        // Armhole-to-sleeve-cap seams MUST always align vertically (shoulder end <-> capTop, underarm <-> underarm)
        rev = dyA * dyB < 0
      } else {
        rev = dxA * dxB < 0
      }
    }
    seamInstructions.push({ id: seamId, a: { piece: pieceA, edge: edgeA }, b: { piece: pieceB, edge: edgeB }, reverse: Boolean(rev) })
  }

  function pushSeamIdEdges(pieceId, edgesArr, outlineLen, meta = {}) {
    if (!edgesArr) return
    const claimed = claimedIndices[pieceId]
    for (const e of edgesArr) {
      if (!e || !e.seamId) continue
      if (claimed && outlineLen != null) {
        const want = edgeIndexSet(outlineLen, e.fromIdx, e.toIdx)
        let overlaps = false
        for (const i of want) { if (claimed.has(i) && i !== e.fromIdx && i !== e.toIdx) { overlaps = true; break } }
        if (overlaps) continue
      }
      pushEdge(pieceId, `seamId_${e.seamId}`, e.fromIdx, e.toIdx)
      if (outlineLen != null) { const set = (claimedIndices[pieceId] ||= new Set()); for (const i of edgeIndexSet(outlineLen, e.fromIdx, e.toIdx)) set.add(i) }
      ; (seamIdEdges[e.seamId] ||= []).push({ pieceId, fromIdx: e.fromIdx, toIdx: e.toIdx, reverse: e.reverse, cutOnFold: Boolean(meta.cutOnFold) })
    }
  }

  const allInputPieces = (payload.pieces || []).map((p, idx) => (p && (!p.id || !p.label)) ? { ...p, id: p.id || p.key || `p_${idx}`, label: p.label || p.name } : p)
  const hasSleeves = allInputPieces.some((p) => {
    if (p.visible === false) return false
    const r = resolveSchemaRole(p.role)
    if (r) return SLEEVE_ROLES.has(r.role) || r.role === 'sleeve-upper'
    const label = (p.label && p.label.en) || p.id
    return classifyLegacy(label, (p.label && p.label.ar) || '') === 'sleeve'
  })

  const activePieces = allInputPieces.filter((p) => p.visible !== false)
  const hasUpperPanels = activePieces.some((p) => {
    const r = resolveSchemaRole(p.role)
    if (r) {
      return (
        r.placement === 'frontPanel' ||
        r.placement === 'backPanel' ||
        r.placement === 'attachBust' ||
        r.placement === 'attachUnderbust' ||
        SLEEVE_ROLES.has(r.role) ||
        r.role === 'sleeve-upper'
      )
    }
    const cls = classifyLegacy((p.label && p.label.en) || p.id || '', (p.label && p.label.ar) || '')
    return cls === 'bodice-front' || cls === 'bodice-back' || cls === 'sleeve'
  })
  const hasBriefPanels = activePieces.some((p) => {
    const rn = resolveSchemaRole(p.role)?.role
    return rn === 'brief-front' || rn === 'brief-back'
  })
  const hasBriefWaistElastic = hasBriefPanels && activePieces.some((ap) => {
    const rn = resolveSchemaRole(ap.role)?.role
    const txt = `${(ap.label && ap.label.en) || ''} ${(ap.label && ap.label.ar) || ''} ${ap.id || ''}`
    return rn === 'elastic-band' && !(ap.bilateral ?? false) && /waist|خصر|كمر|waistelastic/i.test(txt) && ap.outline?.length === 4 && !ap.edges?.length
  })
  const hasBriefLegElastic = hasBriefPanels && activePieces.some((ap) => {
    const rn = resolveSchemaRole(ap.role)?.role
    const txt = `${(ap.label && ap.label.en) || ''} ${(ap.label && ap.label.ar) || ''} ${ap.id || ''}`
    return rn === 'elastic-band' && Boolean(ap.bilateral) && /leg\s*elastic|leg\s*opening|أستك.*ساق|legelastic/i.test(txt) && ap.outline?.length === 4 && !ap.edges?.length
  })
  let briefMeta = null
  if (hasBriefPanels) {
    const frontBrief = activePieces.find((p) => resolveSchemaRole(p.role)?.role === 'brief-front') ||
      activePieces.find((p) => resolveSchemaRole(p.role)?.role === 'brief-back')
    if (frontBrief?.outline?.length >= 8) {
      const loc = relocalize(frontBrief.outline)
      const be = frontBrief.edges?.find((e) => e?.seamId === 'briefSide')
      const { maxX, maxY } = bbox(loc)
      const bText = `${payload.designId || ''} ${payload.designName || ''} ${(frontBrief.label && frontBrief.label.en) || ''} ${(frontBrief.label && frontBrief.label.ar) || ''}`
      const sideTopY = be ? (loc[be.fromIdx]?.[1] ?? 1.2) : 1.2
      const sideBotY = be ? (loc[be.toIdx]?.[1] ?? 5.0) : 5.0
      const sideDY = Math.abs(sideBotY - sideTopY)
      const crotchDepthCm = Math.max(0, maxY - sideBotY)
      const isLeg15 = loc.length === 15
      const isTrunkOrBoxer = isLeg15 || /boxer|trunk|boyshort|بوكسر|ترنك|بويشورت/i.test(bText) || crotchDepthCm < maxX * 0.24
      const qScaleEst = Math.max(0.55, maxX / 23)
      const estLegExt = isTrunkOrBoxer ? Math.max(3.5, sideDY / qScaleEst - 5.2) : 0
      const pureSideDY = Math.max(2.5, (isLeg15 ? 5.2 : sideDY / qScaleEst))
      const riseCm = Math.max(6, Math.min(20, Math.round(pureSideDY / 0.44)))
      const crotchCornerY = isLeg15 ? (loc[13]?.[1] ?? (sideBotY - 3.0)) : maxY
      briefMeta = { riseCm, sideSeamYCm: sideBotY, crotchYCm: crotchCornerY, hasBriefLeg: isTrunkOrBoxer, legExtCm: estLegExt }
    }
  }
  const hasSleeveUnder = activePieces.some((p) => resolveSchemaRole(p.role)?.role === 'sleeve-under')
  const hasPrincessFrontSide = activePieces.some((p) => resolveSchemaRole(p.role)?.role === 'bodice-front-side')
  const hasPrincessBackSide = activePieces.some((p) => resolveSchemaRole(p.role)?.role === 'bodice-back-side')
  const hasPeplumPieces = activePieces.some((p) => {
    const rn = resolveSchemaRole(p.role)?.role
    return rn === 'peplum-front' || rn === 'peplum-back'
  })
  const sideGoreLefts = activePieces.filter((p) => resolveSchemaRole(p.role)?.role === 'skirt-side-gore-left')
  const sideGoreRights = activePieces.filter((p) => resolveSchemaRole(p.role)?.role === 'skirt-side-gore-right')
  const hasSideGores = sideGoreLefts.length + sideGoreRights.length > 0
  const frontGores = activePieces.filter((p) => resolveSchemaRole(p.role)?.role === 'skirt-front-gore')
  const backGores = activePieces.filter((p) => resolveSchemaRole(p.role)?.role === 'skirt-back-gore')
  const pairGoresAsHipPanels = !hasSideGores &&
    frontGores.length === 1 && backGores.length === 1 &&
    Boolean(frontGores[0].cutOnFold) && Boolean(backGores[0].cutOnFold) &&
    !frontGores[0].edges?.length && !backGores[0].edges?.length

  const allGorePieces = [...frontGores, ...backGores, ...sideGoreLefts, ...sideGoreRights]
  const ignoreSharedGoreSide = !pairGoresAsHipPanels &&
    frontGores.length === 1 && backGores.length === 1 &&
    (sideGoreLefts.length + sideGoreRights.length === 0 || (sideGoreLefts.length === 1 && sideGoreRights.length === 1)) &&
    allGorePieces.every((gp) => !gp.edges?.length || gp.edges.every((e) => !e?.seamId || e.seamId === 'goreSide'))

  const nonLiningSeamIds = new Set()
  const foldSeamIds = new Set()
  const foldBackCountBySeamId = {}
  const unmirroredFrontCountBySeamId = {}
  const unedgedFoldBackWidths = []
  for (const ap of activePieces) {
    const r = resolveSchemaRole(ap.role)
    const roleName = r?.role
    const isFold = Boolean(ap.cutOnFold ?? r?.cutOnFold)
    const isBilateral = Boolean(ap.bilateral ?? r?.bilateral)
    const effPlacement = r ? resolveEffectivePlacement(ap, r, pairGoresAsHipPanels, hasUpperPanels) : null
    if (isFold && roleName !== 'lining' && effPlacement === 'backPanel' && !ap.edges?.length && ap.outline?.length >= 3) {
      const { minX, maxX } = bbox(relocalize(ap.outline))
      unedgedFoldBackWidths.push(maxX - minX)
    }
    if (!Array.isArray(ap.edges)) continue
    for (const e of ap.edges) {
      if (!e?.seamId) continue
      if (roleName !== 'lining') nonLiningSeamIds.add(e.seamId)
      if (isFold && roleName !== 'lining') {
        foldSeamIds.add(e.seamId)
        if (effPlacement === 'backPanel') foldBackCountBySeamId[e.seamId] = (foldBackCountBySeamId[e.seamId] || 0) + 1
      } else if (!isFold && !isBilateral && effPlacement === 'frontPanel') {
        unmirroredFrontCountBySeamId[e.seamId] = (unmirroredFrontCountBySeamId[e.seamId] || 0) + 1
      }
    }
  }
  const hasFoldBackBySeamId = new Set(
    Object.keys(foldBackCountBySeamId).filter((sid) => foldBackCountBySeamId[sid] >= (unmirroredFrontCountBySeamId[sid] || 0))
  )

  const patternHasCollarStand = activePieces.some((ap) => resolveSchemaRole(ap.role)?.role === 'collar-stand')
  const neckTargetCm = Number(payload?.measurements?.neck) || (payload?.category === 'men' ? 40 : (payload?.category === 'women' ? 37 : 31))
  const beltTargetCm = (Number(payload?.measurements?.waist) || 72) * 1.08
  const singleHipPocketIds = new Set()
  {
    const nonChestPockets = activePieces.filter((ap) => {
      if (resolveSchemaRole(ap.role)?.role !== 'pocket') return false
      if (ap.cutOnFold || ap.bilateral != null || (ap.edges && ap.edges.length)) return false
      const nm = `${ap.id || ''} ${ap.key || ''} ${(ap.label && ap.label.en) || ''} ${(ap.label && ap.label.ar) || ''}`
      return !/\bchest\b|\bbreast\b|kangaroo|left|right|أيسر|أيمن|صدر|كنغر|front_?pocket|back_?pocket|in-seam|pocket\s*bag|inseam|مخفي/i.test(nm)
    })
    if (nonChestPockets.length === 1) singleHipPocketIds.add(nonChestPockets[0].id)
  }
  const seamIdCounts = {}
  for (const ap of activePieces) {
    if (!Array.isArray(ap.edges)) continue
    const roleName = resolveSchemaRole(ap.role)?.role
    for (const e of ap.edges) {
      if (!e?.seamId) continue
      if (roleName === 'lining' && nonLiningSeamIds.has(e.seamId)) continue
      if (ignoreSharedGoreSide && e.seamId === 'goreSide' && roleName?.startsWith('skirt-')) continue
      seamIdCounts[e.seamId] = (seamIdCounts[e.seamId] || 0) + 1
    }
  }

  for (const p of allInputPieces) {
    const label = (p.label && p.label.en) || p.id
    const resolved = resolveSchemaRole(p.role)

    if (!resolved) {
      // ---------- CLASSIFY_LEGACY path (unchanged from pre-WP-6, plus WP-49's explicit-zone correction) ----------
      const cls = applyBodyZoneOverride(classifyLegacy(label, (p.label && p.label.ar) || ''), p.bodyZone)
      if (cls && typeof cls === 'object') { skipped.push({ label, reason: cls.reason }); continue }
      const local = relocalize(p.outline)

      if (cls === 'sleeve') { sleeves.push({ id: p.id, label: p.label || label, labelEn: label, outline: local, color: p.color, bilateral: true, darts: p.darts }); continue }

      const slotKey = { 'bodice-front': 'frontPanel', 'bodice-back': 'backPanel', 'skirt-front': 'hipPanelFront', 'skirt-back': 'hipPanelBack' }[cls]
      const isSkirt = cls.startsWith('skirt')
      const fold = isFoldPiece(local)
      const armholeLocal = hasSleeves && !isSkirt
        ? (fold ? subdivideFoldBodiceArmhole(local) : subdivideFullRectBodiceArmhole(local))
        : local
      const baseLocal = fold && !isSkirt ? subdivideFoldBodiceNeckOpening(armholeLocal) : armholeLocal
      const outline = fold ? unfoldPiece(baseLocal) : baseLocal
      rawPieces.push({ id: p.id, label: p.label, outline, color: p.color, darts: p.darts })
      roles[p.id] = slotKey
      {
        const geo = hasSleeves && !isSkirt
          ? deriveSleevedTorsoEdges(outline, { includeTop: true, curves: p.curves || p.outline?.curves })
          : deriveTorsoEdgeInstructions(outline, { includeTop: !isSkirt })
        if (geo.some((e) => e.name === 'rightSide') && geo.some((e) => e.name === 'leftSide')) {
          bySlot[slotKey].push({ id: p.id, label })
          for (const e of geo) pushClaimedEdge(p.id, e.name, e.from, e.to, outline.length)
        }
      }
      recognized.push({ id: p.id, label })
      continue
    }

    // ---------- WP-6 metadata path: thin structural validation, trust the declared role ----------
    const { role: schemaRole } = resolved
    const cutOnFold = p.cutOnFold ?? resolved.cutOnFold
    const bilateral = p.bilateral ?? resolved.bilateral
    const edges = p.edges
    const necklineEndIdx = p.necklineEndIdx
    const sideEndIdx = p.sideEndIdx
    const autoTorsoSeams = p.autoTorsoSeams !== false
    const princessSeamId = p.princessSeamId
    const local = relocalize(p.outline)

    const placement = resolveEffectivePlacement(p, resolved, pairGoresAsHipPanels, hasUpperPanels)

    const collarBox = bbox(local)
    const collarBoxW = Math.max(1e-4, collarBox.maxX - collarBox.minX)
    const collarBoxH = Math.max(1e-4, collarBox.maxY)
    const isCollarRole = schemaRole === 'collar' || schemaRole === 'undercollar' || schemaRole === 'collar-stand' || schemaRole === 'collar-band'
    const isShawlCollarShape = isCollarRole && (
      schemaRole === 'undercollar' ||
      (collarBoxH > collarBoxW * 1.15 && !(collarBoxW < neckTargetCm * 0.82 && collarBoxH <= 10)) ||
      (local.length === 17 && local[local.length - 1][1] < collarBox.maxY - 1.5)
    )
    const canAutoUnfoldCollar = Boolean(
      isCollarRole &&
      !cutOnFold &&
      p.bilateral == null &&
      !(edges && edges.length) &&
      local.length >= 4 &&
      Math.abs(local[0][0]) < 1e-2 &&
      Math.abs(local[local.length - 1][0]) < 1e-2 &&
      !local.some((pt) => pt[0] < -1e-2) &&
      (isShawlCollarShape ||
        collarBoxW < neckTargetCm * 0.82 ||
        (schemaRole === 'collar' && local.length === 9 && /sailor/i.test(label) && local[0][1] < local[local.length - 1][1] && local[local.length - 1][1] > local[local.length - 2][1] + 0.5))
    )
    const isVerticalSplitLapelFacing = Boolean(
      schemaRole === 'lapel-facing' &&
      !cutOnFold &&
      p.bilateral == null &&
      !(edges && edges.length) &&
      collarBoxH > collarBoxW * 1.15 &&
      collarBoxW < 22.0 &&
      !/\bplacket\b|مرد/i.test(`${p.id || ''} ${label} ${(p.label && p.label.ar) || ''}`)
    )
    const effectiveBilateral = (isVerticalSplitLapelFacing || (placement === 'attachBody' && singleHipPocketIds.has(p.id))) ? true : bilateral

    if (hasSleeveUnder && (schemaRole === 'sleeve-upper' || schemaRole === 'sleeve-under')) {
      const prepared = prepareTwoPieceSleevePanel(local, schemaRole)
      const rOutline = prepared.outline
      const rEdges = prepared.edges
      const { minY: syMin, maxY: syMax } = bbox(rOutline)
      const heightCm = Math.max(0, syMax - syMin)
      const lEdges = rEdges ? mirrorEdgeIndices(rEdges.map((e) => ({ name: e.name, fromIdx: e.from, toIdx: e.to })), rOutline.length) : null
      const tubeHalf = schemaRole === 'sleeve-upper' ? 'upper' : 'under'
      const copies = bilateral !== false && !cutOnFold
        ? [
          { id: p.id + '_r', outline: rOutline, edges: rEdges, suffix: ' (R)', darts: p.darts },
          { id: p.id + '_l', outline: mirrorOutline(rOutline), edges: lEdges ? lEdges.map((e) => ({ name: e.name, from: e.fromIdx, to: e.toIdx })) : null, suffix: ' (L)', darts: (p.darts || []).map((d) => d.map(([x, y]) => [-x, y])) },
        ]
        : [{ id: p.id, outline: rOutline, edges: rEdges, suffix: '', darts: p.darts }]
      for (const copy of copies) {
        rawPieces.push({ id: copy.id, label: p.label, outline: copy.outline, color: p.color, darts: copy.darts })
        roles[copy.id] = 'sleeve'
        placementHints[copy.id] = { tubeHalf }
        if (copy.edges) {
          for (const e of copy.edges) pushClaimedEdge(copy.id, e.name, e.from, e.to, copy.outline.length)
        }
        recognized.push({ id: copy.id, label: label + copy.suffix })
      }
      if (rEdges) twoPieceSleeves[tubeHalf].push({ rId: copies[0].id, lId: copies[1]?.id || null, heightCm })
      continue
    }

    if (SLEEVE_ROLES.has(schemaRole) || (!hasSleeveUnder && schemaRole === 'sleeve-upper')) {
      sleeves.push({ id: p.id, label: p.label || label, labelEn: label, outline: cutOnFold ? unfoldPiece(local) : local, color: p.color, bilateral: bilateral !== false && !cutOnFold, darts: p.darts })
      continue
    }

    if (!pairGoresAsHipPanels && (schemaRole === 'skirt-front-gore' || schemaRole === 'skirt-back-gore' || schemaRole === 'skirt-side-gore-left' || schemaRole === 'skirt-side-gore-right')) {
      const internalRole = { 'skirt-front-gore': 'goreFront', 'skirt-back-gore': 'goreBack', 'skirt-side-gore-left': 'goreSideLeft', 'skirt-side-gore-right': 'goreSideRight' }[schemaRole]
      const outline = cutOnFold ? unfoldPiece(local) : local
      const goreEdges = ignoreSharedGoreSide ? edges?.filter((e) => e && e.seamId && e.seamId !== 'goreSide') : edges
      const copies = bilateral && !cutOnFold ? [
        { id: p.id + '_r', outline }, { id: p.id + '_l', outline: mirrorOutline(outline) },
      ] : [{ id: p.id, outline }]
      for (const copy of copies) {
        rawPieces.push({ id: copy.id, label: p.label, outline: copy.outline, color: p.color, darts: p.darts })
        roles[copy.id] = internalRole
        if (allGorePieces.length === 8) {
          const goreAngle = getGoreRingAngle(`${p.key || ''} ${copy.id || ''} ${label}`)
          if (goreAngle !== null) {
            placementHints[copy.id] = { ...(placementHints[copy.id] || {}), goreAngle, goreSpan: Math.PI * 0.245 }
          }
        }
        const copyEdges = copy.id.endsWith('_l') && bilateral && !cutOnFold && goreEdges ? mirrorEdgeIndices(goreEdges, local.length) : goreEdges
        const tagged = bilateral && !cutOnFold ? copyEdges?.map(e => ({ ...e, seamId: e.seamId ? e.seamId + (copy.id.endsWith('_r') ? '_R' : '_L') : e.seamId })) : copyEdges
        pushSeamIdEdges(copy.id, tagged, copy.outline.length, { cutOnFold })
        goreByRole[internalRole].push({ id: copy.id, outline: copy.outline, hasAuthoredEdges: Boolean(tagged?.some((e) => e?.seamId)) })
        recognized.push({ id: copy.id, label })
      }
      continue
    }

    if (cutOnFold) {
      const isUpperPanel = placement === 'frontPanel' || placement === 'backPanel'
      const isSportBraPanel = schemaRole === 'band' && isUpperPanel
      const isVestPiece = /\bvest\b|waistcoat|صديري/i.test(`${p.id || ''} ${label} ${(p.label && p.label.ar) || ''}`)
      const isPrincessCenter = Boolean(
        princessSeamId ||
        (hasPrincessFrontSide && schemaRole === 'bodice-front-center') ||
        (hasPrincessBackSide && schemaRole === 'bodice-back-center'),
      )
      const isWrapBackPiece = !isVestPiece && schemaRole !== 'lining' && placement === 'backPanel' && Boolean(edges?.some((e) => e?.seamId === 'wrapCoatSide'))
      const authoredSideEdge = edges?.find((e) => e?.seamId && /Side(?:_[RL])?$/.test(e.seamId) && e.seamId !== 'wrapCoatSide')
      const authoredNeckEdge = edges?.find((e) => e?.seamId && /Neck(?:Back)?(?:_[RL])?$/.test(e.seamId) && e.fromIdx === 0)
      const canSubdivideJacketBack = hasSleeves && !isVestPiece && schemaRole !== 'lining' && placement === 'backPanel' &&
        authoredSideEdge && authoredNeckEdge && authoredSideEdge.fromIdx === authoredNeckEdge.toIdx + 1
      const canSubdivideSleevelessJacketBack = (isVestPiece || !hasSleeves) && schemaRole !== 'lining' && placement === 'backPanel' &&
        authoredSideEdge && authoredNeckEdge && authoredSideEdge.fromIdx === authoredNeckEdge.toIdx + 1
      const isShirtBack1SegArmhole = hasSleeves && hasSleeveUnder && !isVestPiece && !isPrincessCenter &&
        schemaRole !== 'lining' && placement === 'backPanel' &&
        authoredSideEdge && !authoredNeckEdge && authoredSideEdge.fromIdx === 2 && edges.length === 1

      let workLocal = local
      let workEdges = edges
      let wrapSubAdded = 0
      let jacketBackSubAdded = 0
      let sleevelessBackSubAdded = 0

      if (isWrapBackPiece && hasSleeves && edges[0]?.fromIdx === 1) {
        const sub = insertSegmentSubdivisions(workLocal, workEdges, 0, hasSleeveUnder ? [0.24, 0.56, 0.84] : [0.24, 0.58])
        wrapSubAdded = sub.outline.length - workLocal.length
        workLocal = sub.outline
        workEdges = sub.edges
      } else if (canSubdivideJacketBack) {
        const sub = insertSegmentSubdivisions(workLocal, workEdges, authoredNeckEdge.toIdx, hasSleeveUnder ? [0.38, 0.78] : [0.40])
        jacketBackSubAdded = sub.outline.length - workLocal.length
        workLocal = sub.outline
        workEdges = sub.edges
      } else if (canSubdivideSleevelessJacketBack) {
        const sub = insertSegmentSubdivisions(workLocal, workEdges, authoredNeckEdge.toIdx, [0.42])
        sleevelessBackSubAdded = sub.outline.length - workLocal.length
        workLocal = sub.outline
        workEdges = sub.edges
      } else if (isShirtBack1SegArmhole) {
        const sub = insertSegmentSubdivisions(workLocal, workEdges, 1, [0.74])
        workLocal = sub.outline
        workEdges = sub.edges
      }

      const canSubdivideArmhole = isUpperPanel && !isSportBraPanel && !isPrincessCenter && !workEdges?.length && necklineEndIdx == null && sideEndIdx == null
      const armholeLocal = canSubdivideArmhole && hasSleeves ? subdivideFoldBodiceArmhole(workLocal) : workLocal
      const canSubdivideNeck = isUpperPanel && !isSportBraPanel && !isPrincessCenter && !wrapSubAdded && !jacketBackSubAdded && !sleevelessBackSubAdded &&
        necklineEndIdx == null && sideEndIdx == null &&
        (!workEdges?.length || workEdges.every((e) => e && e.fromIdx >= 1 && e.toIdx >= 1))
      let baseLocal = canSubdivideNeck ? subdivideFoldBodiceNeckOpening(armholeLocal) : armholeLocal
      const neckAdded = baseLocal.length - armholeLocal.length
      let adjEdges = neckAdded > 0 && workEdges?.length
        ? workEdges.map((e) => ({ ...e, fromIdx: e.fromIdx + neckAdded, toIdx: e.toIdx + neckAdded }))
        : workEdges

      // Yoked shirt/shirtdress backs (`m03, m04, ref_m_shirt`, etc.): after neck subdivision,
      // split the flat wide horizontal yoke-base line into shoulder + armhole top at t = 0.50.
      if (
        neckAdded === 1 &&
        placement === 'backPanel' &&
        hasSleeves &&
        !isVestPiece &&
        !isPrincessCenter &&
        schemaRole !== 'lining' &&
        !wrapSubAdded &&
        !jacketBackSubAdded &&
        !sleevelessBackSubAdded &&
        baseLocal.length >= 5 &&
        Math.abs(baseLocal[0][1] - baseLocal[1][1]) < 0.25 &&
        Math.abs(baseLocal[1][1] - baseLocal[2][1]) < 0.25 &&
        baseLocal[2][0] - baseLocal[1][0] >= 12.5 &&
        baseLocal[2][0] - baseLocal[1][0] > (baseLocal[1][0] - baseLocal[0][0]) * 1.55 &&
        baseLocal[3][1] - baseLocal[2][1] >= 4 &&
        baseLocal[3][1] - baseLocal[2][1] <= 14
      ) {
        const shSub = insertSegmentSubdivisions(baseLocal, adjEdges, 1, [0.50])
        baseLocal = shSub.outline
        adjEdges = shSub.edges
      }

      const outline = normalizeUnsewnCollarBandWidth(
        unfoldPiece(baseLocal),
        schemaRole,
        adjEdges,
        collarBoxH,
        neckTargetCm,
      )
      rawPieces.push({ id: p.id, label: p.label, outline, color: p.color, darts: p.darts })
      roles[p.id] = placement

      if (princessSeamId) {
        if (placement === 'frontPanel' && !princessCenters.front) princessCenters.front = p.id
        else if (placement === 'backPanel' && !princessCenters.back) princessCenters.back = p.id
        const [right, left] = deriveTorsoEdgeInstructions(outline, { includeTop: false, necklineEndIdx })
        pushClaimedEdge(p.id, right.name, right.from, right.to, outline.length)
        pushClaimedEdge(p.id, left.name, left.from, left.to, outline.length)
          ; (seamIdEdges[princessSeamId + '_R'] ||= []).push({ pieceId: p.id, fromIdx: right.from, toIdx: right.to })
          ; (seamIdEdges[princessSeamId + '_L'] ||= []).push({ pieceId: p.id, fromIdx: left.from, toIdx: left.to })
        pushSeamIdEdges(p.id, adjEdges, outline.length, { cutOnFold: true })
      } else if (isPrincessCenter) {
        if (placement === 'frontPanel' && !princessCenters.front) princessCenters.front = p.id
        else if (placement === 'backPanel' && !princessCenters.back) princessCenters.back = p.id
        // Explicit princess center panel without `p.princessSeamId` (e.g. w10, w11, w17, m10, b10, ref_w_blouse, ref_g_top):
        // register its unfolded R and L princess seam chains directly under `<seamId>_R` / `<seamId>_L` so
        // center panels never hijack bySlot armhole/side seams!
        const nOut = outline.length
        const pEdge = adjEdges?.find((e) => e?.seamId && /princess/i.test(e.seamId)) || adjEdges?.[0]
        if (pEdge?.seamId) {
          pushClaimedEdge(p.id, `seamId_${pEdge.seamId}_R`, pEdge.fromIdx, pEdge.toIdx, nOut)
            ; (seamIdEdges[pEdge.seamId + '_R'] ||= []).push({ pieceId: p.id, fromIdx: pEdge.fromIdx, toIdx: pEdge.toIdx, cutOnFold: false })
          const lFrom = (nOut - pEdge.toIdx + nOut) % nOut
          const lTo = (nOut - pEdge.fromIdx + nOut) % nOut
          pushClaimedEdge(p.id, `seamId_${pEdge.seamId}_L`, lFrom, lTo, nOut)
            ; (seamIdEdges[pEdge.seamId + '_L'] ||= []).push({ pieceId: p.id, fromIdx: lFrom, toIdx: lTo, cutOnFold: false })
        }
        const restEdges = adjEdges?.filter((e) => e !== pEdge)
        pushSeamIdEdges(p.id, restEdges, nOut, { cutOnFold: true })
      } else {
        const isBriefPanel = schemaRole === 'brief-front' || schemaRole === 'brief-back'
        const isMultiWrapPiece = Boolean(adjEdges?.some((e) => e && e.seamId && seamIdCounts[e.seamId] === 3))
        const hasJacketSideFold = Boolean(adjEdges?.some((e) => e && (e.seamId === 'jacketSide' || /^mf\d+Side/.test(e.seamId))))
        if (isBriefPanel && adjEdges?.length === 1 && adjEdges[0]?.seamId === 'briefSide') {
          const be = adjEdges[0]
          const N = outline.length
          pushClaimedEdge(p.id, 'rightSide', be.fromIdx, be.toIdx, N)
          pushClaimedEdge(p.id, 'leftSide', N - be.toIdx, N - be.fromIdx, N)
          const crotchFrom = baseLocal.length - 2
          const crotchTo = N - crotchFrom
          if (crotchFrom > be.toIdx && crotchTo < N - be.toIdx && !hasInteriorOverlap(p.id, N, crotchFrom, crotchTo)) {
            pushClaimedEdge(p.id, 'crotchSeam', crotchFrom, crotchTo, N)
          }
          const isLegged15 = baseLocal.length === 15 && be.toIdx === 7 && crotchFrom === 13
          if (isLegged15) {
            const hemInIdx = 9
            if (hasBriefLegElastic && !hasInteriorOverlap(p.id, N, be.toIdx, hemInIdx)) {
              pushClaimedEdge(p.id, 'rightLegOpening', be.toIdx, hemInIdx, N)
            }
            if (!hasInteriorOverlap(p.id, N, hemInIdx, crotchFrom)) {
              pushClaimedEdge(p.id, 'rightInseam', hemInIdx, crotchFrom, N)
            }
            if (!hasInteriorOverlap(p.id, N, crotchTo, N - hemInIdx)) {
              pushClaimedEdge(p.id, 'leftInseam', crotchTo, N - hemInIdx, N)
            }
            if (hasBriefLegElastic && !hasInteriorOverlap(p.id, N, N - hemInIdx, N - be.toIdx)) {
              pushClaimedEdge(p.id, 'leftLegOpening', N - hemInIdx, N - be.toIdx, N)
            }
          } else if (hasBriefLegElastic && be.toIdx < crotchFrom && crotchTo < N - be.toIdx) {
            if (!hasInteriorOverlap(p.id, N, be.toIdx, crotchFrom)) {
              pushClaimedEdge(p.id, 'rightLegOpening', be.toIdx, crotchFrom, N)
            }
            if (!hasInteriorOverlap(p.id, N, crotchTo, N - be.toIdx)) {
              pushClaimedEdge(p.id, 'leftLegOpening', crotchTo, N - be.toIdx, N)
            }
          }
          if (hasBriefWaistElastic && !hasInteriorOverlap(p.id, N, N - be.fromIdx, be.fromIdx)) {
            pushClaimedEdge(p.id, 'waistSeam', N - be.fromIdx, be.fromIdx, N)
          }
          if (schemaRole === 'brief-front') briefFrontId = p.id
          else if (schemaRole === 'brief-back') briefBackId = p.id
          placementHints[p.id] = {
            ...(placementHints[p.id] || {}),
            isBrief: true,
            sewnWaistElastic: Boolean(hasBriefWaistElastic),
            riseCm: briefMeta?.riseCm ?? 12,
            sideSeamYCm: briefMeta?.sideSeamYCm ?? (baseLocal[be.toIdx]?.[1] ?? 5),
            crotchYCm: briefMeta?.crotchYCm ?? bbox(baseLocal).maxY,
            hasBriefLeg: Boolean(briefMeta?.hasBriefLeg),
            legExtCm: briefMeta?.legExtCm ?? 0,
          }
          bySlot[placement].push({ id: p.id, label })
          recognized.push({ id: p.id, label })
          continue
        }
        if (hasJacketSideFold) {
          const layerRank = schemaRole === 'lining' ? 0 : (isVestPiece ? 1 : 2)
          if (placement === 'backPanel') layeredBacks.push({ ids: [p.id], layerRank })
          else if (placement === 'frontPanel') layeredFronts.push({ ids: [p.id], layerRank })
          if (canSubdivideJacketBack && jacketBackSubAdded >= 1 && !jacketOuterBack && schemaRole !== 'lining') {
            const N = outline.length
            const sBase = authoredNeckEdge.toIdx + neckAdded
            const shIdx = sBase + 1
            const midIdx = hasSleeveUnder ? sBase + 2 : shIdx
            const armEndIdx = sBase + 1 + jacketBackSubAdded
            pushClaimedEdge(p.id, 'rightTop', sBase, shIdx, N)
            pushClaimedEdge(p.id, 'leftTop', N - shIdx, N - sBase, N)
            if (hasSleeveUnder) {
              pushClaimedEdge(p.id, 'rightArmholeUpper', shIdx, midIdx, N)
              pushClaimedEdge(p.id, 'rightArmholeLower', midIdx, armEndIdx, N)
              pushClaimedEdge(p.id, 'leftArmholeLower', N - armEndIdx, N - midIdx, N)
              pushClaimedEdge(p.id, 'leftArmholeUpper', N - midIdx, N - shIdx, N)
            } else {
              pushClaimedEdge(p.id, 'rightArmhole', shIdx, armEndIdx, N)
              pushClaimedEdge(p.id, 'leftArmhole', N - armEndIdx, N - shIdx, N)
            }
            jacketOuterBack = {
              pieceId: p.id,
              rShoulderEdge: 'rightTop',
              lShoulderEdge: 'leftTop',
              rArmEdge: hasSleeveUnder ? 'rightArmholeUpper' : 'rightArmhole',
              rArmLowerEdge: hasSleeveUnder ? 'rightArmholeLower' : null,
              lArmEdge: hasSleeveUnder && !jacketOuterFront ? 'leftArmholeUpper' : (hasSleeveUnder ? 'leftArmholeUpper' : 'leftArmhole'),
              lArmLowerEdge: hasSleeveUnder ? 'leftArmholeLower' : null,
            }
          } else if (hasSleeves && !isVestPiece && schemaRole !== 'lining' && placement === 'frontPanel' && !jacketOuterFront &&
            authoredSideEdge && authoredNeckEdge && authoredSideEdge.fromIdx - authoredNeckEdge.toIdx >= 3) {
            // Unfolded front panel (`cutOnFold: true`, e.g. `mf14` / `bf13` bisht/robe)
            const N = outline.length
            const nEnd = authoredNeckEdge.toIdx + neckAdded
            const sStart = authoredSideEdge.fromIdx + neckAdded
            const shIdx = pickArcSplitIndex(outline, nEnd, sStart, 0.50, hasSleeveUnder ? 2 : 1)
            const armMid = (hasSleeveUnder && sStart - shIdx >= 2) ? pickArcSplitIndex(outline, shIdx, sStart, 0.65, 1) : shIdx
            pushClaimedEdge(p.id, 'rightTop', nEnd, shIdx, N)
            pushClaimedEdge(p.id, 'leftTop', N - shIdx, N - nEnd, N)
            if (hasSleeveUnder && armMid > shIdx) {
              pushClaimedEdge(p.id, 'rightArmholeUpper', shIdx, armMid, N)
              pushClaimedEdge(p.id, 'rightArmholeLower', armMid, sStart, N)
              pushClaimedEdge(p.id, 'leftArmholeLower', N - sStart, N - armMid, N)
              pushClaimedEdge(p.id, 'leftArmholeUpper', N - armMid, N - shIdx, N)
            } else {
              pushClaimedEdge(p.id, 'rightArmhole', shIdx, sStart, N)
              pushClaimedEdge(p.id, 'leftArmhole', N - sStart, N - shIdx, N)
            }
            jacketOuterFront = {
              rId: p.id,
              lId: p.id,
              rShoulderEdge: 'rightTop',
              lShoulderEdge: 'leftTop',
              rArmEdge: hasSleeveUnder && armMid > shIdx ? 'rightArmholeUpper' : 'rightArmhole',
              rArmLowerEdge: hasSleeveUnder && armMid > shIdx ? 'rightArmholeLower' : null,
              lArmEdge: hasSleeveUnder && armMid > shIdx ? 'leftArmholeUpper' : 'leftArmhole',
              lArmLowerEdge: hasSleeveUnder && armMid > shIdx ? 'leftArmholeLower' : null,
            }
          } else if (!canSubdivideJacketBack && (isVestPiece || !hasSleeves) && schemaRole !== 'lining' && placement === 'backPanel' &&
            authoredSideEdge && authoredNeckEdge && authoredSideEdge.fromIdx > authoredNeckEdge.toIdx) {
            const N = outline.length
            const sBase = authoredNeckEdge.toIdx + neckAdded
            const shIdx = sleevelessBackSubAdded >= 1 ? (sBase + 1) : (authoredSideEdge.fromIdx + neckAdded)
            if (!hasInteriorOverlap(p.id, N, sBase, shIdx)) {
              pushClaimedEdge(p.id, 'rightTop', sBase, shIdx, N)
              pushClaimedEdge(p.id, 'leftTop', N - shIdx, N - sBase, N)
              vestBacks.push({ pieceId: p.id, rShoulderEdge: 'rightTop', lShoulderEdge: 'leftTop' })
            }
          }
        } else if (isWrapBackPiece && wrapSubAdded >= 2) {
          const N = outline.length
          const sIdx = 1 + neckAdded
          const armStart = sIdx + 1
          const armMid = hasSleeveUnder ? armStart + 1 : armStart
          const armEnd = 1 + wrapSubAdded + neckAdded
          pushClaimedEdge(p.id, 'rightTop', sIdx, armStart, N)
          pushClaimedEdge(p.id, 'leftTop', N - armStart, N - sIdx, N)
          if (hasSleeveUnder) {
            pushClaimedEdge(p.id, 'rightArmholeUpper', armStart, armMid, N)
            pushClaimedEdge(p.id, 'rightArmholeLower', armMid, armEnd, N)
            pushClaimedEdge(p.id, 'leftArmholeLower', N - armEnd, N - armMid, N)
            pushClaimedEdge(p.id, 'leftArmholeUpper', N - armMid, N - armStart, N)
          } else {
            pushClaimedEdge(p.id, 'rightArmhole', armStart, armEnd, N)
            pushClaimedEdge(p.id, 'leftArmhole', N - armEnd, N - armStart, N)
          }
          wrapCoatBack = {
            pieceId: p.id,
            rShoulderEdge: 'rightTop',
            lShoulderEdge: 'leftTop',
            rArmEdge: hasSleeveUnder ? 'rightArmholeUpper' : 'rightArmhole',
            rArmLowerEdge: hasSleeveUnder ? 'rightArmholeLower' : null,
            lArmEdge: hasSleeveUnder ? 'leftArmholeUpper' : 'leftArmhole',
            lArmLowerEdge: hasSleeveUnder ? 'leftArmholeLower' : null,
          }
        } else if (autoTorsoSeams && !isMultiWrapPiece && (placement === 'frontPanel' || placement === 'backPanel' || placement === 'hipPanelFront' || placement === 'hipPanelBack')) {
          if (isSportBraPanel) {
            const N = outline.length
            const botIdx = baseLocal.length - 2
            if (!hasInteriorOverlap(p.id, N, botIdx, N - botIdx)) {
              pushClaimedEdge(p.id, 'sportBandAttach', botIdx, N - botIdx, N)
            }
            if (placement === 'frontPanel') sportBraFrontId = p.id
            else if (placement === 'backPanel') sportBraBackId = p.id
            const authoredSportSides = adjEdges?.some((e) => e?.seamId === 'sportBraSide')
            if (!authoredSportSides) {
              const geo = deriveSportBraSideEdges(outline)
              if (geo.some((e) => e.name === 'rightSide') && geo.some((e) => e.name === 'leftSide')) {
                bySlot[placement].push({ id: p.id, label })
                for (const e of geo) pushClaimedEdge(p.id, e.name, e.from, e.to, outline.length)
              }
            }
          } else {
            const authoredTop = necklineEndIdx != null && adjEdges?.some(e => e.seamId && e.fromIdx === 0 && e.toIdx === necklineEndIdx)
            const authoredSides = adjEdges?.filter(e => e.seamId && /Side_[RL]$/.test(e.seamId)).length >= 2
            const geo = isUpperPanel && (hasSleeves || outline.length >= 10)
              ? deriveSleevedTorsoEdges(outline, { includeTop: !authoredTop, necklineEndIdx, sideEndIdx, edges: adjEdges, curves: p.curves || p.outline?.curves })
                  .filter((e) => hasSleeves || !/Armhole/.test(e.name))
              : deriveTorsoEdgeInstructions(outline, { includeTop: !authoredTop && isUpperPanel, necklineEndIdx, sideEndIdx })
            if (!authoredSides && geo.some((e) => e.name === 'rightSide') && geo.some((e) => e.name === 'leftSide')) {
              bySlot[placement].push({ id: p.id, label })
              for (const e of geo) pushClaimedEdge(p.id, e.name, e.from, e.to, outline.length)
            }
          }
        }
        const edgesForPush = (hasSleeves && placement === 'attachNeck' && schemaRole === 'yoke' && adjEdges?.some((e) => e?.seamId === 'leotardYokeSide'))
          ? adjEdges.filter((e) => e?.seamId !== 'leotardYokeSide')
          : adjEdges
        pushSeamIdEdges(p.id, edgesForPush, outline.length, { cutOnFold: true })
      }
      if (placement === 'attachNeck' && schemaRole === 'yoke') {
        const ysEdge = adjEdges?.find((e) => e?.seamId === 'leotardYokeSide')
        if (ysEdge && outline.length >= 8) {
          const isFrontYoke = !/back|خلف/i.test(`${p.id || ''} ${label} ${(p.label && p.label.ar) || ''}`)
          leoColorBlockYokes[isFrontYoke ? 'front' : 'back'] = {
            id: p.id,
            armTop: ysEdge.fromIdx,
            armBot: ysEdge.toIdx,
            shInner: Math.max(0, ysEdge.fromIdx - 1),
            midBot: Math.floor(outline.length / 2),
            N: outline.length,
          }
          placementHints[p.id] = { ...(placementHints[p.id] || {}), isFrontYoke, isLeotardYoke: true }
        }
      }
      if (hasBriefPanels && placement === 'attachCrotch') {
        const N = outline.length
        const mid = baseLocal.length - 1
        const spanK = Math.min(3, Math.floor(mid / 3))
        const gfFrom = (N - spanK) % N, gfTo = spanK
        const gbFrom = mid - spanK, gbTo = (mid + spanK) % N
        if (schemaRole === 'gusset' && spanK >= 1 && !hasInteriorOverlap(p.id, N, gfFrom, gfTo) && !hasInteriorOverlap(p.id, N, gbFrom, gbTo)) {
          pushClaimedEdge(p.id, 'gussetFront', gfFrom, gfTo, N)
          if (!hasInteriorOverlap(p.id, N, gfTo, gbFrom)) pushClaimedEdge(p.id, 'gussetRight', gfTo, gbFrom, N)
          pushClaimedEdge(p.id, 'gussetBack', gbFrom, gbTo, N)
          if (!hasInteriorOverlap(p.id, N, gbTo, gfFrom)) pushClaimedEdge(p.id, 'gussetLeft', gbTo, gfFrom, N)
          briefGussets.push(p.id)
          placementHints[p.id] = { ...(placementHints[p.id] || {}), isBriefGusset: true, sewnCrotchGusset: true, layerOffset: 0 }
        } else {
          placementHints[p.id] = { ...(placementHints[p.id] || {}), isBriefGusset: true, layerOffset: schemaRole === 'lining' ? 0.0010 : 0 }
        }
      }
      if (placement === 'attachWaist' && adjEdges?.some((e) => e?.fromIdx === 0 && /Back/i.test(e?.seamId || ''))) {
        placementHints[p.id] = { ...(placementHints[p.id] || {}), foldAtBack: true }
      }
      if (placement === 'attachNeck') {
        const yokeTxt = `${p.id || ''} ${label} ${(p.label && p.label.ar) || ''}`
        const isFrontYokeName = schemaRole === 'yoke' && /\bfront\b|أمام|مقدمة|صدر/i.test(yokeTxt) && !/back|خلف/i.test(yokeTxt)
        placementHints[p.id] = {
          ...(placementHints[p.id] || {}),
          neckKind: schemaRole,
          ...(isFrontYokeName && !placementHints[p.id]?.isLeotardYoke ? { isFrontYoke: true } : {}),
        }
      }
      if (schemaRole === 'tier') {
        const tierIds = activePieces.filter((ap) => resolveSchemaRole(ap.role)?.role === 'tier').map((ap) => ap.id)
        const tierIdx = Math.max(0, tierIds.indexOf(p.id))
        placementHints[p.id] = {
          ...(placementHints[p.id] || {}),
          isSkirtTier: true,
          tierIndex: tierIdx,
          tierCount: tierIds.length,
          hasUpperBodice: hasUpperPanels,
        }
      }
      if (schemaRole === 'peplum-front') peplumFronts.push({ id: p.id, outline })
      else if (schemaRole === 'peplum-back') peplumBacks.push({ id: p.id, outline })
      recognized.push({ id: p.id, label })
      continue
    }

    if (effectiveBilateral) {
      const rId = p.id + '_r', lId = p.id + '_l'
      const isBriefLegElastic = hasBriefPanels && placement === 'attachHem' && !edges?.length && local.length === 4 &&
        /leg\s*elastic|leg\s*opening|أستك.*ساق|legelastic|thigh\s*hem/i.test(`${p.id || ''} ${label} ${(p.label && p.label.ar) || ''}`)
      if (isBriefLegElastic) {
        const legHint = {
          isLegOpeningElastic: true,
          sewnLegElastic: true,
          briefRiseCm: briefMeta?.riseCm ?? 12,
          hasBriefLeg: Boolean(briefMeta?.hasBriefLeg),
          legExtCm: briefMeta?.legExtCm ?? 0,
        }
        placementHints[rId] = { ...(placementHints[rId] || {}), ...legHint }
        placementHints[lId] = { ...(placementHints[lId] || {}), ...legHint }
        roles[rId] = placement
        roles[lId] = placement
        if (briefMeta?.hasBriefLeg) {
          const midX = 0.5 * (local[0][0] + local[1][0])
          const rSub = [local[0], [midX, local[0][1]], local[1], local[2], [midX, local[2][1]], local[3]]
          const lSub = mirrorOutline(rSub)
          rawPieces.push({ id: rId, label: p.label, outline: rSub, color: p.color, darts: p.darts })
          rawPieces.push({ id: lId, label: p.label, outline: lSub, color: p.color, darts: p.darts })
          const rDefs = [
            { name: 'legAttachFront', fromIdx: 0, toIdx: 1 },
            { name: 'legAttachBack', fromIdx: 1, toIdx: 2 },
            { name: 'legEndBack', fromIdx: 2, toIdx: 3 },
            { name: 'legEndFront', fromIdx: 5, toIdx: 0 },
          ]
          const lDefs = mirrorEdgeIndices(rDefs, 6)
          for (const d of rDefs) pushClaimedEdge(rId, d.name, d.fromIdx, d.toIdx, 6)
          for (const d of lDefs) pushClaimedEdge(lId, d.name, d.fromIdx, d.toIdx, 6)
        } else {
          const w = local[1][0] - local[0][0]
          const x1 = local[0][0] + w * 0.43
          const x2 = local[0][0] + w * 0.57
          const rSub = [
            local[0], [x1, local[0][1]], [x2, local[0][1]], local[1],
            local[2], [x2, local[2][1]], [x1, local[2][1]], local[3],
          ]
          const lSub = mirrorOutline(rSub)
          rawPieces.push({ id: rId, label: p.label, outline: rSub, color: p.color, darts: p.darts })
          rawPieces.push({ id: lId, label: p.label, outline: lSub, color: p.color, darts: p.darts })
          const rDefs = [
            { name: 'legAttachFront', fromIdx: 0, toIdx: 1 },
            { name: 'legGussetSide', fromIdx: 1, toIdx: 2 },
            { name: 'legAttachBack', fromIdx: 2, toIdx: 3 },
            { name: 'legEndBack', fromIdx: 3, toIdx: 4 },
            { name: 'legEndFront', fromIdx: 7, toIdx: 0 },
          ]
          const lDefs = mirrorEdgeIndices(rDefs, 8)
          for (const d of rDefs) pushClaimedEdge(rId, d.name, d.fromIdx, d.toIdx, 8)
          for (const d of lDefs) pushClaimedEdge(lId, d.name, d.fromIdx, d.toIdx, 8)
        }
        briefLegPair = { rId, lId }
        recognized.push({ id: rId, label: label + ' (R)' })
        recognized.push({ id: lId, label: label + ' (L)' })
        continue
      }
      const n = local.length
      rawPieces.push({ id: rId, label: p.label, outline: local, color: p.color, darts: p.darts })
      rawPieces.push({ id: lId, label: p.label, outline: mirrorOutline(local), color: p.color, darts: (p.darts || []).map(d => d.map(([x, y]) => [-x, y])) })
      roles[rId] = placement
      roles[lId] = placement
      if (!hasBriefPanels && placement === 'attachHem' && /leg\s*opening|تحبيك\s*فتحة\s*الساق/i.test(`${p.id || ''} ${label} ${(p.label && p.label.ar) || ''}`)) {
        const leoLegHint = {
          isLegOpeningElastic: true,
          sewnLegElastic: true,
          briefRiseCm: 4,
          hasBriefLeg: false,
        }
        placementHints[rId] = { ...(placementHints[rId] || {}), ...leoLegHint }
        placementHints[lId] = { ...(placementHints[lId] || {}), ...leoLegHint }
      }
      if (placement === 'attachNeck') {
        placementHints[rId] = { ...(placementHints[rId] || {}), neckKind: schemaRole }
        placementHints[lId] = { ...(placementHints[lId] || {}), neckKind: schemaRole }
      }
      if (placement === 'legFront' || placement === 'legBack') {
        const { minY: lMinY, maxY: lMaxY } = bbox(local)
        const lH = Math.max(1e-4, lMaxY - lMinY)
        const ms = edges?.find((e) => e?.mirrorSelf)
        let crotchYCm = null
        if (ms && local[ms.fromIdx] && local[ms.toIdx]) {
          const cand = Math.max(local[ms.fromIdx][1], local[ms.toIdx][1]) - lMinY
          if (cand <= lH * 0.56) crotchYCm = cand
        }
        if (!Number.isFinite(crotchYCm)) {
          let bestX = Infinity
          for (const [lx, ly] of local) {
            const fy = (ly - lMinY) / lH
            if (fy >= 0.10 && fy <= 0.56 && lx < bestX) {
              bestX = lx
              crotchYCm = ly - lMinY
            }
          }
        }
        if (Number.isFinite(crotchYCm)) {
          placementHints[rId] = { ...(placementHints[rId] || {}), crotchYCm }
          placementHints[lId] = { ...(placementHints[lId] || {}), crotchYCm }
        }
      }
      if (edges && edges.length && !UNSEAMED_BILATERAL_ROLES.has(schemaRole)) {
        const mirrored = mirrorEdgeIndices(edges, n)
        edges.forEach((e, i) => {
          const edgeName = `seam${i}`
          pushClaimedEdge(rId, edgeName, e.fromIdx, e.toIdx, n)
          pushClaimedEdge(lId, edgeName, mirrored[i].fromIdx, mirrored[i].toIdx, n)
          if (e.mirrorSelf) {
            seamInstructions.push({ id: `${p.id}_mirror${i}`, a: { piece: rId, edge: edgeName }, b: { piece: lId, edge: edgeName }, reverse: true })
          } else if (e.seamId) {
            ; (seamIdEdges[e.seamId + '_R'] ||= []).push({ pieceId: rId, fromIdx: e.fromIdx, toIdx: e.toIdx, reverse: e.reverse })
              ; (seamIdEdges[e.seamId + '_L'] ||= []).push({ pieceId: lId, fromIdx: mirrored[i].fromIdx, toIdx: mirrored[i].toIdx, reverse: e.reverse })
          }
        })
      }
      if (schemaRole === 'bodice-front-side' || schemaRole === 'bodice-back-side') {
        placementHints[rId] = { ...(placementHints[rId] || {}), splitSide: 1, princessSide: 1 }
        placementHints[lId] = { ...(placementHints[lId] || {}), splitSide: -1, princessSide: -1 }
        const extra = derivePrincessSideExtraEdges(local, edges, p.curves || p.outline?.curves)
        if (extra) {
          const mirroredExtra = mirrorEdgeIndices(extra, n)
          extra.forEach((e, idx) => {
            const claimedR = claimedIndices[rId]
            const wantR = edgeIndexSet(n, e.fromIdx, e.toIdx)
            let overlaps = false
            if (claimedR) for (const k of wantR) if (claimedR.has(k) && k !== e.fromIdx && k !== e.toIdx) { overlaps = true; break }
            if (!overlaps) {
              pushClaimedEdge(rId, e.name, e.fromIdx, e.toIdx, n)
              pushClaimedEdge(lId, e.name, mirroredExtra[idx].fromIdx, mirroredExtra[idx].toIdx, n)
            }
          })
          princessSides[schemaRole === 'bodice-front-side' ? 'front' : 'back'].push({ rId, lId })
        }
      } else if (hasSleeves && !jacketOuterFront && placement === 'frontPanel' && edges?.length >= 2) {
        // Non-fold bilateral jacket front (e.g. `mf11` declaring Neck + Side seams with unclaimed shoulder+armhole gap)
        const nEdge = edges.find((e) => e?.seamId && /Neck/i.test(e.seamId) && e.fromIdx === 0)
        const sEdge = edges.find((e) => e?.seamId && /Side/i.test(e.seamId))
        if (nEdge && sEdge && sEdge.fromIdx - nEdge.toIdx >= 3) {
          const shIdx = pickArcSplitIndex(local, nEdge.toIdx, sEdge.fromIdx, 0.50, hasSleeveUnder ? 2 : 1)
          const armMid = (hasSleeveUnder && sEdge.fromIdx - shIdx >= 2) ? pickArcSplitIndex(local, shIdx, sEdge.fromIdx, 0.65, 1) : shIdx
          const defs = [{ name: 'rightTop', fromIdx: nEdge.toIdx, toIdx: shIdx }]
          if (hasSleeveUnder && armMid > shIdx) {
            defs.push(
              { name: 'rightArmholeUpper', fromIdx: shIdx, toIdx: armMid },
              { name: 'rightArmholeLower', fromIdx: armMid, toIdx: sEdge.fromIdx },
            )
          } else {
            defs.push({ name: 'rightArmhole', fromIdx: shIdx, toIdx: sEdge.fromIdx })
          }
          const mDefs = mirrorEdgeIndices(defs, n)
          defs.forEach((d, idx) => {
            pushClaimedEdge(rId, d.name, d.fromIdx, d.toIdx, n)
            pushClaimedEdge(lId, d.name.replace(/^right/, 'left'), mDefs[idx].fromIdx, mDefs[idx].toIdx, n)
          })
          jacketOuterFront = {
            rId,
            lId,
            rShoulderEdge: 'rightTop',
            lShoulderEdge: 'leftTop',
            rArmEdge: hasSleeveUnder && armMid > shIdx ? 'rightArmholeUpper' : 'rightArmhole',
            rArmLowerEdge: hasSleeveUnder && armMid > shIdx ? 'rightArmholeLower' : null,
            lArmEdge: hasSleeveUnder && armMid > shIdx ? 'leftArmholeUpper' : 'leftArmhole',
            lArmLowerEdge: hasSleeveUnder && armMid > shIdx ? 'leftArmholeLower' : null,
          }
          placementHints[rId] = { ...(placementHints[rId] || {}), splitSide: 1 }
          placementHints[lId] = { ...(placementHints[lId] || {}), splitSide: -1 }
        }
      }
      recognized.push({ id: rId, label: label + ' (R)' })
      recognized.push({ id: lId, label: label + ' (L)' })
      continue
    }

    // Asymmetric open-front half-front panels (Case A: jacketSide open fronts; Case B: abaya-style un-edged half fronts)
    const isJacketSideOpenFront = placement === 'frontPanel' && Boolean(edges?.some((e) => e?.seamId && hasFoldBackBySeamId.has(e.seamId)))
    if (isJacketSideOpenFront) {
      const rId = p.id + '_r', lId = p.id + '_l'
      const n = local.length
      const nEdge = edges.find((e) => e?.seamId && /Neck/i.test(e.seamId) && e.fromIdx === 0)
      const sEdge = edges.find((e) => e?.seamId && e.seamId === 'jacketSide')
      const isVestFrontPiece = /\bvest\b|waistcoat|صديري/i.test(`${p.id || ''} ${label} ${(p.label && p.label.ar) || ''}`)
      const coatTitleText = `${payload.patternId || ''} ${payload.designId || ''} ${payload.designName || ''} ${label}`
      const isClosedCoatOrJacket =
        /\b(?:coat|overcoat|trench|blazer|pea\s*coat|safari|tuxedo|suit\s*jacket|dinner\s*jacket|double[-\s]?breasted|single[-\s]?breasted|bomber|anorak|windbreaker|trucker)\b|معطف|بالطو|بليزر|ترنش|توكسيدو|بدلة/i.test(coatTitleText) &&
        !/\b(?:open|open[-\s]?front|cardigan|kimono|bolero|shrug|cape|bisht|abaya|robe)\b|مفتوح|كارديجان|كيمونو|بوليرو|كيب|بشت|عباية|روب/i.test(coatTitleText)
      const hasStandCollarOnly = activePieces.some((ap) => ['collar-band', 'collar-stand'].includes(resolveSchemaRole(ap.role)?.role)) &&
        !activePieces.some((ap) => ['lapel-facing', 'undercollar', 'collar'].includes(resolveSchemaRole(ap.role)?.role))
      const zipToTop = Boolean(sEdge && sEdge.toIdx === n - 3 && hasStandCollarOnly)
      let workFrontLocal = local
      if (zipToTop && nEdge && nEdge.toIdx >= 2 && local[nEdge.toIdx][1] > local[0][1] + 2.0) {
        const K = nEdge.toIdx
        const shX = local[K][0], shY = local[K][1]
        const cfX = Math.min(shX * 0.45, Math.max(0, local[n - 1][0]))
        const neckDropY = Math.max(1.6, shY - 1.0)
        workFrontLocal = local.map((pt, idx) => {
          if (idx > K) return pt
          const t = idx / K
          return [
            cfX + (shX - cfX) * t,
            neckDropY + (shY - neckDropY) * (t * t),
          ]
        })
      }
      rawPieces.push({ id: rId, label: p.label, outline: workFrontLocal, color: p.color, darts: p.darts })
      rawPieces.push({ id: lId, label: p.label, outline: mirrorOutline(workFrontLocal), color: p.color, darts: (p.darts || []).map((d) => d.map(([x, y]) => [-x, y])) })
      roles[rId] = placement
      roles[lId] = placement
      placementHints[rId] = { splitSide: 1 }
      placementHints[lId] = { splitSide: -1 }
      layeredFronts.push({ ids: [rId, lId], layerRank: isVestFrontPiece ? 1 : 2 })
      const mirrored = mirrorEdgeIndices(edges, n)
      const rEdges = edges.map((e) => (e?.seamId && !foldSeamIds.has(e.seamId)) ? { ...e, seamId: e.seamId + '_R' } : e)
      const lEdges = mirrored.map((e) => (e?.seamId && !foldSeamIds.has(e.seamId)) ? { ...e, seamId: e.seamId + '_L' } : e)
      pushSeamIdEdges(rId, rEdges, n, { cutOnFold: false })
      pushSeamIdEdges(lId, lEdges, n, { cutOnFold: false })

      const isSleevelessJacketFront = isVestFrontPiece || (!hasSleeves && !jacketOuterFront)
      if (isSleevelessJacketFront && nEdge && sEdge && sEdge.fromIdx > nEdge.toIdx) {
        const shIdx = pickArcSplitIndex(workFrontLocal, nEdge.toIdx, sEdge.fromIdx, 0.48, 1)
        if (!hasInteriorOverlap(rId, n, nEdge.toIdx, shIdx)) {
          const shM = mirrorEdgeIndices([{ name: 'leftTop', fromIdx: nEdge.toIdx, toIdx: shIdx }], n)[0]
          pushClaimedEdge(rId, 'rightTop', nEdge.toIdx, shIdx, n)
          pushClaimedEdge(lId, 'leftTop', shM.fromIdx, shM.toIdx, n)
          vestFronts.push({ rId, lId, rShoulderEdge: 'rightTop', lShoulderEdge: 'leftTop' })
        }
      }
      if (sEdge && (sEdge.toIdx === n - 2 || sEdge.toIdx === n - 3) &&
        (isVestFrontPiece ||
          isClosedCoatOrJacket ||
          /^(?:wf06)$/i.test(payload.patternId || payload.designId || '') ||
          /peplum\s*blazer|فستان\s*بليزر/i.test(payload.designName || '') ||
          hasPeplumPieces)) {
        const cfFrom = sEdge.toIdx === n - 3 ? n - 2 : n - 1
        const cfTo = (sEdge.toIdx === n - 3 && !zipToTop) ? n - 1 : 0
        const cfM = mirrorEdgeIndices([{ name: 'centerFront', fromIdx: cfFrom, toIdx: cfTo }], n)[0]
        if (!hasInteriorOverlap(rId, n, cfFrom, cfTo)) {
          pushClaimedEdge(rId, 'centerFront', cfFrom, cfTo, n)
          pushClaimedEdge(lId, 'centerFront', cfM.fromIdx, cfM.toIdx, n)
          closedBlazerFrontPairs.push({ rId, lId, edge: 'centerFront' })
        }
      }
      if (hasSleeves && !isVestFrontPiece && !jacketOuterFront && nEdge && sEdge && sEdge.fromIdx - nEdge.toIdx >= 3) {
        const shIdx = pickArcSplitIndex(workFrontLocal, nEdge.toIdx, sEdge.fromIdx, 0.50, hasSleeveUnder ? 2 : 1)
        const armMid = (hasSleeveUnder && sEdge.fromIdx - shIdx >= 2) ? pickArcSplitIndex(workFrontLocal, shIdx, sEdge.fromIdx, 0.65, 1) : shIdx
        const defs = [{ name: 'rightTop', fromIdx: nEdge.toIdx, toIdx: shIdx }]
        if (hasSleeveUnder && armMid > shIdx) {
          defs.push(
            { name: 'rightArmholeUpper', fromIdx: shIdx, toIdx: armMid },
            { name: 'rightArmholeLower', fromIdx: armMid, toIdx: sEdge.fromIdx },
          )
        } else {
          defs.push({ name: 'rightArmhole', fromIdx: shIdx, toIdx: sEdge.fromIdx })
        }
        const mDefs = mirrorEdgeIndices(defs, n)
        defs.forEach((d, idx) => {
          pushClaimedEdge(rId, d.name, d.fromIdx, d.toIdx, n)
          pushClaimedEdge(lId, d.name.replace(/^right/, 'left'), mDefs[idx].fromIdx, mDefs[idx].toIdx, n)
        })
        jacketOuterFront = {
          rId,
          lId,
          rShoulderEdge: 'rightTop',
          lShoulderEdge: 'leftTop',
          rArmEdge: hasSleeveUnder && armMid > shIdx ? 'rightArmholeUpper' : 'rightArmhole',
          rArmLowerEdge: hasSleeveUnder && armMid > shIdx ? 'rightArmholeLower' : null,
          lArmEdge: hasSleeveUnder && armMid > shIdx ? 'leftArmholeUpper' : 'leftArmhole',
          lArmLowerEdge: hasSleeveUnder && armMid > shIdx ? 'leftArmholeLower' : null,
        }
      }

      recognized.push({ id: rId, label: label + ' (R)' })
      recognized.push({ id: lId, label: label + ' (L)' })
      continue
    }

    const { minX: locMinX, maxX: locMaxX } = bbox(local)
    const locWidth = locMaxX - locMinX
    const isUnedgedHalfFront = placement === 'frontPanel' && !edges?.length &&
      unedgedFoldBackWidths.length === 1 &&
      locWidth <= unedgedFoldBackWidths[0] * 1.15 && locWidth >= unedgedFoldBackWidths[0] * 0.5
    if (isUnedgedHalfFront) {
      if (local.length === 4) {
        const armLocal = hasSleeves ? subdivideFoldBodiceArmhole(local) : local
        const rOutline = subdivideFoldBodiceNeckOpening(armLocal)
        const neckAdded = rOutline.length - armLocal.length
        const armAdded = armLocal.length - local.length
        if (rOutline.length >= 4 && neckAdded >= 1) {
          const rId = p.id + '_r', lId = p.id + '_l'
          const lOutline = mirrorOutline(rOutline)
          const rn = rOutline.length
          rawPieces.push({ id: rId, label: p.label, outline: rOutline, color: p.color, darts: p.darts })
          rawPieces.push({ id: lId, label: p.label, outline: lOutline, color: p.color, darts: (p.darts || []).map((d) => d.map(([x, y]) => [-x, y])) })
          roles[rId] = placement
          roles[lId] = placement
          placementHints[rId] = { splitSide: 1 }
          placementHints[lId] = { splitSide: -1 }
          const rDefs = [{ name: 'rightTop', lName: 'leftTop', fromIdx: neckAdded, toIdx: neckAdded + 1 }]
          if (hasSleeves && armAdded === 1 && neckAdded + 3 < rn) {
            rDefs.push(
              { name: 'rightArmhole', lName: 'leftArmhole', fromIdx: neckAdded + 1, toIdx: neckAdded + 2 },
              { name: 'rightSide', lName: 'leftSide', fromIdx: neckAdded + 2, toIdx: neckAdded + 3 },
            )
          } else if (neckAdded + 2 < rn) {
            rDefs.push({ name: 'rightSide', lName: 'leftSide', fromIdx: neckAdded + 1, toIdx: neckAdded + 2 })
          }
          const mDefs = mirrorEdgeIndices(rDefs, rn)
          rDefs.forEach((d, idx) => {
            pushClaimedEdge(rId, d.name, d.fromIdx, d.toIdx, rn)
            pushClaimedEdge(lId, d.lName, mDefs[idx].fromIdx, mDefs[idx].toIdx, rn)
          })
          openFrontPairs.push({ rId, lId })
          recognized.push({ id: rId, label: label + ' (R)' })
          recognized.push({ id: lId, label: label + ' (L)' })
          continue
        }
      } else if (local.length >= 8) {
        const curves = p.curves || p.outline?.curves || []
        const rId = p.id + '_r', lId = p.id + '_l'
        const rOutline = local
        const lOutline = mirrorOutline(rOutline)
        const rn = rOutline.length
        let rightSideEnd = 1, maxHemY = -Infinity
        for (let i = 1; i < rn - 1; i++) {
          if (rOutline[i][0] > 2 && rOutline[i][1] > maxHemY) {
            maxHemY = rOutline[i][1]
            rightSideEnd = i
          }
        }
        let crownIdx = 1, minCrownY = Infinity
        for (let i = 1; i < rightSideEnd - 1; i++) {
          if (rOutline[i][1] < minCrownY) {
            minCrownY = rOutline[i][1]
            crownIdx = i
          }
        }
        const nextPt = rOutline[crownIdx + 1]
        const curPt = rOutline[crownIdx]
        const shoulderIdx = (crownIdx + 1 < rightSideEnd && nextPt && (nextPt[0] - curPt[0]) > Math.abs(nextPt[1] - curPt[1]))
          ? crownIdx + 1
          : crownIdx
        let underarmIdx = shoulderIdx + 1 < rightSideEnd ? shoulderIdx + 1 : rightSideEnd
        const armCurve = curves.find((c) => c && c.fromIdx >= crownIdx && c.fromIdx <= shoulderIdx + 1 && c.toIdx > shoulderIdx && c.toIdx < rightSideEnd)
        if (armCurve) {
          underarmIdx = armCurve.toIdx
        } else {
          for (let i = shoulderIdx + 1; i < rightSideEnd; i++) {
            if (rOutline[i + 1][1] - rOutline[i][1] > (rOutline[rightSideEnd][1] - minCrownY) * 0.12) {
              underarmIdx = i
              break
            }
          }
        }
        if (rightSideEnd >= shoulderIdx + 1) {
          rawPieces.push({ id: rId, label: p.label, outline: rOutline, color: p.color, darts: p.darts })
          rawPieces.push({ id: lId, label: p.label, outline: lOutline, color: p.color, darts: (p.darts || []).map((d) => d.map(([x, y]) => [-x, y])) })
          roles[rId] = placement
          roles[lId] = placement
          placementHints[rId] = { splitSide: 1 }
          placementHints[lId] = { splitSide: -1 }
          const rDefs = []
          if (shoulderIdx > crownIdx) rDefs.push({ name: 'rightTop', lName: 'leftTop', fromIdx: crownIdx, toIdx: shoulderIdx })
          if (hasSleeves && underarmIdx > shoulderIdx && underarmIdx < rightSideEnd) {
            rDefs.push(
              { name: 'rightArmhole', lName: 'leftArmhole', fromIdx: shoulderIdx, toIdx: underarmIdx },
              { name: 'rightSide', lName: 'leftSide', fromIdx: underarmIdx, toIdx: rightSideEnd },
            )
          } else if (rightSideEnd > shoulderIdx) {
            rDefs.push({ name: 'rightSide', lName: 'leftSide', fromIdx: shoulderIdx, toIdx: rightSideEnd })
          }
          const mDefs = mirrorEdgeIndices(rDefs, rn)
          rDefs.forEach((d, idx) => {
            pushClaimedEdge(rId, d.name, d.fromIdx, d.toIdx, rn)
            pushClaimedEdge(lId, d.lName, mDefs[idx].fromIdx, mDefs[idx].toIdx, rn)
          })
          openFrontPairs.push({ rId, lId })
          recognized.push({ id: rId, label: label + ' (R)' })
          recognized.push({ id: lId, label: label + ' (L)' })
          continue
        }
      }
    }

    // Plain single piece — front-panel/back-panel/hip-panel-* not on fold, or attach-only role.
    const isUpperSingle = placement === 'frontPanel' || placement === 'backPanel'
    const isWrapFrontSingle = isUpperSingle && schemaRole !== 'lining' && Boolean(edges?.some((e) => e?.seamId === 'wrapCoatSide'))
    let effEdges = schemaRole === 'lining' && edges?.length
      ? edges.filter((e) => !e?.seamId || !nonLiningSeamIds.has(e.seamId))
      : edges
    let singleOutline = normalizeUnsewnBeltOutline(
      normalizeUnsewnCollarBandWidth(
        canAutoUnfoldCollar ? unfoldPiece(local) : local,
        schemaRole,
        effEdges,
        collarBoxH,
        neckTargetCm,
      ),
      schemaRole,
      placement,
      effEdges,
      beltTargetCm,
    )
    let wrapFrontSub = 0
    if (isWrapFrontSingle && hasSleeves && effEdges?.[0]?.fromIdx === 1) {
      const sub = insertSegmentSubdivisions(singleOutline, effEdges, 0, hasSleeveUnder ? [0.24, 0.56, 0.84] : [0.24, 0.58])
      wrapFrontSub = sub.outline.length - singleOutline.length
      singleOutline = sub.outline
      effEdges = sub.edges
    } else if (hasBriefPanels && placement === 'attachWaist' && !effEdges?.length && singleOutline.length === 4 && !briefWaistId && hasBriefWaistElastic) {
      const midX = 0.5 * (singleOutline[0][0] + singleOutline[1][0])
      singleOutline = [
        singleOutline[0], [midX, singleOutline[0][1]], singleOutline[1],
        singleOutline[2], [midX, singleOutline[2][1]], singleOutline[3],
      ]
      rawPieces.push({ id: p.id, label: p.label, outline: singleOutline, color: p.color, darts: p.darts })
      roles[p.id] = placement
      pushClaimedEdge(p.id, 'waistEndBack', 2, 3, 6)
      pushClaimedEdge(p.id, 'waistAttachBack', 3, 4, 6)
      pushClaimedEdge(p.id, 'waistAttachFront', 4, 5, 6)
      pushClaimedEdge(p.id, 'waistEndFront', 5, 0, 6)
      briefWaistId = p.id
      placementHints[p.id] = {
        ...(placementHints[p.id] || {}),
        isBriefWaist: true,
        sewnBriefWaist: true,
        hasBriefLeg: Boolean(briefMeta?.hasBriefLeg),
        briefRiseCm: briefMeta?.riseCm ?? 12,
      }
      recognized.push({ id: p.id, label })
      continue
    } else if (sportBraFrontId && sportBraBackId && placement === 'attachUnderbust' && !effEdges?.length && singleOutline.length === 4 && !sportBraBandId) {
      const midX = 0.5 * (singleOutline[0][0] + singleOutline[1][0])
      singleOutline = [
        singleOutline[0], [midX, singleOutline[0][1]], singleOutline[1],
        singleOutline[2], [midX, singleOutline[2][1]], singleOutline[3],
      ]
      rawPieces.push({ id: p.id, label: p.label, outline: singleOutline, color: p.color, darts: p.darts })
      roles[p.id] = placement
      pushClaimedEdge(p.id, 'bandAttachFront', 0, 1, 6)
      pushClaimedEdge(p.id, 'bandAttachBack', 1, 2, 6)
      pushClaimedEdge(p.id, 'bandEndBack', 2, 3, 6)
      pushClaimedEdge(p.id, 'bandEndFront', 5, 0, 6)
      sportBraBandId = p.id
      placementHints[p.id] = {
        ...(placementHints[p.id] || {}),
        sewnSportBand: true,
      }
      recognized.push({ id: p.id, label })
      continue
    } else if (hasSleeves && isUpperSingle && !effEdges?.length) {
      singleOutline = subdivideFullRectBodiceArmhole(local)
    }
    rawPieces.push({ id: p.id, label: p.label, outline: singleOutline, color: p.color, darts: p.darts })
    roles[p.id] = placement
    if (isWrapFrontSingle) {
      const isLeftHalf = p.outline[1][0] < p.outline[0][0] - 0.5
      placementHints[p.id] = { ...(placementHints[p.id] || {}), splitSide: isLeftHalf ? -1 : 1 }
    }
    const isMultiWrapPiece = Boolean(effEdges?.some((e) => e && e.seamId && seamIdCounts[e.seamId] === 3))
    if (isWrapFrontSingle && wrapFrontSub >= 2) {
      bySlot[placement].push({ id: p.id, label })
      const wrapSideStart = effEdges[0].fromIdx
      const shStart = 1
      const armStart = 2
      const isLeftHalf = p.outline[1][0] < p.outline[0][0] - 0.5
      if (isLeftHalf) {
        pushClaimedEdge(p.id, 'leftTop', shStart, armStart, singleOutline.length)
        if (hasSleeveUnder && wrapFrontSub >= 3) {
          pushClaimedEdge(p.id, 'leftArmholeUpper', armStart, armStart + 1, singleOutline.length)
          pushClaimedEdge(p.id, 'leftArmholeLower', armStart + 1, wrapSideStart, singleOutline.length)
          wrapCoatFrontL = { pieceId: p.id, shoulderEdge: 'leftTop', armEdge: 'leftArmholeUpper', armLowerEdge: 'leftArmholeLower' }
        } else {
          pushClaimedEdge(p.id, 'leftArmhole', armStart, wrapSideStart, singleOutline.length)
          wrapCoatFrontL = { pieceId: p.id, shoulderEdge: 'leftTop', armEdge: 'leftArmhole', armLowerEdge: null }
        }
      } else {
        pushClaimedEdge(p.id, 'rightTop', shStart, armStart, singleOutline.length)
        if (hasSleeveUnder && wrapFrontSub >= 3) {
          pushClaimedEdge(p.id, 'rightArmholeUpper', armStart, armStart + 1, singleOutline.length)
          pushClaimedEdge(p.id, 'rightArmholeLower', armStart + 1, wrapSideStart, singleOutline.length)
          wrapCoatFrontR = { pieceId: p.id, shoulderEdge: 'rightTop', armEdge: 'rightArmholeUpper', armLowerEdge: 'rightArmholeLower' }
        } else {
          pushClaimedEdge(p.id, 'rightArmhole', armStart, wrapSideStart, singleOutline.length)
          wrapCoatFrontR = { pieceId: p.id, shoulderEdge: 'rightTop', armEdge: 'rightArmhole', armLowerEdge: null }
        }
      }
    } else if (autoTorsoSeams && (placement === 'frontPanel' || placement === 'backPanel' || placement === 'hipPanelFront' || placement === 'hipPanelBack')) {
      if (isMultiWrapPiece) {
        bySlot[placement].push({ id: p.id, label })
      } else if (
        placement === 'hipPanelFront' && !effEdges?.length && singleOutline.length >= 4 && !cutOnFold &&
        Math.abs(singleOutline[0][1] - singleOutline[1][1]) < 0.5 && singleOutline[1][0] - singleOutline[0][0] > 20
      ) {
        let rightBot = 2
        for (let i = 2; i < singleOutline.length - 1; i++) {
          if (Math.abs(singleOutline[i][0] - singleOutline[1][0]) < 0.5) {
            rightBot = i
            break
          }
        }
        const leftBot = singleOutline.length - 1
        bySlot.hipPanelFront.push({ id: p.id, label })
        pushClaimedEdge(p.id, 'rightSide', 1, rightBot, singleOutline.length)
        pushClaimedEdge(p.id, 'leftSide', leftBot, 0, singleOutline.length)
      } else {
        const geo = hasSleeves && isUpperSingle
          ? deriveSleevedTorsoEdges(singleOutline, { includeTop: true, edges: effEdges, curves: p.curves || p.outline?.curves })
          : deriveTorsoEdgeInstructions(singleOutline, { includeTop: isUpperSingle })
        if (geo.some((e) => e.name === 'rightSide') && geo.some((e) => e.name === 'leftSide')) {
          bySlot[placement].push({ id: p.id, label })
          for (const e of geo) pushClaimedEdge(p.id, e.name, e.from, e.to, singleOutline.length)
        }
      }
    }
    pushSeamIdEdges(p.id, effEdges, singleOutline.length, { cutOnFold: false })
    if (placement === 'legFront' || placement === 'legBack') {
      const idText = `${p.key || ''} ${p.id || ''} ${label} ${(p.label && p.label.ar) || ''} ${(effEdges || []).map((e) => e?.seamId || '').join(' ')}`
      const legSide = /\b(?:lfront|lback)\b|\((?:lfront|lback|l)\)|_l\b|\bleft\b|أيسر|شمال/i.test(idText) ? -1 : 1
      const crotchMeta = analyzeNonBilateralLegCrotch(singleOutline, legSide)
      placementHints[p.id] = {
        ...(placementHints[p.id] || {}),
        side: legSide,
        ...(crotchMeta || {}),
      }
    }
    if (schemaRole === 'tier') {
      const tierIds = activePieces.filter((ap) => resolveSchemaRole(ap.role)?.role === 'tier').map((ap) => ap.id)
      const tierIdx = Math.max(0, tierIds.indexOf(p.id))
      placementHints[p.id] = {
        ...(placementHints[p.id] || {}),
        isSkirtTier: true,
        tierIndex: tierIdx,
        tierCount: tierIds.length,
        hasUpperBodice: hasUpperPanels,
      }
    }
    if (placement === 'attachNeck') {
      placementHints[p.id] = {
        ...(placementHints[p.id] || {}),
        neckKind: schemaRole,
        ...(isShawlCollarShape ? { isUnfoldedShawlCollar: true } : {}),
      }
    }
    if (hasBriefPanels && placement === 'attachWaist') {
      placementHints[p.id] = {
        ...(placementHints[p.id] || {}),
        isBriefWaist: true,
        hasBriefLeg: Boolean(briefMeta?.hasBriefLeg),
        briefRiseCm: briefMeta?.riseCm ?? 12,
      }
    }
    recognized.push({ id: p.id, label })
  }

  // Sleeves (both paths converge here): decompose into capFront + capBack +
  // backSeam + frontSeam (leaving the bottom cuff edge completely free/open for
  // the arm), duplicate+mirror into R/L, weld frontSeam <-> backSeam into a
  // cylinder, and sew capFront -> Front Bodice armhole & capBack -> Back Bodice armhole!
  const sleevePairs = []
  for (const s of sleeves) {
    const prepared = prepareRightSleeve(s.outline)
    const rOutline = prepared.outline
    const rEdges = prepared.edges
    const lEdges = rEdges ? mirrorEdgeIndices(rEdges.map((e) => ({ name: e.name, fromIdx: e.from, toIdx: e.to })), rOutline.length) : null
    const copies = s.bilateral === false
      ? [{ id: s.id, outline: rOutline, edges: rEdges, suffix: '', darts: s.darts }]
      : [
        { id: s.id + '_r', outline: rOutline, edges: rEdges, suffix: ' (R)', darts: s.darts },
        {
          id: s.id + '_l',
          outline: mirrorOutline(rOutline),
          edges: lEdges ? lEdges.map((e) => ({ name: e.name, from: e.fromIdx, to: e.toIdx })) : null,
          suffix: ' (L)',
          darts: (s.darts || []).map((d) => d.map(([x, y]) => [-x, y])),
        },
      ]
    for (const copy of copies) {
      rawPieces.push({ id: copy.id, label: s.label, outline: copy.outline, color: s.color, darts: copy.darts })
      roles[copy.id] = 'sleeve'
      if (copy.edges) {
        for (const e of copy.edges) pushClaimedEdge(copy.id, e.name, e.from, e.to, copy.outline.length)
        seamInstructions.push({ id: copy.id + '_tube', a: { piece: copy.id, edge: 'frontSeam' }, b: { piece: copy.id, edge: 'backSeam' }, reverse: true })
      }
      recognized.push({ id: copy.id, label: (s.labelEn || s.id) + copy.suffix })
    }
    if (rEdges) {
      sleevePairs.push({
        rightId: copies[0].id,
        leftId: copies[1]?.id || null,
      })
    }
  }

  // 2-piece sleeves (`sleeve-upper` + `sleeve-under`): join frontSeam and backSeam per R/L side
  const twoPieceCount = Math.min(twoPieceSleeves.upper.length, twoPieceSleeves.under.length)
  for (let i = 0; i < twoPieceCount; i++) {
    const up = twoPieceSleeves.upper[i], dn = twoPieceSleeves.under[i]
    const capOffsetCm = Math.max(0, (up.heightCm || 0) - (dn.heightCm || 0))
    if (capOffsetCm > 0.5) {
      if (dn.rId) placementHints[dn.rId] = { ...(placementHints[dn.rId] || {}), capOffsetCm }
      if (dn.lId) placementHints[dn.lId] = { ...(placementHints[dn.lId] || {}), capOffsetCm }
    }
    for (const [tag, uId, dId] of [['R', up.rId, dn.rId], ['L', up.lId, dn.lId]]) {
      if (!uId || !dId) continue
      const uPiece = rawPieces.find((p) => p.id === uId)
      const dPiece = rawPieces.find((p) => p.id === dId)
      if (!uPiece || !dPiece) continue
      for (const edgeName of ['frontSeam', 'backSeam']) {
        const ue = edgeInstructions.find((e) => e.pieceId === uId && e.edgeName === edgeName)
        const de = edgeInstructions.find((e) => e.pieceId === dId && e.edgeName === edgeName)
        if (!ue || !de) continue
        const dyU = uPiece.outline[ue.toIdx][1] - uPiece.outline[ue.fromIdx][1]
        const dyD = dPiece.outline[de.toIdx][1] - dPiece.outline[de.fromIdx][1]
        seamInstructions.push({
          id: `twoPcSleeve_${i}_${tag}_${edgeName}`,
          a: { piece: uId, edge: edgeName },
          b: { piece: dId, edge: edgeName },
          reverse: dyU * dyD < 0,
        })
      }
    }
  }

  // Front/back torso & hip seams (both paths converge here)
  const hasEdge = (id, name) => edgeInstructions.some((e) => e.pieceId === id && e.edgeName === name)
  const getEdgeSpanX = (id, name) => {
    const e = edgeInstructions.find((inst) => inst.pieceId === id && inst.edgeName === name)
    const piece = rawPieces.find((p) => p.id === id)
    if (!e || !piece?.outline?.length) return 0
    const a = piece.outline[e.fromIdx], b = piece.outline[e.toIdx]
    return a && b ? Math.abs(b[0] - a[0]) : 0
  }
  for (const [frontKey, backKey, includeTop] of [['frontPanel', 'backPanel', true], ['hipPanelFront', 'hipPanelBack', false]]) {
    if (bySlot[frontKey].length === 1 && bySlot[backKey].length === 1) {
      const f = bySlot[frontKey][0].id, b = bySlot[backKey][0].id
      const skipTopForYoke = frontKey === 'frontPanel' && leoColorBlockYokes.front && leoColorBlockYokes.back
      if (includeTop && !skipTopForYoke && [f, b].every((id) => hasEdge(id, 'rightTop') && hasEdge(id, 'leftTop'))) {
        const fSpan = getEdgeSpanX(f, 'rightTop'), bSpan = getEdgeSpanX(b, 'rightTop')
        const spanRatio = Math.max(fSpan, bSpan) / Math.max(1e-6, Math.min(fSpan, bSpan))
        if (spanRatio <= 2.2) {
          seamInstructions.push({ id: frontKey + '_rightTop', a: { piece: f, edge: 'rightTop' }, b: { piece: b, edge: 'rightTop' }, reverse: false })
          seamInstructions.push({ id: frontKey + '_leftTop', a: { piece: f, edge: 'leftTop' }, b: { piece: b, edge: 'leftTop' }, reverse: false })
        }
      }
      seamInstructions.push({ id: frontKey + '_rightSide', a: { piece: f, edge: 'rightSide' }, b: { piece: b, edge: 'rightSide' }, reverse: false })
      seamInstructions.push({ id: frontKey + '_leftSide', a: { piece: f, edge: 'leftSide' }, b: { piece: b, edge: 'leftSide' }, reverse: false })
    }
  }

  // Fitted 4-panel dress waist join (`womens_dress`): connect bodice bottom waist to
  // skirt top waist when widths match closely and no separate waistband exists.
  if (
    bySlot.frontPanel.length === 1 && bySlot.backPanel.length === 1 &&
    bySlot.hipPanelFront.length === 1 && bySlot.hipPanelBack.length === 1 &&
    !Object.values(roles).some((r) => r === 'attachWaist' || r === 'attachWaistBack')
  ) {
    for (const [uId, lId, tag] of [
      [bySlot.frontPanel[0].id, bySlot.hipPanelFront[0].id, 'front'],
      [bySlot.backPanel[0].id, bySlot.hipPanelBack[0].id, 'back'],
    ]) {
      const uPiece = rawPieces.find((p) => p.id === uId)
      const lPiece = rawPieces.find((p) => p.id === lId)
      const uR = edgeInstructions.find((e) => e.pieceId === uId && e.edgeName === 'rightSide')
      const uL = edgeInstructions.find((e) => e.pieceId === uId && e.edgeName === 'leftSide')
      const lR = edgeInstructions.find((e) => e.pieceId === lId && e.edgeName === 'rightSide')
      const lL = edgeInstructions.find((e) => e.pieceId === lId && e.edgeName === 'leftSide')
      if (uPiece && lPiece && uR && uL && lR && lL) {
        const uFrom = uR.toIdx, uTo = uL.fromIdx
        const lFrom = lL.toIdx, lTo = lR.fromIdx
        if (
          uFrom !== uTo && lFrom !== lTo &&
          !hasInteriorOverlap(uId, uPiece.outline.length, uFrom, uTo) &&
          !hasInteriorOverlap(lId, lPiece.outline.length, lFrom, lTo)
        ) {
          const uLen = edgeArcLen(uPiece.outline, uFrom, uTo)
          const lLen = edgeArcLen(lPiece.outline, lFrom, lTo)
          if (uLen > 12 && lLen > 12 && Math.max(uLen, lLen) / Math.min(uLen, lLen) <= 1.25) {
            pushClaimedEdge(uId, 'waistBottom', uFrom, uTo, uPiece.outline.length)
            pushClaimedEdge(lId, 'waistTop', lFrom, lTo, lPiece.outline.length)
            addOrientedSeam(`dressWaist_${tag}`, uId, 'waistBottom', lId, 'waistTop', null, true)
          }
        }
      }
    }
  }

  // Open-front un-edged pairs (`abaya`): join right/left front halves to single backPanel with vertical/horizontal orientation check
  if (openFrontPairs.length === 1 && bySlot.backPanel.length === 1) {
    const { rId, lId } = openFrontPairs[0]
    const b = bySlot.backPanel[0].id
    if (hasEdge(rId, 'rightTop') && hasEdge(b, 'rightTop')) {
      addOrientedSeam('openFront_rightTop', rId, 'rightTop', b, 'rightTop', null, true)
    }
    if (hasEdge(lId, 'leftTop') && hasEdge(b, 'leftTop')) {
      addOrientedSeam('openFront_leftTop', lId, 'leftTop', b, 'leftTop', null, true)
    }
    if (hasEdge(rId, 'rightSide') && hasEdge(b, 'rightSide')) {
      addOrientedSeam('openFront_rightSide', rId, 'rightSide', b, 'rightSide', null, false)
    }
    if (hasEdge(lId, 'leftSide') && hasEdge(b, 'leftSide')) {
      addOrientedSeam('openFront_leftSide', lId, 'leftSide', b, 'leftSide', null, false)
    }
    const rPc = rawPieces.find((rp) => rp.id === rId)
    const lPc = rawPieces.find((rp) => rp.id === lId)
    const designTitle = `${payload.patternId || ''} ${payload.designId || ''} ${payload.designName || ''} ${rPc?.label?.en || rPc?.label || ''}`
    const isModestAbaya = /^wa(?:0[1-9]|1\d|20)\b|\babaya\b|عباية/i.test(designTitle)
    if (
      rPc && lPc && rPc.outline.length >= 8 && lPc.outline.length === rPc.outline.length &&
      (isModestAbaya || !/open|cardigan|kimono|coat|jacket|blazer|vest|cape|sherwani|كارديجان|كيمونو|معطف|جاكيت|بليزر/i.test(designTitle))
    ) {
      const rn = rPc.outline.length
      const cfM = mirrorEdgeIndices([{ name: 'centerFront', fromIdx: rn - 1, toIdx: 0 }], rn)[0]
      if (!hasInteriorOverlap(rId, rn, rn - 1, 0) && !hasInteriorOverlap(lId, rn, cfM.fromIdx, cfM.toIdx)) {
        pushClaimedEdge(rId, 'centerFront', rn - 1, 0, rn)
        pushClaimedEdge(lId, 'centerFront', cfM.fromIdx, cfM.toIdx, rn)
        addOrientedSeam('openFront_centerFront', rId, 'centerFront', lId, 'centerFront', null, false)
      }
    }
  }

  // Single full-width hip panel skirt (`girls_dress`): close rightSide <-> leftSide into a tube
  if (bySlot.hipPanelFront.length === 1 && bySlot.hipPanelBack.length === 0) {
    const f = bySlot.hipPanelFront[0].id
    const fPiece = rawPieces.find((p) => p.id === f)
    const hasAuthoredSeam = edgeInstructions.some((e) => e.pieceId === f && e.edgeName.startsWith('seamId_'))
    if (fPiece?.outline?.length >= 4 && !hasAuthoredSeam && hasEdge(f, 'rightSide') && hasEdge(f, 'leftSide')) {
      if (placementHints) placementHints[f] = { ...(placementHints[f] || {}), isSingleHipTube: true }
      seamInstructions.push({ id: 'hipPanelFront_tube', a: { piece: f, edge: 'rightSide' }, b: { piece: f, edge: 'leftSide' }, reverse: true })
    }
  }

  // Princess side-panel outer-side & shoulder seams (frontSide <-> backSide)
  if (princessSides.front.length === 1 && princessSides.back.length === 1) {
    const fs = princessSides.front[0], bs = princessSides.back[0]
    for (const [sideTag, fId, bId] of [['R', fs.rId, bs.rId], ['L', fs.lId, bs.lId]]) {
      if (hasEdge(fId, 'shoulder') && hasEdge(bId, 'shoulder')) {
        seamInstructions.push({ id: `princessSide_shoulder_${sideTag}`, a: { piece: fId, edge: 'shoulder' }, b: { piece: bId, edge: 'shoulder' }, reverse: false })
      }
      if (hasEdge(fId, 'outerSide') && hasEdge(bId, 'outerSide')) {
        seamInstructions.push({ id: `princessSide_outerSide_${sideTag}`, a: { piece: fId, edge: 'outerSide' }, b: { piece: bId, edge: 'outerSide' }, reverse: false })
      }
    }
  }

  // Outer jacket / wrap-coat shoulder seams (connect front shoulder <-> back shoulder on R & L)
  if (jacketOuterFront && jacketOuterBack) {
    addOrientedSeam('jacketShoulder_R', jacketOuterFront.rId, jacketOuterFront.rShoulderEdge, jacketOuterBack.pieceId, jacketOuterBack.rShoulderEdge, null, true)
    addOrientedSeam('jacketShoulder_L', jacketOuterFront.lId, jacketOuterFront.lShoulderEdge, jacketOuterBack.pieceId, jacketOuterBack.lShoulderEdge, null, true)
  }
  if (vestFronts.length === 1 && vestBacks.length === 1) {
    const vf = vestFronts[0], vb = vestBacks[0]
    addOrientedSeam('vestShoulder_R', vf.rId, vf.rShoulderEdge, vb.pieceId, vb.rShoulderEdge, null, true)
    addOrientedSeam('vestShoulder_L', vf.lId, vf.lShoulderEdge, vb.pieceId, vb.lShoulderEdge, null, true)
  }
  closedBlazerFrontPairs.forEach((cf, idx) => {
    addOrientedSeam(idx === 0 ? 'blazerCenterFront' : `blazerCenterFront_${idx}`, cf.rId, cf.edge, cf.lId, cf.edge, null, false)
  })
  if (peplumFronts.length === 1 && peplumBacks.length === 1) {
    const pf = peplumFronts[0], pb = peplumBacks[0]
    const fSides = deriveTorsoEdgeInstructions(pf.outline, { includeTop: false })
    const bSides = deriveTorsoEdgeInstructions(pb.outline, { includeTop: false })
    const fr = fSides.find((e) => e.name === 'rightSide'), fl = fSides.find((e) => e.name === 'leftSide')
    const br = bSides.find((e) => e.name === 'rightSide'), bl = bSides.find((e) => e.name === 'leftSide')
    if (fr && br && !hasInteriorOverlap(pf.id, pf.outline.length, fr.from, fr.to) && !hasInteriorOverlap(pb.id, pb.outline.length, br.from, br.to)) {
      pushClaimedEdge(pf.id, 'peplumRightSide', fr.from, fr.to, pf.outline.length)
      pushClaimedEdge(pb.id, 'peplumRightSide', br.from, br.to, pb.outline.length)
      addOrientedSeam('peplumSide_R', pf.id, 'peplumRightSide', pb.id, 'peplumRightSide', null, false)
    }
    if (fl && bl && !hasInteriorOverlap(pf.id, pf.outline.length, fl.from, fl.to) && !hasInteriorOverlap(pb.id, pb.outline.length, bl.from, bl.to)) {
      pushClaimedEdge(pf.id, 'peplumLeftSide', fl.from, fl.to, pf.outline.length)
      pushClaimedEdge(pb.id, 'peplumLeftSide', bl.from, bl.to, pb.outline.length)
      addOrientedSeam('peplumSide_L', pf.id, 'peplumLeftSide', pb.id, 'peplumLeftSide', null, false)
    }
  }
  if (wrapCoatFrontR && wrapCoatBack) {
    addOrientedSeam('wrapCoatShoulder_R', wrapCoatFrontR.pieceId, wrapCoatFrontR.shoulderEdge, wrapCoatBack.pieceId, wrapCoatBack.rShoulderEdge, null, true)
  }
  if (wrapCoatFrontL && wrapCoatBack) {
    addOrientedSeam('wrapCoatShoulder_L', wrapCoatFrontL.pieceId, wrapCoatFrontL.shoulderEdge, wrapCoatBack.pieceId, wrapCoatBack.lShoulderEdge, null, true)
  }
  if (wrapCoatFrontR && wrapCoatFrontL && wrapCoatBack) {
    const rPc = rawPieces.find((rp) => rp.id === wrapCoatFrontR.pieceId)
    const lPc = rawPieces.find((rp) => rp.id === wrapCoatFrontL.pieceId)
    const coatH = rPc ? (Math.max(...rPc.outline.map((q) => q[1])) - Math.min(...rPc.outline.map((q) => q[1]))) : 0
    const designTitle = `${payload.designId || payload.patternId || ''} ${payload.designName || ''}`
    if (
      rPc && lPc && coatH > 48 &&
      !/\b(open|trench|cardigan|kimono)\b|مفتوح|ترنش|كارديجان/i.test(designTitle)
    ) {
      const rN = rPc.outline.length, lN = lPc.outline.length
      if (!hasInteriorOverlap(rPc.id, rN, rN - 1, 0) && !hasInteriorOverlap(lPc.id, lN, lN - 1, 0)) {
        pushClaimedEdge(rPc.id, 'centerFront', rN - 1, 0, rN)
        pushClaimedEdge(lPc.id, 'centerFront', lN - 1, 0, lN)
        addOrientedSeam('wrapCoatCenterFront', rPc.id, 'centerFront', lPc.id, 'centerFront', null, false)
      }
    }
  }

  // Helper: ensures a multi-point armhole edge can split into Upper + Lower sub-edges when sewing 2-piece sleeves
  const ensureSplitArmhole = (pieceId, edgeName) => {
    const instIdx = edgeInstructions.findIndex((e) => e.pieceId === pieceId && e.edgeName === edgeName)
    if (instIdx < 0) return { upper: edgeName, lower: null }
    const inst = edgeInstructions[instIdx]
    const pc = rawPieces.find((p) => p.id === pieceId)
    if (!pc?.outline?.length) return { upper: edgeName, lower: null }
    const n = pc.outline.length
    const chain = []
    let cur = inst.fromIdx, guard = 0
    while (true) {
      chain.push(cur)
      if (cur === inst.toIdx) break
      cur = (cur + 1) % n
      if (++guard > n) return { upper: edgeName, lower: null }
    }
    if (chain.length < 3) return { upper: edgeName, lower: null }
    // Pick the penultimate point along the armhole toward underarm (y max end)
    const fromY = pc.outline[inst.fromIdx][1], toY = pc.outline[inst.toIdx][1]
    const splitPt = toY >= fromY ? chain[chain.length - 2] : chain[1]
    const uName = `${edgeName}_upper`
    const lName = `${edgeName}_lower`
    edgeInstructions.splice(instIdx, 1)
    if (toY >= fromY) {
      pushEdge(pieceId, uName, inst.fromIdx, splitPt)
      pushEdge(pieceId, lName, splitPt, inst.toIdx)
    } else {
      pushEdge(pieceId, lName, inst.fromIdx, splitPt)
      pushEdge(pieceId, uName, splitPt, inst.toIdx)
    }
    return { upper: uName, lower: lName }
  }

  // Color-block / diagonal yoked leotards (`gy*`): connect Front/Back Yoke shoulders &
  // yoke-to-body split seams, and route sleeve armholes onto the yokes when sleeved.
  let leoYokeArmTargets = null
  if (leoColorBlockYokes.front && leoColorBlockYokes.back) {
    const fy = leoColorBlockYokes.front
    const by = leoColorBlockYokes.back
    if (!hasInteriorOverlap(fy.id, fy.N, fy.shInner, fy.armTop) &&
        !hasInteriorOverlap(by.id, by.N, by.shInner, by.armTop)) {
      pushClaimedEdge(fy.id, 'yokeShoulder_R', fy.shInner, fy.armTop, fy.N)
      pushClaimedEdge(by.id, 'yokeShoulder_R', by.shInner, by.armTop, by.N)
      addOrientedSeam('leoYokeShoulder_R', fy.id, 'yokeShoulder_R', by.id, 'yokeShoulder_R', false, true)
      const fyLFrom = (fy.N - fy.armTop) % fy.N, fyLTo = (fy.N - fy.shInner) % fy.N
      const byLFrom = (by.N - by.armTop) % by.N, byLTo = (by.N - by.shInner) % by.N
      if (!hasInteriorOverlap(fy.id, fy.N, fyLFrom, fyLTo) && !hasInteriorOverlap(by.id, by.N, byLFrom, byLTo)) {
        pushClaimedEdge(fy.id, 'yokeShoulder_L', fyLFrom, fyLTo, fy.N)
        pushClaimedEdge(by.id, 'yokeShoulder_L', byLFrom, byLTo, by.N)
        addOrientedSeam('leoYokeShoulder_L', fy.id, 'yokeShoulder_L', by.id, 'yokeShoulder_L', false, true)
      }
    }
    for (const [yk, bodyId, tag] of [
      [fy, bySlot.frontPanel[0]?.id, 'Front'],
      [by, bySlot.backPanel[0]?.id, 'Back'],
    ]) {
      if (!yk || !bodyId) continue
      if (yk.midBot > yk.armBot && yk.midBot < yk.N && !hasInteriorOverlap(yk.id, yk.N, yk.armBot, yk.midBot) && hasEdge(bodyId, 'rightTop')) {
        pushClaimedEdge(yk.id, 'yokeSplit_R', yk.armBot, yk.midBot, yk.N)
        addOrientedSeam(`leoYokeSplit${tag}_R`, yk.id, 'yokeSplit_R', bodyId, 'rightTop', null, true)
      }
      const lBotFrom = yk.midBot, lBotTo = (yk.N - yk.armBot) % yk.N
      if (lBotTo > lBotFrom && !hasInteriorOverlap(yk.id, yk.N, lBotFrom, lBotTo) && hasEdge(bodyId, 'leftTop')) {
        pushClaimedEdge(yk.id, 'yokeSplit_L', lBotFrom, lBotTo, yk.N)
        addOrientedSeam(`leoYokeSplit${tag}_L`, yk.id, 'yokeSplit_L', bodyId, 'leftTop', null, true)
      }
    }
    if (hasSleeves) {
      let claimedBoth = 0
      for (const yk of [fy, by]) {
        const lArmFrom = (yk.N - yk.armBot) % yk.N, lArmTo = (yk.N - yk.armTop) % yk.N
        if (!hasInteriorOverlap(yk.id, yk.N, yk.armTop, yk.armBot) && !hasInteriorOverlap(yk.id, yk.N, lArmFrom, lArmTo)) {
          pushClaimedEdge(yk.id, 'rightArmhole', yk.armTop, yk.armBot, yk.N)
          pushClaimedEdge(yk.id, 'leftArmhole', lArmFrom, lArmTo, yk.N)
          claimedBoth++
        }
      }
      if (claimedBoth === 2) {
        leoYokeArmTargets = {
          rightFront: { piece: fy.id, edge: 'rightArmhole' },
          rightBack: { piece: by.id, edge: 'rightArmhole' },
          leftFront: { piece: fy.id, edge: 'leftArmhole' },
          leftBack: { piece: by.id, edge: 'leftArmhole' },
        }
      }
    }
  }

  // Merge multi-layer sibling hints BEFORE lazy 3D untwisting so placed layers reflect their offset.
  for (const members of Object.values(bySlot)) {
    if (members.length > 1) {
      members.forEach((m, i) => { placementHints[m.id] = { ...(placementHints[m.id] || {}), index: i, count: members.length } })
    }
  }
  for (const group of [layeredFronts, layeredBacks]) {
    if (group.length > 1) {
      group.sort((a, b) => (a.layerRank ?? 2) - (b.layerRank ?? 2))
      group.forEach((entry, i) => {
        for (const id of entry.ids) placementHints[id] = { ...(placementHints[id] || {}), index: i, count: group.length }
      })
    }
  }

  // Lazy memoized 3D endpoint orienter for ambiguous 2-contributor body/vertical seams
  let placedCache = null
  const getPlaced3D = (pieceId) => {
    if (!payload.measurements) return null
    if (!placedCache) placedCache = new Map()
    if (placedCache.has(pieceId)) return placedCache.get(pieceId)
    const piece = rawPieces.find((rp) => rp.id === pieceId)
    const role = roles[pieceId]
    if (!piece?.outline?.length || !role) { placedCache.set(pieceId, null); return null }
    const dims = computeBodyDims(payload.measurements, payload.category || 'women')
    const placed = placePiece({ pieceId, role, positions2D: piece.outline, placementHint: placementHints[pieceId] }, dims, 'standing')
    placedCache.set(pieceId, placed)
    return placed
  }
  const dist3 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
  const sampleEdge3D = (p3, n, edge, t) => {
    const step = (edge.toIdx - edge.fromIdx + n) % n
    if (step === 0) return p3[edge.fromIdx]
    const f = t * step
    const i0 = Math.min(step - 1, Math.floor(f))
    const a = f - i0
    const u = p3[(edge.fromIdx + i0) % n]
    const v = p3[(edge.fromIdx + i0 + 1) % n]
    if (!u || !v) return p3[edge.fromIdx]
    return [u[0] + (v[0] - u[0]) * a, u[1] + (v[1] - u[1]) * a, u[2] + (v[2] - u[2]) * a]
  }
  const push3DOrientedSeam = (id, pAId, edgeA, pBId, edgeB, defaultRev = false) => {
    const eA = edgeInstructions.find((e) => e.pieceId === pAId && e.edgeName === edgeA)
    const eB = edgeInstructions.find((e) => e.pieceId === pBId && e.edgeName === edgeB)
    if (!eA || !eB) return
    let rev = defaultRev
    const p3A = getPlaced3D(pAId), p3B = getPlaced3D(pBId)
    const aPc = rawPieces.find((p) => p.id === pAId), bPc = rawPieces.find((p) => p.id === pBId)
    if (p3A && p3B && aPc?.outline?.length && bPc?.outline?.length) {
      let dSame = 0, dRev = 0
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const qA = sampleEdge3D(p3A, aPc.outline.length, eA, t)
        const qBSame = sampleEdge3D(p3B, bPc.outline.length, eB, t)
        const qBRev = sampleEdge3D(p3B, bPc.outline.length, eB, 1 - t)
        if (qA && qBSame && qBRev) {
          dSame += dist3(qA, qBSame)
          dRev += dist3(qA, qBRev)
        }
      }
      if (Math.abs(dSame - dRev) > 1e-3) rev = dRev < dSame
    } else if (aPc && bPc) {
      const dyA = aPc.outline[eA.toIdx][1] - aPc.outline[eA.fromIdx][1]
      const dyB = bPc.outline[eB.toIdx][1] - bPc.outline[eB.fromIdx][1]
      if (Math.abs(dyA) > 0.2 && Math.abs(dyB) > 0.2) rev = dyA * dyB < 0
    }
    seamInstructions.push({ id, a: { piece: pAId, edge: edgeA }, b: { piece: pBId, edge: edgeB }, reverse: rev })
  }

  // Automatic Sleeve Cap -> Front & Back Bodice / Jacket Armhole seams (1-piece AND 2-piece sleeves!)
  if (sleevePairs.length >= 1 || twoPieceCount >= 1) {
    let armTargets = null
    if (princessSides.front.length === 1 && princessSides.back.length === 1) {
      const fs = princessSides.front[0], bs = princessSides.back[0]
      if (hasEdge(fs.rId, 'armhole') && hasEdge(bs.rId, 'armhole')) {
        armTargets = {
          rightFront: { piece: fs.rId, edge: 'armhole' },
          rightBack: { piece: bs.rId, edge: 'armhole' },
          leftFront: hasEdge(fs.lId, 'armhole') ? { piece: fs.lId, edge: 'armhole' } : null,
          leftBack: hasEdge(bs.lId, 'armhole') ? { piece: bs.lId, edge: 'armhole' } : null,
        }
      }
    } else if (jacketOuterFront && jacketOuterBack) {
      armTargets = {
        rightFront: { piece: jacketOuterFront.rId, edge: jacketOuterFront.rArmEdge, lowerEdge: jacketOuterFront.rArmLowerEdge },
        rightBack: { piece: jacketOuterBack.pieceId, edge: jacketOuterBack.rArmEdge, lowerEdge: jacketOuterBack.rArmLowerEdge },
        leftFront: { piece: jacketOuterFront.lId, edge: jacketOuterFront.lArmEdge, lowerEdge: jacketOuterFront.lArmLowerEdge },
        leftBack: { piece: jacketOuterBack.pieceId, edge: jacketOuterBack.lArmEdge, lowerEdge: jacketOuterBack.lArmLowerEdge },
      }
    } else if (wrapCoatFrontR && wrapCoatFrontL && wrapCoatBack) {
      armTargets = {
        rightFront: { piece: wrapCoatFrontR.pieceId, edge: wrapCoatFrontR.armEdge, lowerEdge: wrapCoatFrontR.armLowerEdge },
        rightBack: { piece: wrapCoatBack.pieceId, edge: wrapCoatBack.rArmEdge, lowerEdge: wrapCoatBack.rArmLowerEdge },
        leftFront: { piece: wrapCoatFrontL.pieceId, edge: wrapCoatFrontL.armEdge, lowerEdge: wrapCoatFrontL.armLowerEdge },
        leftBack: { piece: wrapCoatBack.pieceId, edge: wrapCoatBack.lArmEdge, lowerEdge: wrapCoatBack.lArmLowerEdge },
      }
    } else if (leoYokeArmTargets) {
      armTargets = leoYokeArmTargets
    } else if (bySlot.frontPanel.length === 1 && bySlot.backPanel.length === 1) {
      const f = bySlot.frontPanel[0].id, b = bySlot.backPanel[0].id
      if (hasEdge(f, 'rightArmhole') && hasEdge(b, 'rightArmhole')) {
        armTargets = {
          rightFront: { piece: f, edge: 'rightArmhole' },
          rightBack: { piece: b, edge: 'rightArmhole' },
          leftFront: hasEdge(f, 'leftArmhole') ? { piece: f, edge: 'leftArmhole' } : null,
          leftBack: hasEdge(b, 'leftArmhole') ? { piece: b, edge: 'leftArmhole' } : null,
        }
      }
    } else if (openFrontPairs.length === 1 && bySlot.backPanel.length === 1) {
      const { rId, lId } = openFrontPairs[0], b = bySlot.backPanel[0].id
      if (hasEdge(rId, 'rightArmhole') && hasEdge(b, 'rightArmhole')) {
        armTargets = {
          rightFront: { piece: rId, edge: 'rightArmhole' },
          rightBack: { piece: b, edge: 'rightArmhole' },
          leftFront: hasEdge(lId, 'leftArmhole') ? { piece: lId, edge: 'leftArmhole' } : null,
          leftBack: hasEdge(b, 'leftArmhole') ? { piece: b, edge: 'leftArmhole' } : null,
        }
      }
    }

    if (armTargets && sleevePairs.length >= 1) {
      const primarySleeve = sleevePairs[0]
      addOrientedSeam(`${primarySleeve.rightId}_capFront`, armTargets.rightFront.piece, armTargets.rightFront.edge, primarySleeve.rightId, 'capFront')
      addOrientedSeam(`${primarySleeve.rightId}_capBack`, armTargets.rightBack.piece, armTargets.rightBack.edge, primarySleeve.rightId, 'capBack')
      if (primarySleeve.leftId && armTargets.leftFront && armTargets.leftBack) {
        addOrientedSeam(`${primarySleeve.leftId}_capFront`, armTargets.leftFront.piece, armTargets.leftFront.edge, primarySleeve.leftId, 'capFront')
        addOrientedSeam(`${primarySleeve.leftId}_capBack`, armTargets.leftBack.piece, armTargets.leftBack.edge, primarySleeve.leftId, 'capBack')
      }
    }

    if (armTargets && twoPieceCount >= 1) {
      const up = twoPieceSleeves.upper[0], dn = twoPieceSleeves.under[0]
      const sides = [['R', up.rId, dn.rId, armTargets.rightFront, armTargets.rightBack]]
      if (up.lId && dn.lId && armTargets.leftFront && armTargets.leftBack) {
        sides.push(['L', up.lId, dn.lId, armTargets.leftFront, armTargets.leftBack])
      }
      for (const [tag, uId, dId, fTgt, bTgt] of sides) {
        const fSplit = fTgt.lowerEdge ? { upper: fTgt.edge, lower: fTgt.lowerEdge } : ensureSplitArmhole(fTgt.piece, fTgt.edge)
        const bSplit = bTgt.lowerEdge ? { upper: bTgt.edge, lower: bTgt.lowerEdge } : ensureSplitArmhole(bTgt.piece, bTgt.edge)
        addOrientedSeam(`${uId}_capFront_${tag}`, fTgt.piece, fSplit.upper, uId, 'capFront')
        addOrientedSeam(`${uId}_capBack_${tag}`, bTgt.piece, bSplit.upper, uId, 'capBack')
        if (fSplit.lower && hasEdge(dId, 'capUnderFront')) {
          addOrientedSeam(`${dId}_capUnderFront_${tag}`, fTgt.piece, fSplit.lower, dId, 'capUnderFront')
        }
        if (bSplit.lower && hasEdge(dId, 'capUnderBack')) {
          addOrientedSeam(`${dId}_capUnderBack_${tag}`, bTgt.piece, bSplit.lower, dId, 'capUnderBack')
        }
      }
    }
  }

  resolveGoreSeamTargets(goreByRole, edgeInstructions, seamInstructions, pushClaimedEdge, pairGoresAsHipPanels, placementHints)
  if (placedCache) placedCache.clear()

  // Princess-seamed gown waist join: stitch all 6 bodice waist edges (FC, FS_R/L, BC, BS_R/L)
  // directly to the gored skirt waist when no separate waistband piece exists.
  const hasSeparateWaistband = activePieces.some((ap) => resolveSchemaRole(ap.role)?.role === 'waistband')
  const hasGoreRing = seamInstructions.some((s) => s.id.startsWith('goreRing_'))
  const hasGorePair = seamInstructions.some((s) => s.id.startsWith('gorePair_'))
  if (
    !hasSeparateWaistband &&
    princessCenters.front && princessCenters.back &&
    princessSides.front.length === 1 && princessSides.back.length === 1 &&
    (hasGoreRing || hasGorePair)
  ) {
    const fcId = princessCenters.front
    const bcId = princessCenters.back
    const fs = princessSides.front[0]
    const bs = princessSides.back[0]

    const pickWaistSpanCenter = (pid) => {
      const pc = rawPieces.find((p) => p.id === pid)
      if (!pc?.outline?.length) return null
      const pts = pc.outline
      const n = pts.length
      const half = Math.floor(n / 2)
      const edges = edgeInstructions.filter((e) => e.pieceId === pid)
      const rEdge = edges.find((e) => e.edgeName === 'rightSide' || /_R$/.test(e.edgeName))
      const lEdge = edges.find((e) => e.edgeName === 'leftSide' || /_L$/.test(e.edgeName))
      if (!rEdge || !lEdge) return null
      const rBot = pts[rEdge.toIdx][1] >= pts[rEdge.fromIdx][1] ? rEdge.toIdx : rEdge.fromIdx
      const lBot = pts[lEdge.fromIdx][1] >= pts[lEdge.toIdx][1] ? lEdge.fromIdx : lEdge.toIdx
      if (rBot === lBot || rBot > half || lBot < half) return null
      if (hasInteriorOverlap(pid, n, rBot, lBot)) return null
      return { fromIdx: rBot, toIdx: lBot, n }
    }

    const pickWaistSpanSide = (pid) => {
      const pc = rawPieces.find((p) => p.id === pid)
      if (!pc?.outline?.length) return null
      const pts = pc.outline
      const n = pts.length
      const edges = edgeInstructions.filter((e) => e.pieceId === pid)
      const innerEdge = edges.find((e) => e.edgeName === 'seam0')
      const outerEdge = edges.find((e) => e.edgeName === 'outerSide')
      if (!innerEdge || !outerEdge) return null
      const innerBot = pts[innerEdge.toIdx][1] >= pts[innerEdge.fromIdx][1] ? innerEdge.toIdx : innerEdge.fromIdx
      const outerBot = pts[outerEdge.toIdx][1] >= pts[outerEdge.fromIdx][1] ? outerEdge.toIdx : outerEdge.fromIdx
      if (innerBot === outerBot) return null
      const fwdOk = !hasInteriorOverlap(pid, n, innerBot, outerBot)
      const bwdOk = !hasInteriorOverlap(pid, n, outerBot, innerBot)
      if (!fwdOk && !bwdOk) return null
      const fwdLen = fwdOk ? edgeArcLen(pts, innerBot, outerBot) : Infinity
      const bwdLen = bwdOk ? edgeArcLen(pts, outerBot, innerBot) : Infinity
      return fwdLen <= bwdLen
        ? { fromIdx: innerBot, toIdx: outerBot, n }
        : { fromIdx: outerBot, toIdx: innerBot, n }
    }

    const buildSplitGoreWaist = (gid, fracs) => {
      const pc = rawPieces.find((p) => p.id === gid)
      if (!pc?.outline?.length) return null
      const gLeft = edgeInstructions.find((e) => e.pieceId === gid && e.edgeName === 'goreLeft')
      const gRight = edgeInstructions.find((e) => e.pieceId === gid && e.edgeName === 'goreRight')
      if (!gLeft || !gRight) return null
      const wStart = gLeft.toIdx
      const wEnd = gRight.fromIdx
      if (wStart === wEnd || hasInteriorOverlap(gid, pc.outline.length, wStart, wEnd)) return null

      // Walk wStart -> wEnd and collect segment cum lengths
      const walkChain = () => {
        const ch = []
        let cur = wStart, guard = 0
        while (true) {
          ch.push(cur)
          if (cur === wEnd) break
          cur = (cur + 1) % pc.outline.length
          if (++guard > pc.outline.length) return null
        }
        return ch
      }
      const chain0 = walkChain()
      if (!chain0 || chain0.length < 2) return null
      let cum = [0]
      for (let k = 1; k < chain0.length; k++) {
        const a = pc.outline[chain0[k - 1]], b = pc.outline[chain0[k]]
        cum.push(cum[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]))
      }
      const totalLen = cum[cum.length - 1]
      if (totalLen < 4) return null

      // Insert fractional split vertices into pc.outline one-by-one while remapping indices
      const splitIndices = [wStart]
      const splicePoint = (segStartIdx, segNextIdx, pt) => {
        const oldN = pc.outline.length
        const isWrap = segStartIdx === oldN - 1 && segNextIdx === 0
        const insertAt = isWrap ? oldN : segStartIdx + 1
        pc.outline.splice(insertAt, 0, pt)
        if (!isWrap) {
          for (const e of edgeInstructions) {
            if (e.pieceId !== gid) continue
            if (e.fromIdx >= insertAt) e.fromIdx += 1
            if (e.toIdx >= insertAt) e.toIdx += 1
          }
          if (claimedIndices[gid]) {
            const nextSet = new Set()
            for (const idx of claimedIndices[gid]) nextSet.add(idx >= insertAt ? idx + 1 : idx)
            claimedIndices[gid] = nextSet
          }
          for (let si = 0; si < splitIndices.length; si++) {
            if (splitIndices[si] >= insertAt) splitIndices[si] += 1
          }
        }
        return insertAt
      }

      for (const f of fracs) {
        const curChain = []
        const curStart = splitIndices[0]
        const curEnd = gRight.fromIdx
        let cur = curStart, guard = 0
        while (true) {
          curChain.push(cur)
          if (cur === curEnd) break
          cur = (cur + 1) % pc.outline.length
          if (++guard > pc.outline.length) break
        }
        cum = [0]
        for (let k = 1; k < curChain.length; k++) {
          const a = pc.outline[curChain[k - 1]], b = pc.outline[curChain[k]]
          cum.push(cum[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]))
        }
        const tot = cum[cum.length - 1]
        const want = f * tot
        let existingIdx = null
        for (let k = 1; k < curChain.length - 1; k++) {
          if (Math.abs(cum[k] - want) <= Math.max(0.8, tot * 0.08)) {
            existingIdx = curChain[k]
            break
          }
        }
        if (existingIdx != null) {
          splitIndices.push(existingIdx)
        } else {
          for (let k = 1; k < curChain.length; k++) {
            if (cum[k] >= want - 1e-6 || k === curChain.length - 1) {
              const segLen = Math.max(1e-6, cum[k] - cum[k - 1])
              const t = Math.max(0, Math.min(1, (want - cum[k - 1]) / segLen))
              const iA = curChain[k - 1], iB = curChain[k]
              const pA = pc.outline[iA], pB = pc.outline[iB]
              const pt = [pA[0] + (pB[0] - pA[0]) * t, pA[1] + (pB[1] - pA[1]) * t]
              splitIndices.push(splicePoint(iA, iB, pt))
              break
            }
          }
        }
      }
      splitIndices.push(gRight.fromIdx)

      const edgeNames = []
      const nFin = pc.outline.length
      for (let i = 0; i < splitIndices.length - 1; i++) {
        const ename = splitIndices.length === 2 ? 'waistTop' : `waistTop_${i}`
        pushClaimedEdge(gid, ename, splitIndices[i], splitIndices[i + 1], nFin)
        edgeNames.push(ename)
      }
      return edgeNames
    }

    const bodiceTargets = [
      { id: fcId, span: pickWaistSpanCenter(fcId), tag: 'fc' },
      { id: bcId, span: pickWaistSpanCenter(bcId), tag: 'bc' },
      { id: fs.rId, span: pickWaistSpanSide(fs.rId), tag: 'fsR' },
      { id: fs.lId, span: pickWaistSpanSide(fs.lId), tag: 'fsL' },
      { id: bs.rId, span: pickWaistSpanSide(bs.rId), tag: 'bsR' },
      { id: bs.lId, span: pickWaistSpanSide(bs.lId), tag: 'bsL' },
    ]

    if (bodiceTargets.every((bt) => bt.span)) {
      if (hasGoreRing && goreByRole.goreFront[0] && goreByRole.goreBack[0] && goreByRole.goreSideRight[0] && goreByRole.goreSideLeft[0]) {
        const gfId = goreByRole.goreFront[0].id
        const gbId = goreByRole.goreBack[0].id
        const gsrId = goreByRole.goreSideRight[0].id
        const gslId = goreByRole.goreSideLeft[0].id
        const eGF = buildSplitGoreWaist(gfId, [])
        const eGB = buildSplitGoreWaist(gbId, [])
        const eGSR = buildSplitGoreWaist(gsrId, [0.5])
        const eGSL = buildSplitGoreWaist(gslId, [0.5])
        if (eGF && eGB && eGSR?.length === 2 && eGSL?.length === 2) {
          for (const bt of bodiceTargets) {
            pushClaimedEdge(bt.id, 'waistBottom', bt.span.fromIdx, bt.span.toIdx, bt.span.n)
            placementHints[bt.id] = { ...(placementHints[bt.id] || {}), sewnToSkirtWaist: true }
          }
          for (const gid of [gfId, gbId, gsrId, gslId]) {
            placementHints[gid] = { ...(placementHints[gid] || {}), sewnToBodiceWaist: true }
          }
          if (placedCache) placedCache.clear()

          const avgEdgeZ = (gid, edgeName) => {
            const p3 = getPlaced3D(gid)
            const eg = edgeInstructions.find((e) => e.pieceId === gid && e.edgeName === edgeName)
            if (!p3 || !eg) return 0
            return 0.5 * ((p3[eg.fromIdx]?.[2] ?? 0) + (p3[eg.toIdx]?.[2] ?? 0))
          }
          const srFront = avgEdgeZ(gsrId, eGSR[0]) >= avgEdgeZ(gsrId, eGSR[1]) ? eGSR[0] : eGSR[1]
          const srBack = srFront === eGSR[0] ? eGSR[1] : eGSR[0]
          const slFront = avgEdgeZ(gslId, eGSL[0]) >= avgEdgeZ(gslId, eGSL[1]) ? eGSL[0] : eGSL[1]
          const slBack = slFront === eGSL[0] ? eGSL[1] : eGSL[0]

          push3DOrientedSeam('gownWaist_FC', fcId, 'waistBottom', gfId, eGF[0], false)
          push3DOrientedSeam('gownWaist_BC', bcId, 'waistBottom', gbId, eGB[0], false)
          push3DOrientedSeam('gownWaist_FS_R', fs.rId, 'waistBottom', gsrId, srFront, false)
          push3DOrientedSeam('gownWaist_BS_R', bs.rId, 'waistBottom', gsrId, srBack, false)
          push3DOrientedSeam('gownWaist_FS_L', fs.lId, 'waistBottom', gslId, slFront, false)
          push3DOrientedSeam('gownWaist_BS_L', bs.lId, 'waistBottom', gslId, slBack, false)
        }
      } else if (hasGorePair && goreByRole.goreFront[0] && goreByRole.goreBack[0]) {
        const gfId = goreByRole.goreFront[0].id
        const gbId = goreByRole.goreBack[0].id
        const eGF = buildSplitGoreWaist(gfId, [0.28, 0.72])
        const eGB = buildSplitGoreWaist(gbId, [0.28, 0.72])
        if (eGF?.length === 3 && eGB?.length === 3) {
          for (const bt of bodiceTargets) {
            pushClaimedEdge(bt.id, 'waistBottom', bt.span.fromIdx, bt.span.toIdx, bt.span.n)
            placementHints[bt.id] = { ...(placementHints[bt.id] || {}), sewnToSkirtWaist: true }
          }
          for (const gid of [gfId, gbId]) {
            placementHints[gid] = { ...(placementHints[gid] || {}), sewnToBodiceWaist: true }
          }
          if (placedCache) placedCache.clear()

          const avgEdgeX = (gid, edgeName) => {
            const p3 = getPlaced3D(gid)
            const eg = edgeInstructions.find((e) => e.pieceId === gid && e.edgeName === edgeName)
            if (!p3 || !eg) return 0
            return 0.5 * ((p3[eg.fromIdx]?.[0] ?? 0) + (p3[eg.toIdx]?.[0] ?? 0))
          }
          const sortFrontEdges = [...eGF].sort((ea, eb) => avgEdgeX(gfId, eb) - avgEdgeX(gfId, ea))
          const sortBackEdges = [...eGB].sort((ea, eb) => avgEdgeX(gbId, eb) - avgEdgeX(gbId, ea))
          push3DOrientedSeam('gownWaist_FS_R', fs.rId, 'waistBottom', gfId, sortFrontEdges[0], false)
          push3DOrientedSeam('gownWaist_FC', fcId, 'waistBottom', gfId, sortFrontEdges[1], false)
          push3DOrientedSeam('gownWaist_FS_L', fs.lId, 'waistBottom', gfId, sortFrontEdges[2], false)
          push3DOrientedSeam('gownWaist_BS_R', bs.rId, 'waistBottom', gbId, sortBackEdges[0], false)
          push3DOrientedSeam('gownWaist_BC', bcId, 'waistBottom', gbId, sortBackEdges[1], false)
          push3DOrientedSeam('gownWaist_BS_L', bs.lId, 'waistBottom', gbId, sortBackEdges[2], false)
        }
      }
    }
  }

  // Underwear brief/trunk/boxer closure: crotch gusset, inseams (if legged), waistband, and bilateral leg elastics
  if (briefFrontId && briefBackId && briefGussets.length > 0 && hasEdge(briefFrontId, 'crotchSeam') && hasEdge(briefBackId, 'crotchSeam')) {
    const gId = briefGussets[0]
    if (hasEdge(gId, 'gussetFront')) {
      push3DOrientedSeam('briefCrotch_front', briefFrontId, 'crotchSeam', gId, 'gussetFront', true)
    }
    if (hasEdge(gId, 'gussetBack')) {
      push3DOrientedSeam('briefCrotch_back', briefBackId, 'crotchSeam', gId, 'gussetBack', false)
    }
  }
  if (briefFrontId && briefBackId && hasEdge(briefFrontId, 'rightInseam') && hasEdge(briefBackId, 'rightInseam')) {
    push3DOrientedSeam('briefInseam_R', briefFrontId, 'rightInseam', briefBackId, 'rightInseam', true)
    if (hasEdge(briefFrontId, 'leftInseam') && hasEdge(briefBackId, 'leftInseam')) {
      push3DOrientedSeam('briefInseam_L', briefFrontId, 'leftInseam', briefBackId, 'leftInseam', true)
    }
  }
  if (briefFrontId && briefBackId && briefWaistId && hasEdge(briefFrontId, 'waistSeam') && hasEdge(briefBackId, 'waistSeam')) {
    push3DOrientedSeam('briefWaist_front', briefFrontId, 'waistSeam', briefWaistId, 'waistAttachFront', true)
    push3DOrientedSeam('briefWaist_back', briefBackId, 'waistSeam', briefWaistId, 'waistAttachBack', false)
    push3DOrientedSeam('briefWaist_close', briefWaistId, 'waistEndBack', briefWaistId, 'waistEndFront', true)
  }
  if (briefFrontId && briefBackId && briefLegPair && hasEdge(briefFrontId, 'rightLegOpening') && hasEdge(briefBackId, 'rightLegOpening')) {
    const { rId, lId } = briefLegPair
    const gId = briefGussets[0]
    push3DOrientedSeam('briefLegR_front', briefFrontId, 'rightLegOpening', rId, 'legAttachFront', false)
    if (gId && hasEdge(gId, 'gussetRight') && hasEdge(rId, 'legGussetSide')) {
      push3DOrientedSeam('briefLegR_gusset', gId, 'gussetRight', rId, 'legGussetSide', false)
    }
    push3DOrientedSeam('briefLegR_back', briefBackId, 'rightLegOpening', rId, 'legAttachBack', true)
    push3DOrientedSeam('briefLegR_close', rId, 'legEndBack', rId, 'legEndFront', true)
    push3DOrientedSeam('briefLegL_front', briefFrontId, 'leftLegOpening', lId, 'legAttachFront', false)
    if (gId && hasEdge(gId, 'gussetLeft') && hasEdge(lId, 'legGussetSide')) {
      push3DOrientedSeam('briefLegL_gusset', gId, 'gussetLeft', lId, 'legGussetSide', false)
    }
    push3DOrientedSeam('briefLegL_back', briefBackId, 'leftLegOpening', lId, 'legAttachBack', true)
    push3DOrientedSeam('briefLegL_close', lId, 'legEndFront', lId, 'legEndBack', true)
  }
  if (sportBraFrontId && sportBraBackId && sportBraBandId && hasEdge(sportBraFrontId, 'sportBandAttach') && hasEdge(sportBraBackId, 'sportBandAttach')) {
    push3DOrientedSeam('sportBand_front', sportBraFrontId, 'sportBandAttach', sportBraBandId, 'bandAttachFront', true)
    push3DOrientedSeam('sportBand_back', sportBraBackId, 'sportBandAttach', sportBraBandId, 'bandAttachBack', false)
    push3DOrientedSeam('sportBand_close', sportBraBandId, 'bandEndBack', sportBraBandId, 'bandEndFront', true)
  }

  // Sew 18 cup-bra designs (`wb01..gb10`) that declare no seam edges:
  // connect Center Bridge <-> R/L Cups <-> R/L Back Bands <-> Back Closure & R/L Straps.
  {
    const cupR = rawPieces.find((p) => roles[p.id] === 'attachBust' && p.id.endsWith('_r') && p.outline.length === 21)
    const cupL = rawPieces.find((p) => roles[p.id] === 'attachBust' && p.id.endsWith('_l') && p.outline.length === 21)
    const bridgeP = rawPieces.find((p) => roles[p.id] === 'attachBust' && !p.id.endsWith('_r') && !p.id.endsWith('_l') && p.outline.length === 16)
    const bandR = rawPieces.find((p) => roles[p.id] === 'attachUnderbust' && p.id.endsWith('_r') && p.outline.length === 9)
    const bandL = rawPieces.find((p) => roles[p.id] === 'attachUnderbust' && p.id.endsWith('_l') && p.outline.length === 9)
    const strapR = rawPieces.find((p) => roles[p.id] === 'attachStrap' && p.id.endsWith('_r') && p.outline.length === 4)
    const strapL = rawPieces.find((p) => roles[p.id] === 'attachStrap' && p.id.endsWith('_l') && p.outline.length === 4)
    const hasCupSeamAlready = seamInstructions.some((s) =>
      [cupR?.id, cupL?.id, bridgeP?.id, bandR?.id, bandL?.id].includes(s.a.piece) ||
      [cupR?.id, cupL?.id, bridgeP?.id, bandR?.id, bandL?.id].includes(s.b.piece),
    )
    if (cupR && cupL && bridgeP && bandR && bandL && !hasCupSeamAlready) {
      const hasStraps = Boolean(strapR && strapL)
      const braPieces = hasStraps
        ? [cupR, cupL, bridgeP, bandR, bandL, strapR, strapL]
        : [cupR, cupL, bridgeP, bandR, bandL]
      for (const bp of braPieces) {
        placementHints[bp.id] = {
          ...(placementHints[bp.id] || {}),
          sewnCupBra: true,
          pinTopForStrapless: !hasStraps,
        }
      }
      if (placedCache) placedCache.clear()

      pushClaimedEdge(bridgeP.id, 'bridgeRight', 6, 7, 16)
      pushClaimedEdge(bridgeP.id, 'bridgeLeft', 9, 10, 16)
      pushClaimedEdge(cupR.id, 'cupInner', 20, 0, 21)
      pushClaimedEdge(cupR.id, 'cupWing', 12, 16, 21)
      pushClaimedEdge(cupL.id, 'cupInner', 20, 0, 21)
      pushClaimedEdge(cupL.id, 'cupWing', 4, 8, 21)
      pushClaimedEdge(bandR.id, 'bandInner', 0, 1, 9)
      pushClaimedEdge(bandR.id, 'bandBack', 7, 8, 9)
      pushClaimedEdge(bandL.id, 'bandInner', 7, 8, 9)
      pushClaimedEdge(bandL.id, 'bandBack', 0, 1, 9)
      if (hasStraps) {
        pushClaimedEdge(cupR.id, 'cupApex', 5, 7, 21)
        pushClaimedEdge(cupL.id, 'cupApex', 13, 15, 21)
        pushClaimedEdge(bandR.id, 'bandStrap', 6, 7, 9)
        pushClaimedEdge(bandL.id, 'bandStrap', 1, 2, 9)
        pushClaimedEdge(strapR.id, 'strapFront', 0, 1, 4)
        pushClaimedEdge(strapR.id, 'strapBack', 2, 3, 4)
        pushClaimedEdge(strapL.id, 'strapFront', 2, 3, 4)
        pushClaimedEdge(strapL.id, 'strapBack', 0, 1, 4)
      }

      push3DOrientedSeam('braBridge_R', bridgeP.id, 'bridgeRight', cupR.id, 'cupInner', true)
      push3DOrientedSeam('braBridge_L', bridgeP.id, 'bridgeLeft', cupL.id, 'cupInner', false)
      push3DOrientedSeam('braWing_R', cupR.id, 'cupWing', bandR.id, 'bandInner', true)
      push3DOrientedSeam('braWing_L', cupL.id, 'cupWing', bandL.id, 'bandInner', true)
      push3DOrientedSeam('braBackClose', bandR.id, 'bandBack', bandL.id, 'bandBack', true)
      if (hasStraps) {
        push3DOrientedSeam('braStrapFront_R', cupR.id, 'cupApex', strapR.id, 'strapFront', false)
        push3DOrientedSeam('braStrapBack_R', bandR.id, 'bandStrap', strapR.id, 'strapBack', true)
        push3DOrientedSeam('braStrapFront_L', cupL.id, 'cupApex', strapL.id, 'strapFront', false)
        push3DOrientedSeam('braStrapBack_L', bandL.id, 'bandStrap', strapL.id, 'strapBack', true)
      }
    }
  }

  // WP-6 seamId-tagged edges (princess seams, wrap coats, jackets, and any declared-edge role)
  let seamIdCounter = 0
  const emitFoldPairSeams = (seamId, a, aEdgeName, b, bEdgeName, tagSuffix = '') => {
    const aPiece = rawPieces.find((p) => p.id === a.pieceId)
    const bPiece = rawPieces.find((p) => p.id === b.pieceId)
    if (!aPiece?.outline?.length || !bPiece?.outline?.length) return
    const dyAR = aPiece.outline[a.toIdx][1] - aPiece.outline[a.fromIdx][1]
    const dyBR = bPiece.outline[b.toIdx][1] - bPiece.outline[b.fromIdx][1]
    seamInstructions.push({
      id: `seamId_${seamIdCounter++}_${seamId}_R`,
      a: { piece: a.pieceId, edge: aEdgeName },
      b: { piece: b.pieceId, edge: bEdgeName },
      reverse: dyAR * dyBR < 0,
    })
    const na = aPiece.outline.length, nb = bPiece.outline.length
    const aMirFrom = (na - a.toIdx + na) % na, aMirTo = (na - a.fromIdx + na) % na
    const bMirFrom = (nb - b.toIdx + nb) % nb, bMirTo = (nb - b.fromIdx + nb) % nb
    if (hasInteriorOverlap(a.pieceId, na, aMirFrom, aMirTo) || hasInteriorOverlap(b.pieceId, nb, bMirFrom, bMirTo)) return
    const mirAName = `seamId_${seamId}_mirrorA${tagSuffix}`
    const mirBName = `seamId_${seamId}_mirrorB${tagSuffix}`
    pushClaimedEdge(a.pieceId, mirAName, aMirFrom, aMirTo, na)
    pushClaimedEdge(b.pieceId, mirBName, bMirFrom, bMirTo, nb)
    const dyAL = aPiece.outline[aMirTo][1] - aPiece.outline[aMirFrom][1]
    const dyBL = bPiece.outline[bMirTo][1] - bPiece.outline[bMirFrom][1]
    seamInstructions.push({
      id: `seamId_${seamIdCounter++}_${seamId}_L`,
      a: { piece: a.pieceId, edge: mirAName },
      b: { piece: b.pieceId, edge: mirBName },
      reverse: dyAL * dyBL < 0,
    })
  }

  for (const [seamId, contributors] of Object.entries(seamIdEdges)) {
    if (seamId === 'leotardYokeSide' && hasSleeves && leoColorBlockYokes.front && leoColorBlockYokes.back) continue
    if (/^jacket(?:Front|Back)Neck(?:_[RL])?$/.test(seamId)) {
      if (contributors.every((c) => roles[c.pieceId] === 'frontPanel') || contributors.every((c) => roles[c.pieceId] === 'backPanel')) continue
    }
    if (contributors.length === 2) {
      const [a, b] = contributors
      const aEdgeName = edgeInstructions.find((e) => e.pieceId === a.pieceId && e.fromIdx === a.fromIdx && e.toIdx === a.toIdx)?.edgeName
      const bEdgeName = edgeInstructions.find((e) => e.pieceId === b.pieceId && e.fromIdx === b.fromIdx && e.toIdx === b.toIdx)?.edgeName
      if (!aEdgeName || !bEdgeName) continue
      const aReverse = typeof a.reverse === 'boolean' ? a.reverse : undefined
      const bReverse = typeof b.reverse === 'boolean' ? b.reverse : undefined
      if (aReverse !== undefined && bReverse !== undefined && aReverse !== bReverse) continue

      if (a.cutOnFold && b.cutOnFold && a.pieceId !== b.pieceId && !/_[RL]$/.test(seamId) && aReverse === undefined && bReverse === undefined) {
        emitFoldPairSeams(seamId, a, aEdgeName, b, bEdgeName)
        continue
      }

      let resolvedReverse = aReverse ?? bReverse
      if (resolvedReverse === undefined && UNTWISTABLE_ROLES.has(roles[a.pieceId]) && UNTWISTABLE_ROLES.has(roles[b.pieceId])) {
        const p3A = getPlaced3D(a.pieceId), p3B = getPlaced3D(b.pieceId)
        if (p3A?.[a.fromIdx] && p3A?.[a.toIdx] && p3B?.[b.fromIdx] && p3B?.[b.toIdx]) {
          const dSame = dist3(p3A[a.fromIdx], p3B[b.fromIdx]) + dist3(p3A[a.toIdx], p3B[b.toIdx])
          const dRev = dist3(p3A[a.fromIdx], p3B[b.toIdx]) + dist3(p3A[a.toIdx], p3B[b.fromIdx])
          resolvedReverse = !(dSame + 0.02 < dRev)
        }
      }
      seamInstructions.push({ id: `seamId_${seamIdCounter++}_${seamId}`, a: { piece: a.pieceId, edge: aEdgeName }, b: { piece: b.pieceId, edge: bEdgeName }, reverse: resolvedReverse ?? true })
    } else if (contributors.length >= 3) {
      // Multi-contributor symmetric wrap / jacket sets (single triple OR 2-layer Jacket+Vest)
      const foldCs = contributors.filter((c) => c.cutOnFold)
      const sideCs = contributors.filter((c) => !c.cutOnFold)
      if (!foldCs.length) continue
      const enrichedSide = []
      for (const sc of sideCs) {
        const scPiece = rawPieces.find((p) => p.id === sc.pieceId)
        const scEdgeName = edgeInstructions.find((e) => e.pieceId === sc.pieceId && e.fromIdx === sc.fromIdx && e.toIdx === sc.toIdx)?.edgeName
        if (!scPiece?.outline?.length || !scEdgeName) continue
        const { minX, maxX } = bbox(scPiece.outline)
        const cx = 0.5 * (minX + maxX)
        const dxStart = scPiece.outline[sc.fromIdx][0] - cx
        const len = edgeArcLen(scPiece.outline, sc.fromIdx, sc.toIdx)
        enrichedSide.push({ ...sc, outline: scPiece.outline, edgeName: scEdgeName, isPos: dxStart >= 0, len, used: false })
      }
      const enrichedFold = []
      for (const fc of foldCs) {
        const foldPiece = rawPieces.find((p) => p.id === fc.pieceId)
        const foldEdgeName = edgeInstructions.find((e) => e.pieceId === fc.pieceId && e.fromIdx === fc.fromIdx && e.toIdx === fc.toIdx)?.edgeName
        if (!foldPiece?.outline?.length || !foldEdgeName) continue
        const len = edgeArcLen(foldPiece.outline, fc.fromIdx, fc.toIdx)
        enrichedFold.push({ ...fc, outline: foldPiece.outline, edgeName: foldEdgeName, len, used: false })
      }
      for (let fi = 0; fi < enrichedFold.length; fi++) {
        const fc = enrichedFold[fi]
        const tol = Math.max(1.5, 0.04 * fc.len)
        const findBest = (wantPos) => {
          let best = null, bestDiff = Infinity
          for (const sc of enrichedSide) {
            if (sc.used || sc.isPos !== wantPos || sc.pieceId === fc.pieceId) continue
            const diff = Math.abs(sc.len - fc.len)
            if (diff <= tol && diff < bestDiff) { best = sc; bestDiff = diff }
          }
          return best
        }
        const posC = findBest(true), negC = findBest(false)
        if (!posC || !negC) continue
        const N = fc.outline.length
        const mirFrom = (N - fc.toIdx + N) % N, mirTo = (N - fc.fromIdx + N) % N
        if (hasInteriorOverlap(fc.pieceId, N, mirFrom, mirTo)) continue
        fc.used = true; posC.used = true; negC.used = true
        const mirEdgeName = enrichedFold.length > 1 ? `seamId_${seamId}_mirror_${fi}` : `seamId_${seamId}_mirror`
        pushClaimedEdge(fc.pieceId, mirEdgeName, mirFrom, mirTo, N)
        for (const [sc, fFrom, fTo, fEdgeName, tag] of [
          [posC, fc.fromIdx, fc.toIdx, fc.edgeName, 'R'],
          [negC, mirFrom, mirTo, mirEdgeName, 'L'],
        ]) {
          const dySide = sc.outline[sc.toIdx][1] - sc.outline[sc.fromIdx][1]
          const dyFold = fc.outline[fTo][1] - fc.outline[fFrom][1]
          seamInstructions.push({
            id: `seamId_${seamIdCounter++}_${seamId}_${tag}`,
            a: { piece: sc.pieceId, edge: sc.edgeName },
            b: { piece: fc.pieceId, edge: fEdgeName },
            reverse: dySide * dyFold < 0,
          })
        }
      }
      // Pair any remaining unused fold pieces (e.g. bf13 thobe front+back) with each other
      const unusedFold = enrichedFold.filter((fc) => !fc.used)
      for (let i = 0; i < unusedFold.length; i++) {
        const fa = unusedFold[i]
        if (fa.used) continue
        const tol = Math.max(1.5, 0.04 * fa.len)
        let fb = null, bestDiff = Infinity
        for (let j = i + 1; j < unusedFold.length; j++) {
          const cand = unusedFold[j]
          if (cand.used || cand.pieceId === fa.pieceId) continue
          const diff = Math.abs(cand.len - fa.len)
          if (diff <= tol && diff < bestDiff) { fb = cand; bestDiff = diff }
        }
        if (!fb || /_[RL]$/.test(seamId)) continue
        fa.used = true; fb.used = true
        emitFoldPairSeams(seamId, fa, fa.edgeName, fb, fb.edgeName, `_${i}`)
      }
    }
  }

  const fabricId = FABRIC_NAME_TO_ID.has(payload.fabricId) ? payload.fabricId : null

  // Enrich per-piece physics metadata (schemaRole, elastic trims, second-skin
  // stretch/intimates, fitted knit/contoured silhouettes, structured outerwear
  // trims, and loose flowing silhouettes) for Cloth Lab's multi-zone GPU solver.
  const designText = `${payload.designId || payload.patternId || ''} ${payload.designName || ''}`
  const visiblePieceTexts = []
  let hasLegOpenBinding = false
  let hasCrotchGussetPiece = false
  for (const p of allInputPieces) {
    if (p.visible === false) continue
    const txt = `${p.id || ''} ${(p.label && p.label.en) || ''} ${(p.label && p.label.ar) || ''}`
    visiblePieceTexts.push(txt)
    if (/leg\s*opening|تحبيك\s*فتحة\s*الساق/i.test(txt)) hasLegOpenBinding = true
    if (/crotch\s*gusset|قطعة\s*الحجر/i.test(txt)) hasCrotchGussetPiece = true
  }
  const hasLeotardPieces = hasLegOpenBinding || (hasCrotchGussetPiece && bySlot.frontPanel.length > 0 && bySlot.backPanel.length > 0)
  const garmentText = `${designText} ${visiblePieceTexts.join(' ')}`
  const isLooseDesign = /abaya|thobe|kaftan|robe|kimono|cape|poncho|palazzo|flared|tiered|circle|bisht|tunic|batwing|hoodie|relaxed|\bwide[-\s]?(?:leg|sleeve|cut|fit|abaya|robe|dress|pant|trouser)s?\b|oversized|عباية|ثوب|قفطان|روب|كيمونو|كيب|كلوش|بشت|فضفاض|تونيك|هودي/i.test(garmentText)
  const isOuterDesign = /\b(?:coat|overcoat|trench|jacket|blazer|parka|cape|anorak)\b|معطف|بالطو|جاكيت|بليزر|ترنش/i.test(designText)
  const isSecondSkinDesign = hasLeotardPieces || /leotard|swimsuit|bikini|bodysuit|unitard|catsuit|bodycon|legging|leggings|tights|shapewear|compression|brief|trunk|boxer|\bbra\b|bralette|bandeau|مايوه|بكيني|ليوتارد|بودي\s*كون|ليجنز|كيلوت|بوكسر|حمالة/i.test(garmentText)
  const isLeotardGarment = hasLeotardPieces || /leotard|swimsuit|bodysuit|unitard|ليوتارد|مايوه/i.test(garmentText)
  const isStretchFittedDesign = !isSecondSkinDesign && !isLooseDesign && /corset|bustier|mermaid|pencil|fitted|slim|skinny|jogger|tank\s*top|vest\s*top|cropped?\s*top|polo|crew-neck\s*tee|ribbed|sheath|كورسيه|بنسل|ضيق|سليم/i.test(garmentText)
  const isCorsetOrMermaidGown = /corset|mermaid|peplum|كورسيه/i.test(garmentText)
  const isJoggerDesign = /jogger/i.test(garmentText)
  const hasPrincessBodice = hasPrincessFrontSide || hasPrincessBackSide
  const hasSkirtPanels = bySlot.hipPanelFront.length > 0 || allGorePieces.length > 0 || activePieces.some((ap) => ['tier', 'peplum-front'].includes(resolveSchemaRole(ap.role)?.role))
  const isTailoredBodiceDesign = !isSecondSkinDesign && !isLooseDesign && (
    hasPrincessBodice ||
    hasSkirtPanels ||
    /princess|ball\s*gown|evening\s*gown|fit\s*(?:&|and)\s*flare|sheath|tailored|bustier|corset|waistcoat|\bvest\b|أميرات|أميرة|سهرة|متسع\s*الخصر/i.test(garmentText)
  )
  let maxLowerDropCm = 0
  let maxUpperDropCm = 0
  for (const ap of activePieces) {
    if (!ap?.outline?.length) continue
    const sr = resolveSchemaRole(ap.role)?.role
    const b = bbox(ap.outline)
    const dropCm = Math.max(0, b.maxY - b.minY)
    if (sr && (sr.startsWith('skirt-') || sr.startsWith('hip-panel-') || sr === 'tier')) {
      if (dropCm > maxLowerDropCm) maxLowerDropCm = dropCm
    } else if (sr && (sr === 'front-panel' || sr === 'back-panel' || sr.startsWith('bodice-'))) {
      if (dropCm > maxUpperDropCm) maxUpperDropCm = dropCm
    }
  }
  const bodyDimsForHem = payload.measurements ? computeBodyDims(payload.measurements, payload.category || 'women') : null
  const waistWorldYEst = bodyDimsForHem ? (bodyDimsForHem.hipY + bodyDimsForHem.span * 0.44) : 0.96
  const waistCircCm = payload.measurements?.waist || 72
  const shoulderWorldYEst = bodyDimsForHem ? (bodyDimsForHem.shoulderY + bodyDimsForHem.span * 0.024) : 1.38
  const targetHemWorldY = maxLowerDropCm > 20
    ? Math.max(0.045, waistWorldYEst - maxLowerDropCm * 0.01)
    : (maxUpperDropCm > 35 ? Math.max(0.06, shoulderWorldYEst - maxUpperDropCm * 0.01) : null)

  for (const p of allInputPieces) {
    if (p.visible === false) continue
    const schemaRole = resolveSchemaRole(p.role)?.role || null
    const nameText = `${p.id || ''} ${(p.label && p.label.en) || ''} ${(p.label && p.label.ar) || ''}`
    const isFlowingSubPiece =
      schemaRole === 'tier' ||
      schemaRole === 'godet' ||
      schemaRole === 'peplum-front' ||
      schemaRole === 'peplum-back' ||
      schemaRole === 'puff-sleeve' ||
      schemaRole === 'butterfly-sleeve' ||
      schemaRole === 'cape' ||
      schemaRole === 'cape-overlay' ||
      /ballet\s*skirt|tutu|flounce|ruffle|train|trumpet|godet|peplum|تنورة\s*باليه/i.test(nameText)
    const isPencilPiece = /pencil|بنسل/i.test(nameText)
    const isElasticTrim = schemaRole === 'elastic-band' || schemaRole === 'rib-cuff' || schemaRole === 'hem-band' || schemaRole === 'strap' || (schemaRole === 'band' && !(p.cutOnFold ?? false)) || (schemaRole === 'waistband' && (isSecondSkinDesign || isJoggerDesign))
    const isBeltTrim = !isElasticTrim && schemaRole !== 'waistband' && schemaRole !== 'elastic-band' && (
      schemaRole === 'belt' ||
      schemaRole === 'sash' ||
      (/\bbelt\b|\bsash\b|tie[-\s]?belt/i.test(nameText) && !/waistband|elastic|مطاط|أستك/i.test(nameText))
    )
    const isStructuredOuter = /collar|lapel|facing|yoke|blazer|jacket|waistcoat|trench|epaulette|ياقة|طية|جاكيت|بليزر|صديري/i.test(nameText)
    const isInSeamPocket = schemaRole === 'pocket' && /in-seam|pocket\s*bag|مخفي|كيس\s*الجيب/i.test(nameText)
    const isHemFacingBand = schemaRole === 'hem-band'
    if (roles[p.id] === 'attachWaist' && isBeltTrim && !p.edges?.length && !edgeInstructions.some((e) => e.pieceId === p.id)) {
      const rp = rawPieces.find((r) => r.id === p.id)
      if (rp?.outline?.length >= 4) {
        const { minX: bMinX, maxX: bMaxX } = bbox(rp.outline)
        if ((bMaxX - bMinX) >= waistCircCm * 0.72) {
          const ends = findShortVerticalBeltEnds(rp.outline)
          if (ends && !hasInteriorOverlap(p.id, rp.outline.length, ends.rEdge.fromIdx, ends.rEdge.toIdx) &&
              !hasInteriorOverlap(p.id, rp.outline.length, ends.lEdge.fromIdx, ends.lEdge.toIdx)) {
            pushClaimedEdge(p.id, 'beltEndR', ends.rEdge.fromIdx, ends.rEdge.toIdx, rp.outline.length)
            pushClaimedEdge(p.id, 'beltEndL', ends.lEdge.fromIdx, ends.lEdge.toIdx, rp.outline.length)
            addOrientedSeam(`${p.id}_beltClose`, p.id, 'beltEndR', p.id, 'beltEndL', null, false)
            placementHints[p.id] = { ...(placementHints[p.id] || {}), sewnBeltClose: true }
          }
        }
      }
    }
    for (const pid of [p.id, p.id + '_r', p.id + '_l']) {
      if (!roles[pid]) continue
      const existing = placementHints[pid]
      const needSchema = Boolean(schemaRole && (!existing || !existing.schemaRole))
      const isSport = pid === sportBraFrontId || pid === sportBraBackId
      const pieceRole = roles[pid]
      const isNonFittedSkirtInGown = isCorsetOrMermaidGown && !isPencilPiece && (
        pieceRole === 'goreFront' || pieceRole === 'goreBack' ||
        pieceRole === 'goreSideLeft' || pieceRole === 'goreSideRight' ||
        pieceRole === 'hipPanelFront' || pieceRole === 'hipPanelBack'
      )
      const secondSkinPiece = isSecondSkinDesign && !isFlowingSubPiece
      const isLeotardBody = isLeotardGarment && (pieceRole === 'frontPanel' || pieceRole === 'backPanel')
      const stretchFittedPiece = isStretchFittedDesign && !isFlowingSubPiece && !isNonFittedSkirtInGown
      const tailoredBodicePiece = isTailoredBodiceDesign && (pieceRole === 'frontPanel' || pieceRole === 'backPanel')
      const loosePiece = isLooseDesign || (isSecondSkinDesign && isFlowingSubPiece)
      const outerGarmentPiece = isOuterDesign && pieceRole !== 'attachNeck' && !isBeltTrim
      const isCollarOrStandPiece = schemaRole === 'collar' || schemaRole === 'undercollar' || schemaRole === 'collar-stand' || schemaRole === 'collar-band'
      // Garment-level collar & sleeve context so torso necklines can rise to meet the collar
      // stand and wrist cuffs of short-sleeve designs sit at the sleeve hem instead of the wrist.
      const garmentCollarPieces = activePieces.filter((ap) => ['collar', 'undercollar', 'collar-stand', 'collar-band'].includes(resolveSchemaRole(ap.role)?.role))
      if (garmentCollarPieces.length && (pieceRole === 'frontPanel' || pieceRole === 'backPanel')) {
        const gcTxt = `${payload.designName || ''} ${garmentCollarPieces.map((ap) => `${ap.id || ''} ${(ap.label && ap.label.en) || ''}`).join(' ')}`
        const gcStyle = /peter[-\s]?pan|round[-\s]?collar|بيتر\s*بان/i.test(gcTxt) ? 'peter-pan'
          : (/camp|cuban|resort|كامب/i.test(gcTxt) ? 'camp' : (/sailor|بحار/i.test(gcTxt) ? 'sailor' : 'pointed'))
        const gh = (placementHints[pid] ||= {})
        gh.hasCollarInGarment = true
        gh.garmentCollarStyle = gcStyle
      }
      if (pieceRole === 'attachWrist') {
        const sleeveH = (o) => (Array.isArray(o) && o.length ? Math.max(...o.map((q) => q[1])) - Math.min(...o.map((q) => q[1])) : 0)
        const sl = sleeves[0] ? sleeveH(sleeves[0].outline) : (twoPieceSleeves.upper[0]?.heightCm || 0)
        if (sl > 5) (placementHints[pid] ||= {}).sleeveLengthCm = sl
      }
      if (!needSchema && !isBeltTrim && !isElasticTrim && !isSport && !secondSkinPiece && !isLeotardBody && !stretchFittedPiece && !tailoredBodicePiece && !isStructuredOuter && !loosePiece && !outerGarmentPiece && !isInSeamPocket && !isHemFacingBand && !isCollarOrStandPiece) {
        continue
      }
      const h = (placementHints[pid] ||= {})
      if (needSchema) h.schemaRole = schemaRole
      if (isBeltTrim) h.isBeltTrim = true
      if (isElasticTrim) h.isElasticTrim = true
      if (isSport) h.isSportBra = true
      if (secondSkinPiece) h.isFittedIntimate = true
      if (isLeotardBody) h.isLeotardBody = true
      if (stretchFittedPiece) h.isStretchFitted = true
      if (tailoredBodicePiece) h.isTailoredBodice = true
      if (isStructuredOuter) h.isStructuredOuter = true
      if (loosePiece) h.isLooseGarment = true
      if (outerGarmentPiece) h.isOuterGarment = true
      if (isInSeamPocket) h.isInSeamPocket = true
      if (isCollarOrStandPiece && pieceRole === 'attachNeck') {
        const hasNeckSeams = Boolean(p.edges?.some((e) => e?.seamId))
        if (hasNeckSeams) h.hasNeckSeams = true
        if (schemaRole === 'collar' || schemaRole === 'undercollar') {
          if (patternHasCollarStand) h.hasCollarStand = true
          if (schemaRole === 'undercollar') h.isUnfoldedShawlCollar = true
          const colTxt = `${nameText} ${payload.designName || ''}`
          h.collarStyleHint = /peter[-\s]?pan|round[-\s]?collar|ياقة\s*دائرية|بيتر\s*بان/i.test(colTxt)
            ? 'peter-pan'
            : (/camp|cuban|open[-\s]?collar|resort|كامب/i.test(colTxt)
              ? 'camp'
              : (/sailor|بحار/i.test(colTxt) ? 'sailor' : 'pointed'))
        } else if ((schemaRole === 'collar-stand' || schemaRole === 'collar-band') && hasNeckSeams && Array.isArray(p.outline) && p.outline.length >= 3) {
          const { minY: oMinY, maxY: oMaxY } = bbox(p.outline)
          const midY = 0.5 * (oMinY + oMaxY)
          const neckEdge = p.edges.find((e) => e?.seamId && /Neck/i.test(e.seamId) && p.outline[e.fromIdx] && p.outline[e.toIdx])
          if (neckEdge) {
            const avgY = 0.5 * (p.outline[neckEdge.fromIdx][1] + p.outline[neckEdge.toIdx][1])
            if (avgY <= midY) h.neckAtMinY = true
          }
        }
      }
      if (isHemFacingBand) {
        if (targetHemWorldY != null) h.targetHemWorldY = targetHemWorldY
        if (/facing|horsehair|تقوية|شعر\s*الخيل/i.test(nameText)) h.isHorsehairFacing = true
        if (allGorePieces.length > 0 || isLooseDesign) h.isFlaredSkirtHem = true
      }
    }
  }

  // Emit exact 2D shoulder seam inner/outer X bounds & open-lapel gorge flags onto torso panels
  // so placeTorsoPanel aligns sewn front/back shoulder endpoints cleanly outside the anatomical neck.
  const hasLapelOrShawlCollar = activePieces.some((ap) => ['lapel-facing', 'undercollar'].includes(resolveSchemaRole(ap.role)?.role)) ||
    Object.values(placementHints).some((h) => h?.isUnfoldedShawlCollar)
  for (const rp of rawPieces) {
    const role = roles[rp.id]
    if (role !== 'frontPanel' && role !== 'backPanel') continue
    const existingHint = placementHints[rp.id]
    const splitS = existingHint?.splitSide || 0
    if (splitS !== 0 && hasLapelOrShawlCollar) {
      (placementHints[rp.id] ||= {}).hasOpenLapelGorge = true
    }
    const wantOrder = splitS > 0 ? ['rightTop', 'shoulder', 'leftTop'] : (splitS < 0 ? ['leftTop', 'shoulder', 'rightTop'] : ['rightTop', 'leftTop', 'shoulder'])
    const sewnSet = new Set(
      seamInstructions.flatMap((s) => [
        s.a.piece === rp.id ? s.a.edge : null,
        s.b.piece === rp.id ? s.b.edge : null,
      ]).filter(Boolean),
    )
    let shEdge = null
    for (const en of wantOrder) {
      shEdge = edgeInstructions.find((e) => e.pieceId === rp.id && e.edgeName === en && sewnSet.has(en))
      if (shEdge) break
    }
    if (shEdge && rp.outline?.[shEdge.fromIdx] && rp.outline?.[shEdge.toIdx]) {
      const { minX, maxX } = bbox(rp.outline)
      const cxP = splitS > 0
        ? minX
        : (splitS < 0 ? maxX : (minX < -1e-2 && maxX > 1e-2 && Math.abs(minX + maxX) < (maxX - minX) * 0.25 ? 0 : 0.5 * (minX + maxX)))
      const dA = Math.abs(rp.outline[shEdge.fromIdx][0] - cxP)
      const dB = Math.abs(rp.outline[shEdge.toIdx][0] - cxP)
      const innerX = Math.min(dA, dB)
      const outerX = Math.max(dA, dB)
      if (innerX > 0.25 && outerX > innerX + 0.4) {
        const h = (placementHints[rp.id] ||= {})
        h.shoulderInnerXCm = innerX
        h.shoulderOuterXCm = outerX
      }
    }
  }

  return { rawPieces, roles, edgeInstructions, seamInstructions, recognized, skipped, fabricId, placementHints }
}
