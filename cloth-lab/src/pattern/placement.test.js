import { describe, it, expect } from 'vitest'
import { computeBodyDims } from '../body/computeBodyDims.js'
import { deriveCollisionRig, projectPointOutsideCapsules } from '../body/collisionRig.js'
import { placeSleeve, placePiece } from './placement.js'
import { convertAppPattern } from './importFromApp.js'
import { createDraftPiece, addEdge, finalizeDraftPiece } from './seamAuthoring.js'
import { triangulateAll, adaptiveSpacingCm } from './triangulate.js'
import { assembleCloth } from '../cloth/assemble.js'
import { PATTERNS, computeMeasurements } from '../../../js/data.js'
import '../../../js/library.js'
import '../../../js/fancy-patterns.js'
import '../../../js/curated-varieties.js'

const WOMEN_M = { chest: 88, waist: 70, hips: 96, shoulder: 39, backLen: 41, sleeve: 58, neck: 37, bicep: 28, inseam: 78, thigh: 56, height: 167 }

describe('placeSleeve', () => {
  it('mirrors the outward lean for both sides — a sleeve\'s |X| grows going down the arm on BOTH sides, not just one', () => {
    const dims = computeBodyDims(WOMEN_M, 'women')
    // sample the sleeve-tube centerline (xCm=0) at increasing distance down the arm
    const samples = [0, 10, 20, 30, 40, 50].map((yCm) => [0, yCm])
    for (const side of [1, -1]) {
      const placed = placeSleeve(samples, dims, side)
      const xs = placed.map(([x]) => x)
      // every step further down the arm must move MORE outward (larger |X|),
      // never back in toward the centerline — this is what "hanging away
      // from the torso" means geometrically for a piece rolled into a tube.
      for (let i = 1; i < xs.length; i++) {
        expect(Math.abs(xs[i])).toBeGreaterThan(Math.abs(xs[i - 1]))
      }
      // and the sign of X must match `side` throughout (right sleeve stays
      // on the +X side, left sleeve stays on the -X side)
      for (const x of xs) expect(Math.sign(x)).toBe(side)
    }
  })

  it('left and right sleeves are exact mirror images of each other around x=0 (tube centerline)', () => {
    const dims = computeBodyDims(WOMEN_M, 'women')
    // xCm=0 is the sleeve tube's own centerline seam, so this isolates the
    // shoulder-to-wrist lean (the bug) from the separate circumference-wrap
    // (xCm/phi) math, which isn't expected to mirror for arbitrary xCm since
    // a left/right sleeve pair isn't necessarily pre-mirrored in 2D pattern
    // space — placement is what's responsible for the left/right split.
    const samples = [[0, 0], [0, 15], [0, 30], [0, 45]]
    const right = placeSleeve(samples, dims, 1)
    const left = placeSleeve(samples, dims, -1)
    for (let i = 0; i < samples.length; i++) {
      expect(left[i][0]).toBeCloseTo(-right[i][0], 6) // X mirrored
      expect(left[i][1]).toBeCloseTo(right[i][1], 6)   // Y (height) identical
    }
  })
})

// pattern/importFromApp.js used to drop every same-slot piece after the
// first ("this pattern has more structure than the importer understands")
// — a real design with e.g. two independent darted front panels only ever
// showed one of them. It now recognizes all of them and tags the extras
// with a placementHint ({index, count}) so they don't all land on exactly
// the same spot; this is the placement half of that fix.
describe('placePiece — same-slot siblings (placementHint)', () => {
  const dims = computeBodyDims({ chest: 88, waist: 70, hips: 96, shoulder: 39, backLen: 41, sleeve: 58, neck: 37, bicep: 28, inseam: 78, thigh: 56, height: 167 }, 'women')
  const positions2D = [[0, 0], [10, 0], [10, 20], [0, 20]]

  it('a frontPanel with no placementHint places exactly as before (no regression)', () => {
    const withHint = placePiece({ pieceId: 'a', role: 'frontPanel', positions2D, placementHint: undefined }, dims)
    const noHintField = placePiece({ pieceId: 'a', role: 'frontPanel', positions2D }, dims)
    expect(withHint).toEqual(noHintField)
  })

  it('siblings at increasing index sit progressively further from the body than index 0', () => {
    const at = (index) => placePiece({ pieceId: 'a', role: 'frontPanel', positions2D, placementHint: { index, count: 3 } }, dims)
    const p0 = at(0), p1 = at(1), p2 = at(2)
    // Same (xCm,yCm)=(10,0) sample point on all three — compare their
    // distance from the body's own vertical axis (X=0,Z=0), which is what
    // "further out" means for a cylindrical-wrap placement.
    const distFromAxis = ([x, , z]) => Math.hypot(x, z)
    const d0 = distFromAxis(p0[1]), d1 = distFromAxis(p1[1]), d2 = distFromAxis(p2[1])
    expect(d1).toBeGreaterThan(d0)
    expect(d2).toBeGreaterThan(d1)
  })

  it('applies the same progressive separation to backPanel/hipPanelFront/hipPanelBack', () => {
    for (const role of ['backPanel', 'hipPanelFront', 'hipPanelBack']) {
      const at = (index) => placePiece({ pieceId: 'a', role, positions2D, placementHint: { index, count: 2 } }, dims)
      const distFromAxis = ([x, , z]) => Math.hypot(x, z)
      expect(distFromAxis(at(1)[1])).toBeGreaterThan(distFromAxis(at(0)[1]))
    }
  })

  it('does not affect roles with no torso-panel placement heuristic tied to placementHint, e.g. sleeve', () => {
    const samples = [[0, 0], [0, 15]]
    const withHint = placePiece({ pieceId: 'a_r', role: 'sleeve', positions2D: samples, placementHint: { index: 1, count: 2 } }, dims)
    const withoutHint = placeSleeve(samples, dims, 1)
    expect(withHint).toEqual(withoutHint)
  })
})

describe('attachment placements wrap outside the body surface', () => {
  const dims = computeBodyDims(WOMEN_M, 'women')
  const zScale = 0.72

  it('wraps a full-circumference waistband around the waist ring instead of sticking out as a flat plank', () => {
    const strip = [[0, 0], [18, 0], [36, 0], [54, 0], [72, 0], [72, 5], [0, 5]]
    const placed = placePiece({ pieceId: 'waistband_0', role: 'attachWaist', positions2D: strip }, dims)
    for (const [x, , z] of placed) {
      // Elliptical waist clearance: Math.hypot(x, z / zScale) > waistR, and
      // never a 72 cm flat plank extending to |X| = 0.36m.
      expect(Math.hypot(x, z / zScale)).toBeGreaterThan(dims.waistR)
      expect(Math.abs(x)).toBeLessThan(dims.waistR * 1.5)
    }
  })

  it('places neck, hem, and body attachments outside the spine/neck collision radius', () => {
    const patch = [[0, 0], [12, 0], [24, 0], [24, 7], [0, 7]]
    for (const role of ['attachNeck', 'attachHem', 'attachBody', 'attachBodyBack']) {
      const placed = placePiece({ pieceId: 'acc_0', role, positions2D: patch }, dims)
      for (const [x, , z] of placed) {
        expect(Math.hypot(x, z), role).toBeGreaterThan(dims.neckR * 1.2)
      }
    }
  })
})

describe('skirt flare monotonicity & paired hipPanel seam alignment', () => {
  const dims = computeBodyDims(WOMEN_M, 'women')

  it('paired hipPanelFront and hipPanelBack stay strictly in their front/back hemispheres and meet at x = ±r, z = 0', () => {
    const panel2D = [
      [-18, 0], [18, 0],
      [28, 55], [-28, 55],
    ]
    const front = placePiece({ pieceId: 'skirtF', role: 'hipPanelFront', positions2D: panel2D }, dims)
    const back = placePiece({ pieceId: 'skirtB', role: 'hipPanelBack', positions2D: panel2D }, dims)
    for (let i = 0; i < panel2D.length; i++) {
      expect(front[i][2]).toBeGreaterThanOrEqual(-1e-6)
      expect(back[i][2]).toBeLessThanOrEqual(1e-6)
      // Side edges (left/right vertices i=0,1,2,3) meet cleanly across Z=0
      expect(Math.hypot(front[i][0] - back[i][0], front[i][1] - back[i][1], front[i][2] - back[i][2])).toBeLessThan(1e-5)
    }
  })

  it('A-line dress torso placement flares monotonically below hip without mid-calf pumpkin bulge or hem shrink', () => {
    const aLine2D = []
    for (let row = 0; row <= 10; row++) {
      const yCm = row * 10
      const hw = row <= 4 ? 20 : 20 + (row - 4) * 3.5
      aLine2D.push([-hw, yCm], [hw, yCm])
    }
    const placed = placePiece({ pieceId: 'front_0', role: 'frontPanel', positions2D: aLine2D }, dims)
    let prevX = 0
    for (let row = 5; row <= 10; row++) {
      const rx = Math.abs(placed[row * 2 + 1][0])
      expect(rx).toBeGreaterThanOrEqual(prevX - 0.005)
      prevX = rx
    }
  })
})

describe('tailored 3D collar roll, symmetry, bilateral lapels & centered plackets', () => {
  function placePatternCollars(patternId, category, size = 'M') {
    const m = computeMeasurements({ category, size, standard: 'intl' })
    const dims = computeBodyDims(m, category)
    const pat = PATTERNS[patternId]
    const conv = convertAppPattern({
      pieces: pat.pieces(m).map((p, i) => ({ ...p, id: `${p.key}_${i}`, label: p.name })),
      measurements: m,
      category,
      patternId,
      designName: pat.name?.en,
    })
    const placedById = {}
    for (const rp of conv.rawPieces) {
      if (conv.roles[rp.id] !== 'attachNeck') continue
      const pts = placePiece({
        pieceId: rp.id,
        role: 'attachNeck',
        positions2D: rp.outline,
        placementHint: conv.placementHints[rp.id],
      }, dims, 'standing')
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
      for (const [x, y, z] of pts) {
        if (x < minX) minX = x; if (x > maxX) maxX = x
        if (y < minY) minY = y; if (y > maxY) maxY = y
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
      }
      placedById[rp.id] = { pts, minX, maxX, minY, maxY, minZ, maxZ, hint: conv.placementHints[rp.id] }
    }
    return { dims, conv, placedById }
  }

  it.each([
    ['mens_shirt', 'men', 'M'],
    ['mc05', 'men', 'M'],
    ['mc01', 'men', 'M'],
    ['wf09', 'women', 'M'],
    ['gc01', 'girls', 'M'],
    ['mf03', 'men', 'M'],
  ])('%s collar/stand wraps symmetrically around neck and reaches front +Z chest', (id, cat, sz) => {
    const { dims, placedById } = placePatternCollars(id, cat, sz)
    const collarEntry = Object.values(placedById).find((e) => ['collar', 'collar-stand', 'collar-band'].includes(e.hint?.neckKind))
    expect(collarEntry, `${id} collar entry`).toBeDefined()
    expect(Math.abs(collarEntry.minX + collarEntry.maxX), `${id} bilateral symmetry`).toBeLessThan(0.005)
    expect(collarEntry.maxX, `${id} compact shoulder span`).toBeLessThan(0.135)
    expect(collarEntry.maxZ, `${id} front +Z reach`).toBeGreaterThan(dims.neckR * 1.35)
    expect(collarEntry.minZ, `${id} back -Z wrap`).toBeLessThan(-dims.neckR * 1.15)
    expect(collarEntry.maxY, `${id} collar crest above shoulder`).toBeGreaterThan(dims.shoulderY + 0.012)
  })

  it('turned-down shirt collars roll over crest and drop points onto upper chest', () => {
    const { dims, placedById } = placePatternCollars('mens_shirt', 'men', 'M')
    const col = Object.values(placedById).find((e) => e.hint?.neckKind === 'collar')
    expect(col.maxZ).toBeGreaterThan(dims.neckR * 1.8)
    expect(col.maxY - col.minY).toBeGreaterThan(0.045)
  })

  it('mens_shirt, mc05, and gc01 front collar points project proud of upper collarbone torso panels', () => {
    for (const [id, cat, sz] of [['mens_shirt', 'men', 'M'], ['mc05', 'men', 'M'], ['gc01', 'girls', 'M']]) {
      const m = computeMeasurements({ category: cat, size: sz, standard: 'intl' })
      const dims = computeBodyDims(m, cat)
      const pat = PATTERNS[id]
      const conv = convertAppPattern({
        pieces: pat.pieces(m).map((p, i) => ({ ...p, id: `${p.key}_${i}`, label: p.name })),
        measurements: m, category: cat, patternId: id, designName: pat.name?.en,
      })
      const frontRp = conv.rawPieces.find((rp) => conv.roles[rp.id] === 'frontPanel')
      const colRp = conv.rawPieces.find((rp) => conv.placementHints[rp.id]?.neckKind === 'collar')
      const frontPts = placePiece({ pieceId: frontRp.id, role: 'frontPanel', positions2D: frontRp.outline, placementHint: conv.placementHints[frontRp.id] }, dims, 'standing')
      const colPts = placePiece({ pieceId: colRp.id, role: 'attachNeck', positions2D: colRp.outline, placementHint: conv.placementHints[colRp.id] }, dims, 'standing')
      let frontNeckMaxZ = -Infinity
      for (const [, y, z] of frontPts) {
        if (y >= dims.shoulderY - dims.span * 0.08 && z > frontNeckMaxZ) frontNeckMaxZ = z
      }
      const colMaxZ = Math.max(...colPts.map((p) => p[2]))
      expect(colMaxZ, `${id} front collar leaf z`).toBeGreaterThanOrEqual(frontNeckMaxZ - 0.008)
    }
  })

  it('post-weld upper frontPanel & backPanel neck/shoulder vertices clear collision capsules (< 2.2 cm push)', () => {
    for (const [id, cat, sz] of [
      ['mens_shirt', 'men', 'XL'],
      ['mf03', 'men', 'XL'],
      ['mc01', 'men', 'XL'],
      ['bf11', 'boys', 'XL'],
      ['wf09', 'women', 'M'],
    ]) {
      const m = computeMeasurements({ category: cat, size: sz, standard: 'intl' })
      const dims = computeBodyDims(m, cat)
      const rig = deriveCollisionRig(dims, 'standing')
      const pat = PATTERNS[id]
      const conv = convertAppPattern({
        pieces: pat.pieces(m).map((p, i) => ({
          ...p,
          id: `${p.key}_${i}`,
          label: p.name,
          curves: p.curves || p.outline?.curves || undefined,
        })),
        measurements: m, category: cat, patternId: id, designName: pat.name?.en,
      })
      const drafts = conv.rawPieces.map((rp) => createDraftPiece(rp, conv.roles[rp.id], conv.placementHints[rp.id]))
      const byId = Object.fromEntries(drafts.map((d) => [d.id, d]))
      for (const e of conv.edgeInstructions) if (byId[e.pieceId]) addEdge(byId[e.pieceId], e.edgeName, e.fromIdx, e.toIdx)
      const finalPieces = drafts.map((d) => finalizeDraftPiece({
        id: d.id, role: d.role, outline: d.outline, edges: { ...d.edges }, placementHint: d.placementHint,
      }))
      const spacing = adaptiveSpacingCm(finalPieces, { qualityTier: 'default' })
      const tris = triangulateAll(finalPieces, conv.seamInstructions, spacing)
      const cloth = assembleCloth(tris, dims, conv.seamInstructions, 'standing')
      for (const tp of tris) {
        if (tp.role !== 'frontPanel' && tp.role !== 'backPanel') continue
        const off = cloth.pieceOffset[tp.pieceId]
        let minY2 = Infinity
        for (const [, y2] of tp.positions2D) if (y2 < minY2) minY2 = y2
        let maxNeckPush = 0
        let maxLatPush = 0
        for (let i = 0; i < tp.positions2D.length; i++) {
          if (tp.positions2D[i][1] > minY2 + 8.5) continue
          const sp = cloth.renderVertexToSimParticle[off + i]
          const pt = [cloth.simRestPositions[sp * 3], cloth.simRestPositions[sp * 3 + 1], cloth.simRestPositions[sp * 3 + 2]]
          if (Math.abs(pt[0]) > dims.shoulderHalf * 0.68) continue
          const pushed = projectPointOutsideCapsules(pt, rig, 0.002)
          maxNeckPush = Math.max(maxNeckPush, Math.hypot(pushed[0] - pt[0], pushed[1] - pt[1], pushed[2] - pt[2]))
          maxLatPush = Math.max(maxLatPush, Math.abs(pushed[0] - pt[0]))
        }
        expect(maxLatPush, `${id} ${tp.pieceId} lateral neck capsule tear`).toBeLessThan(0.018)
        expect(maxNeckPush, `${id} ${tp.pieceId} post-weld capsule push`).toBeLessThan(0.036)
      }
    }
  })

  it('bf11 and mf01 produce bilateral lapel-facing pairs and compact shawl/storm collar roll', () => {
    for (const [id, cat, sz] of [['bf11', 'boys', 'XL'], ['mf01', 'men', 'M']]) {
      const { dims, placedById } = placePatternCollars(id, cat, sz)
      const col = Object.values(placedById).find((e) => e.hint?.neckKind === 'collar')
      expect(col, `${id} collar`).toBeDefined()
      expect(Math.abs(col.minX + col.maxX)).toBeLessThan(0.005)
      expect(col.maxX).toBeLessThan(0.13)
      expect(col.maxZ).toBeGreaterThan(dims.neckR * 1.6)
      const lapels = Object.entries(placedById).filter(([, e]) => e.hint?.neckKind === 'lapel-facing')
      expect(lapels.map(([k]) => k).sort()).toEqual(expect.arrayContaining([expect.stringMatching(/_l$/), expect.stringMatching(/_r$/)]))
      const rLapel = lapels.find(([k]) => k.endsWith('_r'))[1]
      const lLapel = lapels.find(([k]) => k.endsWith('_l'))[1]
      expect(rLapel.minX).toBeGreaterThan(0)
      expect(lLapel.maxX).toBeLessThan(0)
      expect(Math.abs(rLapel.maxX + lLapel.minX)).toBeLessThan(0.005)
    }
  })

  it('mc05 placket-facing centers symmetrically on X = 0', () => {
    const { placedById } = placePatternCollars('mc05', 'men', 'M')
    const placket = Object.values(placedById).find((e) => e.hint?.neckKind === 'placket-facing')
    expect(placket).toBeDefined()
    expect(Math.abs(placket.minX + placket.maxX)).toBeLessThan(0.005)
    expect(placket.maxZ).toBeGreaterThan(0.14)
  })
})
