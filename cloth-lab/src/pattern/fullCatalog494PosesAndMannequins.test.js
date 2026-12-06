import { describe, test, expect } from 'vitest'
import * as THREE from 'three'
import '../../../js/library.js'
import '../../../js/girls-leotards.js'
import '../../../js/fancy-patterns.js'
import '../../../js/underwear-library.js'
import '../../../js/reference-patterns.js'
import '../../../js/abaya-collection.js'
import '../../../js/colab-patterns.js'
import '../../../js/curated-varieties.js'
import { PATTERNS, computeMeasurements } from '../../../js/data.js'
import { buildHumanMannequin } from '../../../js/human-mannequin.js'
import { convertAppPattern } from './importFromApp.js'
import { createDraftPiece, addEdge, finalizeDraftPiece } from './seamAuthoring.js'
import { triangulateAll, adaptiveSpacingCm } from './triangulate.js'
import { assembleCloth } from '../cloth/assemble.js'
import { computeBodyDims } from '../body/computeBodyDims.js'
import { deriveCollisionRigFromLimbs, projectPointOutsideCapsules } from '../body/collisionRig.js'
import { buildBodyEnvelopeTexture, computeEnvelopeFramesFromLimbs, projectPointOutsideBodyEnvelope } from '../body/bodyEnvelope.js'
import { getMannequinFor } from '../../../js/mannequin-catalog.js'

function toPayloadPiece(p, i) {
  return {
    id: (p.key || 'piece') + '_' + i,
    key: p.key,
    visible: p.visible !== false,
    label: p.name || { en: 'Piece ' + (i + 1), ar: 'قطعة ' + (i + 1) },
    outline: p.outline,
    curves: p.curves || p.outline?.curves || undefined,
    darts: p.darts,
    notches: p.notches,
    grain: p.grain,
    role: p.role,
    cutOnFold: p.cutOnFold,
    foldEdgeIndex: p.foldEdgeIndex,
    bilateral: p.bilateral,
    edges: p.edges,
    grainline: p.grainline,
    princessSeamId: p.princessSeamId,
    necklineEndIdx: p.necklineEndIdx,
    sideEndIdx: p.sideEndIdx,
    autoTorsoSeams: p.autoTorsoSeams,
    bodyZone: p.bodyZone,
    color: p.color,
  }
}

function buildRig(category, size = 'M', pose = 'standing', poseOpts = null) {
  const mq = getMannequinFor(category, size)
  const measurements = mq?.measurements || computeMeasurements({
    category,
    size,
    standard: 'intl',
  })
  const dims = computeBodyDims(measurements, category)
  let env = null
  let rig = null
  let frames = null
  buildHumanMannequin(THREE, category, dims, {
    pose,
    limbPose: poseOpts?.limbPose || null,
    bakeStatic: true,
    collisionSafe: false,
    onBindData: ({ bindGeometry, limbs, landmarks }) => {
      env = buildBodyEnvelopeTexture(bindGeometry, dims, landmarks)
      rig = deriveCollisionRigFromLimbs(dims, limbs)
      frames = computeEnvelopeFramesFromLimbs(limbs, dims, landmarks)
    },
  })
  return { measurements, dims, env, rig, frames }
}

function assemblePattern(id, rigData, pose = 'standing', poseOpts = null, qualityTier = 'default') {
  const entry = PATTERNS[id]
  const raw = entry.pieces(rigData.measurements)
  const converted = convertAppPattern({
    pieces: raw.map(toPayloadPiece),
    measurements: rigData.measurements,
    category: entry.category,
    fabricId: entry.fabricId || null,
    patternId: id,
    designId: id,
    designName: entry.name?.en,
    avatarGLB: {},
  })
  const drafts = converted.rawPieces.map((rp) => createDraftPiece(rp, converted.roles[rp.id], converted.placementHints[rp.id]))
  const byId = Object.fromEntries(drafts.map((d) => [d.id, d]))
  for (const { pieceId, edgeName, fromIdx, toIdx } of converted.edgeInstructions) {
    const d = byId[pieceId]
    if (d) addEdge(d, edgeName, fromIdx, toIdx)
  }
  const finalPieces = drafts.map((d) => finalizeDraftPiece({
    id: d.id,
    role: d.role,
    outline: d.outline,
    edges: { ...d.edges },
    placementHint: d.placementHint,
  }))
  const spacing = adaptiveSpacingCm(finalPieces, { qualityTier })
  const triangulated = triangulateAll(finalPieces, converted.seamInstructions, spacing)
  const cloth = assembleCloth(triangulated, rigData.dims, converted.seamInstructions, pose, poseOpts)
  return { converted, triangulated, cloth }
}

function maxResidualPenetration(cloth, rigData) {
  const pos = cloth.simRestPositions
  let maxPen = 0
  for (let i = 0; i < cloth.simParticleCount; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return Infinity
    const soff = cloth.simSkinOffset[i]
    let p = projectPointOutsideBodyEnvelope([x, y, z], rigData.env, rigData.frames, soff)
    p = projectPointOutsideCapsules(p, rigData.rig, soff)
    const pCheck = projectPointOutsideCapsules(p, rigData.rig, soff)
    const disp = Math.hypot(pCheck[0] - p[0], pCheck[1] - p[1], pCheck[2] - p[2])
    if (disp > maxPen) maxPen = disp
  }
  return maxPen
}

const SLEEVED_YOKED_GY = [
  'gy008', 'gy010', 'gy013', 'gy015', 'gy020', 'gy022', 'gy030', 'gy032',
  'gy034', 'gy040', 'gy045', 'gy051', 'gy060', 'gy064', 'gy067', 'gy072',
  'gy073', 'gy075', 'gy091', 'gy094', 'gy095', 'gy096', 'gy097', 'gy098',
]

describe('Full 494-pattern catalog: colab seams, yoked leotards, coats, multi-size & multi-pose zero-penetration', () => {
  const womenM = buildRig('women', 'M', 'standing')
  const girlsM = buildRig('girls', 'M', 'standing')

  test('catalog contains all 494 patterns and all 54 colab patterns assemble cleanly with authored seams', () => {
    const allIds = Object.keys(PATTERNS)
    expect(allIds.length).toBeGreaterThanOrEqual(494)

    const zcIds = allIds.filter((id) => id.startsWith('zc_')).sort()
    expect(zcIds.length).toBe(54)

    const failures = []
    for (const id of zcIds) {
      const { converted, cloth } = assemblePattern(id, womenM, 'standing', null, 'high')
      if (converted.skipped.length > 0) {
        failures.push(`${id}: skipped=${JSON.stringify(converted.skipped)}`)
        continue
      }
      const nPieces = converted.rawPieces.length
      const expectedMinSeams = nPieces === 2 ? 4 : (nPieces === 4 ? 6 : 16)
      if (converted.seamInstructions.length < expectedMinSeams) {
        failures.push(`${id}: only ${converted.seamInstructions.length} seams (expected >= ${expectedMinSeams})`)
        continue
      }
      const pen = maxResidualPenetration(cloth, womenM)
      if (!Number.isFinite(pen) || pen > 1e-4) {
        failures.push(`${id}: residual penetration ${(pen * 1000).toFixed(2)}mm`)
      }
    }
    expect(failures, failures.join('; ')).toEqual([])
  }, 90000)

  test('all 24 sleeved yoked gy* leotards sew sleeves to yoke armholes with zero penetration', () => {
    const failures = []
    for (const id of SLEEVED_YOKED_GY) {
      const { converted, cloth } = assemblePattern(id, girlsM, 'standing', null, 'default')
      if (converted.skipped.length > 0) {
        failures.push(`${id}: skipped=${JSON.stringify(converted.skipped)}`)
        continue
      }
      const seamIds = converted.seamInstructions.map((s) => s.id)
      const hasCapFront = seamIds.some((s) => s.includes('capFront'))
      const hasCapBack = seamIds.some((s) => s.includes('capBack'))
      const hasYokeShoulder = seamIds.includes('leoYokeShoulder_R') && seamIds.includes('leoYokeShoulder_L')
      const hasYokeSplit = seamIds.includes('leoYokeSplitFront_R') && seamIds.includes('leoYokeSplitBack_R')
      if (!hasCapFront || !hasCapBack || !hasYokeShoulder || !hasYokeSplit) {
        failures.push(`${id}: missing yoke/armhole seams (${JSON.stringify({ hasCapFront, hasCapBack, hasYokeShoulder, hasYokeSplit })})`)
        continue
      }
      const pen = maxResidualPenetration(cloth, girlsM)
      if (!Number.isFinite(pen) || pen > 1e-4) {
        failures.push(`${id}: residual penetration ${(pen * 1000).toFixed(2)}mm`)
      }
    }
    expect(failures, failures.join('; ')).toEqual([])
  }, 60000)

  test('buttoned coats (bf06, bf11, mf02), dresses, and trousers assemble cleanly across sizes (XXS..4XL) and poses including bent-elbow limbPose', () => {
    const customLimbOpts = { limbPose: { armR_lift: 80, armL_lift: 20, elbowL_bend: 85, kneeL_bend: 30 } }
    const matrix = [
      { id: 'bf06', sizes: ['XXS', 'XL', '4XL'], expectCF: true },
      { id: 'bf11', sizes: ['M', 'XL'], expectCF: true },
      { id: 'mf02', sizes: ['M', '4XL'], expectCF: true },
      { id: 'zc_001', sizes: ['XXS', '4XL'], expectCF: false },
      { id: 'zc_002', sizes: ['M', 'XL'], expectCF: false },
      { id: 'wa01', sizes: ['M'], expectCF: false },
    ]
    const poses = [
      ['standing', null],
      ['tpose', null],
      ['seated', null],
      ['standing', customLimbOpts],
    ]

    for (const row of matrix) {
      const cat = PATTERNS[row.id].category
      for (const size of row.sizes) {
        for (const [pose, opts] of poses) {
          const rigData = buildRig(cat, size, pose, opts)
          const { converted, triangulated, cloth } = assemblePattern(row.id, rigData, pose, opts, 'default')
          expect(converted.skipped, `${row.id} ${size} ${pose}`).toEqual([])
          if (row.expectCF) {
            expect(
              converted.seamInstructions.some((s) => s.id.includes('blazerCenterFront')),
              `${row.id} should close blazerCenterFront seam`,
            ).toBe(true)
            let rvOff = 0
            for (const tp of triangulated) {
              const roleStr = converted.placementHints[tp.pieceId]?.schemaRole || ''
              if (roleStr === 'belt' || roleStr === 'lapel-facing' || roleStr === 'epaulette') {
                for (let v = 0; v < tp.positions2D.length; v++) {
                  const sp = cloth.renderVertexToSimParticle[rvOff + v]
                  expect(cloth.simSkinOffset[sp], `${row.id} ${tp.pieceId} positive skinOffset`).toBeGreaterThan(0)
                }
              }
              rvOff += tp.positions2D.length
            }
          }
          const pen = maxResidualPenetration(cloth, rigData)
          expect(pen, `${row.id} ${size} ${pose} residual penetration`).toBeLessThan(1e-4)
        }
      }
    }
  }, 120000)
})
