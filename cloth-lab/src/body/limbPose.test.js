import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { computeBodyDims } from './computeBodyDims.js'
import { DEFAULT_MEASUREMENTS } from '../state/measurements.js'
import { applyMannequinPose, buildHumanMannequin } from '../../../js/human-mannequin.js'
import { applyLimbPoseToGLB, updateMeshFitLimbsFromGLB } from './reposeGLB.js'
import { computeMannequinPoseJoints, deriveCollisionRigFromLimbs, deriveGarmentPinMask, extractPoseJointsFromLimbs, MAX_COLLISION_CAPSULES } from './collisionRig.js'
import { computeEnvelopeFramesFromLimbs } from './bodyEnvelope.js'
import { placeSleeve } from '../pattern/placement.js'
import { assembleCloth } from '../cloth/assemble.js'
import { TSHIRT_PIECES, TSHIRT_SEAMS } from '../pattern/tshirt.js'
import { triangulateAll, adaptiveSpacingCm } from '../pattern/triangulate.js'
import { convertAppPattern } from '../pattern/importFromApp.js'
import { createDraftPiece, addEdge, finalizeDraftPiece } from '../pattern/seamAuthoring.js'
import { ClothSimulation } from '../cloth/ClothSimulation.js'
import { FABRIC_PRESETS, DEFAULT_FABRIC } from '../cloth/fabricPresets.js'
import '../../../js/library.js'
import '../../../js/fancy-patterns.js'
import '../../../js/colab-patterns.js'
import '../../../js/curated-varieties.js'
import { PATTERNS } from '../../../js/data.js'
import { getMannequinFor } from '../../../js/mannequin-catalog.js'
import { STRINGS } from '../i18n.js'
import { resolveAvatarAssetUrl } from './BodyAvatar.jsx'

function makeHumanoidTestRig({ blenderSideSign = -1 } = {}) {
  const root = new THREE.Group()
  const hips = new THREE.Bone(); hips.name = 'Hips'; hips.position.set(0, 0.92, 0)
  const spine = new THREE.Bone(); spine.name = 'Spine'; spine.position.set(0, 0.20, 0)
  const chest = new THREE.Bone(); chest.name = 'Chest'; chest.position.set(0, 0.22, 0)
  const neck = new THREE.Bone(); neck.name = 'Neck'; neck.position.set(0, 0.14, 0)
  const head = new THREE.Bone(); head.name = 'Head'; head.position.set(0, 0.14, 0)

  root.add(hips)
  hips.add(spine)
  spine.add(chest)
  chest.add(neck)
  neck.add(head)

  const lSign = blenderSideSign
  const rSign = -blenderSideSign

  const leftArm = new THREE.Bone(); leftArm.name = 'LeftArm'; leftArm.position.set(lSign * 0.19, 0.04, 0)
  const leftFore = new THREE.Bone(); leftFore.name = 'LeftForeArm'; leftFore.position.set(0, -0.28, 0)
  const leftHand = new THREE.Bone(); leftHand.name = 'LeftHand'; leftHand.position.set(0, -0.25, 0)
  chest.add(leftArm); leftArm.add(leftFore); leftFore.add(leftHand)

  const rightArm = new THREE.Bone(); rightArm.name = 'RightArm'; rightArm.position.set(rSign * 0.19, 0.04, 0)
  const rightFore = new THREE.Bone(); rightFore.name = 'RightForeArm'; rightFore.position.set(0, -0.28, 0)
  const rightHand = new THREE.Bone(); rightHand.name = 'RightHand'; rightHand.position.set(0, -0.25, 0)
  chest.add(rightArm); rightArm.add(rightFore); rightFore.add(rightHand)

  const leftUp = new THREE.Bone(); leftUp.name = 'LeftUpLeg'; leftUp.position.set(lSign * 0.09, -0.04, 0)
  const leftLow = new THREE.Bone(); leftLow.name = 'LeftLeg'; leftLow.position.set(0, -0.43, 0)
  const leftFoot = new THREE.Bone(); leftFoot.name = 'LeftFoot'; leftFoot.position.set(0, -0.41, 0)
  const leftToe = new THREE.Bone(); leftToe.name = 'LeftToeBase'; leftToe.position.set(0, -0.02, 0.12)
  hips.add(leftUp); leftUp.add(leftLow); leftLow.add(leftFoot); leftFoot.add(leftToe)

  const rightUp = new THREE.Bone(); rightUp.name = 'RightUpLeg'; rightUp.position.set(rSign * 0.09, -0.04, 0)
  const rightLow = new THREE.Bone(); rightLow.name = 'RightLeg'; rightLow.position.set(0, -0.43, 0)
  const rightFoot = new THREE.Bone(); rightFoot.name = 'RightFoot'; rightLow.position.set(0, -0.43, 0)
  rightFoot.position.set(0, -0.41, 0)
  const rightToe = new THREE.Bone(); rightToe.name = 'RightToeBase'; rightToe.position.set(0, -0.02, 0.12)
  hips.add(rightUp); rightUp.add(rightLow); rightLow.add(rightFoot); rightFoot.add(rightToe)

  root.updateMatrixWorld(true)
  return { root, leftArm, leftFore, leftHand, rightArm, rightFore, leftUp, leftLow, leftFoot }
}

describe('Cloth Lab limbPose support across procedural avatars & GLB skeletons', () => {
  it.each([
    ['Blender convention (-X Left)', -1],
    ['Mixamo convention (+X Left)', 1],
  ])('%s: applyLimbPoseToGLB lifts left arm outward & up, bends elbow forward, and bends knee backward', (_label, sideSign) => {
    const { root, leftFore, leftHand, leftFoot } = makeHumanoidTestRig({ blenderSideSign: sideSign })
    const foreBefore = new THREE.Vector3(); leftFore.getWorldPosition(foreBefore)
    const handBefore = new THREE.Vector3(); leftHand.getWorldPosition(handBefore)
    const footBefore = new THREE.Vector3(); leftFoot.getWorldPosition(footBefore)

    const ok = applyLimbPoseToGLB(root, {
      armL_lift: 75,
      elbowL_bend: 85,
      kneeL_bend: 85,
      torso_twist: 20,
      head_yaw: 15,
    })
    expect(ok).toBe(true)

    const foreAfter = new THREE.Vector3(); leftFore.getWorldPosition(foreAfter)
    const handAfter = new THREE.Vector3(); leftHand.getWorldPosition(handAfter)
    const footAfter = new THREE.Vector3(); leftFoot.getWorldPosition(footAfter)

    expect(foreAfter.y).toBeGreaterThan(foreBefore.y + 0.15)
    expect(Math.sign(foreAfter.x)).toBe(Math.sign(sideSign))
    expect(handAfter.z).toBeGreaterThan(handBefore.z + 0.05)
    expect(handAfter.z).toBeGreaterThan(foreAfter.z + 0.18)
    expect(footAfter.z).toBeLessThan(footBefore.z - 0.15)
  })

  it('derives valid posed collision rig, envelope frames, and GLB limb capsules', () => {
    const dims = computeBodyDims(DEFAULT_MEASUREMENTS.women, 'women')
    const built = buildHumanMannequin(THREE, 'women', dims, { pose: 'standing' })
    const baseRig = deriveCollisionRigFromLimbs(dims, built.limbs)

    applyMannequinPose(built.limbs, 'standing', dims, { armL_lift: 90, elbowR_bend: 75, kneeL_bend: 60 })
    built.group.updateMatrixWorld(true)
    const posedRig = deriveCollisionRigFromLimbs(dims, built.limbs)
    const frames = computeEnvelopeFramesFromLimbs(built.limbs, dims, built.landmarks)

    expect(posedRig.length).toBeLessThanOrEqual(MAX_COLLISION_CAPSULES)
    expect(frames.length).toBeGreaterThanOrEqual(8)
    for (const seg of posedRig) {
      expect(seg.a.every(Number.isFinite)).toBe(true)
      expect(seg.b.every(Number.isFinite)).toBe(true)
    }

    const { root } = makeHumanoidTestRig({ blenderSideSign: -1 })
    applyLimbPoseToGLB(root, { armL_lift: 60, kneeR_bend: 70 })
    const glbRig = updateMeshFitLimbsFromGLB(root, baseRig, dims)
    expect(glbRig.length).toBe(baseRig.length)
    expect(glbRig[17].b[1]).toBeGreaterThan(baseRig[17].b[1] + 0.10)
  })

  it('exposes complete EN/AR limb pose i18n strings', () => {
    const keys = [
      'limbPoseTitle',
      'limbMirrorLock',
      'limbCopyLR',
      'limbCopyRL',
      'limbResetAll',
      'limbGroup_arms',
      'limbGroup_legs',
      'limbGroup_head_torso',
    ]
    for (const k of keys) {
      expect(typeof STRINGS.en[k]).toBe('string')
      expect(typeof STRINGS.ar[k]).toBe('string')
      expect(STRINGS.en[k].length).toBeGreaterThan(0)
      expect(STRINGS.ar[k].length).toBeGreaterThan(0)
    }
  })

  it('matches analytical computeMannequinPoseJoints FK against buildHumanMannequin across combined limbPose rotations', () => {
    const dims = computeBodyDims(DEFAULT_MEASUREMENTS.women, 'women')
    const lp = {
      armL_lift: 90,
      elbowL_bend: 90,
      armR_lift: 110,
      armR_swing: 85,
      kneeL_bend: 80,
      torso_twist: 25,
    }
    const built = buildHumanMannequin(THREE, 'women', dims, { pose: 'standing', limbPose: lp })
    built.group.updateMatrixWorld(true)
    const skeletonJoints = extractPoseJointsFromLimbs(dims, built.limbs)
    const fkJoints = computeMannequinPoseJoints(dims, 'standing', lp, { reground: true })

    const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    for (const side of [-1, 1]) {
      expect(dist3(fkJoints.arms[side].shoulder, skeletonJoints.arms[side].shoulder)).toBeLessThan(0.005)
      expect(dist3(fkJoints.arms[side].elbow, skeletonJoints.arms[side].elbow)).toBeLessThan(0.005)
      expect(dist3(fkJoints.arms[side].wrist, skeletonJoints.arms[side].wrist)).toBeLessThan(0.005)
      expect(dist3(fkJoints.legs[side].hip, skeletonJoints.legs[side].hip)).toBeLessThan(0.005)
      expect(dist3(fkJoints.legs[side].knee, skeletonJoints.legs[side].knee)).toBeLessThan(0.005)
      expect(dist3(fkJoints.legs[side].ankle, skeletonJoints.legs[side].ankle)).toBeLessThan(0.005)
    }
  })

  it('places sleeves coaxially without singularity collapse when arms/forearms point along +Z', () => {
    const dims = computeBodyDims(DEFAULT_MEASUREMENTS.women, 'women')
    const lp = { armL_lift: 90, elbowL_bend: 90, armR_swing: 90 }
    const fkJoints = computeMannequinPoseJoints(dims, 'standing', lp, { reground: false })

    // Include cap anchor [0, 0] so minY = 0, then sample full circumference ring at mid-forearm (yCm = 40)
    const ring2D = [[0, 0], ...[-14, -7, 0, 7, 14].map((x) => [x, 40])]
    const placedL = placeSleeve(ring2D, dims, 1, 1.15, 'standing', null, 0, 'regular', { limbPose: lp }).slice(1)
    const placedR = placeSleeve(ring2D, dims, -1, 1.15, 'standing', null, 0, 'regular', { limbPose: lp }).slice(1)

    for (const [pts, arm] of [[placedL, fkJoints.arms[1]], [placedR, fkJoints.arms[-1]]]) {
      const fDir = [
        arm.wrist[0] - arm.elbow[0],
        arm.wrist[1] - arm.elbow[1],
        arm.wrist[2] - arm.elbow[2],
      ]
      const fLen = Math.hypot(...fDir) || 1
      const ax = [fDir[0] / fLen, fDir[1] / fLen, fDir[2] / fLen]
      const center = [
        arm.elbow[0] + fDir[0] * 0.5,
        arm.elbow[1] + fDir[1] * 0.5,
        arm.elbow[2] + fDir[2] * 0.5,
      ]
      let minR = Infinity
      for (const p of pts) {
        expect(p.every(Number.isFinite)).toBe(true)
        const rel = [p[0] - center[0], p[1] - center[1], p[2] - center[2]]
        const along = rel[0] * ax[0] + rel[1] * ax[1] + rel[2] * ax[2]
        const perpR = Math.hypot(rel[0] - along * ax[0], rel[1] - along * ax[1], rel[2] - along * ax[2])
        if (perpR < minR) minR = perpR
      }
      expect(minR).toBeGreaterThan(dims.upperR * 0.85)
    }

    const tri = triangulateAll(TSHIRT_PIECES, TSHIRT_SEAMS, 2)
    const cloth = assembleCloth(tri, dims, TSHIRT_SEAMS, 'standing', { limbPose: lp })
    expect(cloth.poseJoints.arms[1].wrist[2]).toBeGreaterThan(0.25)
    const maxY = (() => {
      let m = -Infinity
      for (let i = 1; i < cloth.simRestPositions.length; i += 3) {
        if (cloth.simRestPositions[i] > m) m = cloth.simRestPositions[i]
      }
      return m
    })()
    expect(maxY).toBeGreaterThan(dims.shoulderY - 0.05)
  })

  it('updates both -X and +X GLB arm capsules independently when shoulders originate at x = 0 (chest.tail)', () => {
    const dims = computeBodyDims(DEFAULT_MEASUREMENTS.women, 'women')
    const root = new THREE.Group()
    const hips = new THREE.Bone(); hips.name = 'Hips'; hips.position.set(0, 0.92, 0)
    const spine = new THREE.Bone(); spine.name = 'Spine'; spine.position.set(0, 0.20, 0)
    const chest = new THREE.Bone(); chest.name = 'Chest'; chest.position.set(0, 0.22, 0)
    root.add(hips); hips.add(spine); spine.add(chest)

    // Both shoulders centered at x = 0 (matching scripts/rig-bundled-avatars.py chest.tail origin)
    const leftArm = new THREE.Bone(); leftArm.name = 'LeftArm'; leftArm.position.set(0, 0.04, 0)
    const leftFore = new THREE.Bone(); leftFore.name = 'LeftForeArm'; leftFore.position.set(-0.22, -0.22, 0)
    const leftHand = new THREE.Bone(); leftHand.name = 'LeftHand'; leftHand.position.set(-0.18, -0.20, 0)
    chest.add(leftArm); leftArm.add(leftFore); leftFore.add(leftHand)

    const rightArm = new THREE.Bone(); rightArm.name = 'RightArm'; rightArm.position.set(0, 0.04, 0)
    const rightFore = new THREE.Bone(); rightFore.name = 'RightForeArm'; rightFore.position.set(0.22, -0.22, 0)
    const rightHand = new THREE.Bone(); rightHand.name = 'RightHand'; rightHand.position.set(0.18, -0.20, 0)
    chest.add(rightArm); rightArm.add(rightFore); rightFore.add(rightHand)

    const leftUp = new THREE.Bone(); leftUp.name = 'LeftUpLeg'; leftUp.position.set(-0.09, -0.04, 0)
    const leftLow = new THREE.Bone(); leftLow.name = 'LeftLeg'; leftLow.position.set(0, -0.43, 0)
    const leftFoot = new THREE.Bone(); leftFoot.name = 'LeftFoot'; leftFoot.position.set(0, -0.41, 0)
    hips.add(leftUp); leftUp.add(leftLow); leftLow.add(leftFoot)

    const rightUp = new THREE.Bone(); rightUp.name = 'RightUpLeg'; rightUp.position.set(0.09, -0.04, 0)
    const rightLow = new THREE.Bone(); rightLow.name = 'RightLeg'; rightLow.position.set(0, -0.43, 0)
    const rightFoot = new THREE.Bone(); rightFoot.name = 'RightFoot'; rightFoot.position.set(0, -0.41, 0)
    hips.add(rightUp); rightUp.add(rightLow); rightLow.add(rightFoot)

    root.updateMatrixWorld(true)
    const built = buildHumanMannequin(THREE, 'women', dims, { pose: 'standing' })
    const baseRig = deriveCollisionRigFromLimbs(dims, built.limbs)

    applyLimbPoseToGLB(root, { armL_lift: 80, armR_lift: 80 })
    const glbRig = updateMeshFitLimbsFromGLB(root, baseRig, dims)

    // Both -X (#17..19) and +X (#20..22) arm capsules must lift symmetrically away from baseRig!
    expect(glbRig[17].b[0]).toBeLessThan(-0.15)
    expect(glbRig[17].b[1]).toBeGreaterThan(baseRig[17].b[1] + 0.12)
    expect(glbRig[20].b[0]).toBeGreaterThan(0.15)
    expect(glbRig[20].b[1]).toBeGreaterThan(baseRig[20].b[1] + 0.12)
  })

  it('matches procedural applyMannequinPose and GLB applyLimbPoseToGLB within 5 mm across combined twist, swing, lift, and bends', () => {
    const dims = computeBodyDims(DEFAULT_MEASUREMENTS.women, 'women')
    const lp = {
      armR_lift: 85,
      armL_lift: 55,
      armL_swing: -50,
      armL_twist: -60,
      elbowL_bend: 105,
      legL_swing: 35,
      legL_spread: 20,
      legL_twist: -30,
      kneeL_bend: 60,
      torso_twist: 20,
    }
    const mProc = buildHumanMannequin(THREE, 'women', dims, { pose: 'standing', bakeStatic: false })
    mProc.group.matrixWorld.identity()
    applyMannequinPose(mProc.limbs, 'standing', dims, lp)
    mProc.limbs.pelvis.updateMatrixWorld(true)

    const mGlb = buildHumanMannequin(THREE, 'women', dims, { pose: 'standing', bakeStatic: false })
    mGlb.limbs.pelvis.name = 'Hips'
    mGlb.limbs.spine.name = 'Spine'
    mGlb.limbs.chest.name = 'Chest'
    mGlb.limbs.neck.name = 'Neck'
    mGlb.limbs.head.name = 'Head'
    mGlb.limbs.arm1.name = 'LeftArm'
    mGlb.limbs.elbow1.name = 'LeftForeArm'
    mGlb.limbs.hand1.name = 'LeftHand'
    mGlb.limbs['arm-1'].name = 'RightArm'
    mGlb.limbs['elbow-1'].name = 'RightForeArm'
    mGlb.limbs['hand-1'].name = 'RightHand'
    mGlb.limbs.leg1.name = 'LeftUpLeg'
    mGlb.limbs.knee1.name = 'LeftLeg'
    mGlb.limbs.foot1.name = 'LeftFoot'
    mGlb.limbs['leg-1'].name = 'RightUpLeg'
    mGlb.limbs['knee-1'].name = 'RightLeg'
    mGlb.limbs['foot-1'].name = 'RightFoot'
    mGlb.group.matrixWorld.identity()
    applyMannequinPose(mGlb.limbs, 'standing', dims, null)
    mGlb.limbs.pelvis.updateMatrixWorld(true)
    applyLimbPoseToGLB(mGlb.group, lp, null, { reground: false })
    mGlb.limbs.pelvis.updateMatrixWorld(true)

    const pos = (b) => b.getWorldPosition(new THREE.Vector3())
    // Note: without torso regrounding on mGlb vs reground on mProc, compare offsets relative to pelvis Y
    const pelvProcY = pos(mProc.limbs.pelvis).y
    const pelvGlbY = pos(mGlb.limbs.pelvis).y
    const distRel = (bA, bB) => {
      const a = pos(bA); const b = pos(bB)
      return Math.hypot(a.x - b.x, (a.y - pelvProcY) - (b.y - pelvGlbY), a.z - b.z)
    }
    for (const k of ['elbow1', 'hand1', 'elbow-1', 'hand-1', 'knee1', 'foot1', 'knee-1', 'foot-1']) {
      expect(distRel(mProc.limbs[k], mGlb.limbs[k])).toBeLessThan(0.006)
    }
  })

  it('keeps lifted sleeves free, cuffs deterministically pinned to forearm/upper-arm codes, and ClothSimulation pin groups 1..6 intact', () => {
    const mockRenderer = {
      capabilities: { isWebGL2: true, maxTextures: 16 },
      extensions: { has: () => true, get: () => ({}) },
      xr: { enabled: false },
      shadowMap: { autoUpdate: false },
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      render: () => {},
      clear: () => {},
    }
    const nbr = { idx: new Int32Array(48).fill(-1), rest: new Float32Array(48) }
    const sim = new ClothSimulation(mockRenderer, {
      simParticleCount: 6,
      simRestPositions: new Float32Array([0, 1, 0, 0.2, 1, 0, -0.2, 1, 0, 0, 0.8, 0, 0.1, 1.1, 0, -0.1, 1.1, 0]),
      simAreaShare: new Float32Array(6).fill(0.01),
    }, { structural: nbr, bend: nbr, maxNeighbors: 8 }, FABRIC_PRESETS[DEFAULT_FABRIC], {
      pinnedMask: new Uint8Array([1, 2, 3, 4, 5, 6]),
    })
    const areaData = sim.posVar.material.uniforms.uAreaShare.value.image.data
    expect([0, 1, 2, 3, 4, 5].map((i) => areaData[i * 4 + 1])).toEqual([1, 2, 3, 4, 5, 6])
    sim.dispose()

    const assembleForMask = (id, cat, lp) => {
      const mq = getMannequinFor(cat, 'XL')
      const dims = computeBodyDims(mq.measurements, cat, mq.morph || null)
      const pj = computeMannequinPoseJoints(dims, 'standing', lp, { reground: false })
      const raw = PATTERNS[id].pieces(mq.measurements)
      const conv = convertAppPattern({
        pieces: raw.map((p, i) => ({
          id: `${p.key || 'p'}_${i}`,
          key: p.key,
          visible: p.visible !== false,
          label: p.name || { en: 'P' },
          outline: p.outline,
          curves: p.curves || p.outline?.curves,
          role: p.role,
          cutOnFold: p.cutOnFold,
          foldEdgeIndex: p.foldEdgeIndex,
          bilateral: p.bilateral,
          edges: p.edges,
          bodyZone: p.bodyZone,
          color: p.color,
        })),
        measurements: mq.measurements,
        category: cat,
        patternId: id,
        designId: id,
        designName: PATTERNS[id].name?.en,
        avatarGLB: {},
      })
      const drafts = conv.rawPieces.map((rp) => createDraftPiece(rp, conv.roles[rp.id], conv.placementHints[rp.id]))
      const byId = Object.fromEntries(drafts.map((d) => [d.id, d]))
      for (const e of conv.edgeInstructions) if (byId[e.pieceId]) addEdge(byId[e.pieceId], e.edgeName, e.fromIdx, e.toIdx)
      const finalPieces = drafts.map((d) => finalizeDraftPiece({ id: d.id, role: d.role, outline: d.outline, edges: { ...d.edges }, placementHint: d.placementHint }))
      const tri = triangulateAll(finalPieces, conv.seamInstructions, adaptiveSpacingCm(finalPieces))
      const cloth = assembleCloth(tri, dims, conv.seamInstructions, 'standing', { limbPose: lp, poseJoints: pj })
      const mask = deriveGarmentPinMask(cloth, tri, dims)
      return { tri, cloth, mask }
    }

    const lp = { armR_lift: 85, armL_lift: 55, armL_swing: -50, armL_twist: -60, elbowL_bend: 105 }
    const b02 = assembleForMask('b02', 'boys', lp)
    for (const tp of b02.tri) {
      const off = b02.cloth.pieceOffset[tp.pieceId]
      const codes = new Set()
      let pinned = 0
      for (let k = 0; k < tp.positions2D.length; k++) {
        const m = b02.mask[b02.cloth.renderVertexToSimParticle[off + k]]
        if (m) { pinned++; codes.add(m) }
      }
      if (tp.role === 'sleeve') {
        expect(pinned).toBeLessThan(12)
      } else if (tp.role === 'attachWrist') {
        const expected = (tp.pieceId.endsWith('_r') || tp.pieceId.endsWith('R')) ? 3 : 4
        expect([...codes]).toEqual([expected])
      }
    }

    const bf11 = assembleForMask('bf11', 'boys', lp)
    const frontR = bf11.tri.find((p) => p.role === 'frontPanel')
    const frontOff = bf11.cloth.pieceOffset[frontR.pieceId]
    let frontPins = 0
    for (let k = 0; k < frontR.positions2D.length; k++) {
      if (bf11.mask[bf11.cloth.renderVertexToSimParticle[frontOff + k]]) frontPins++
    }
    expect(frontPins).toBeGreaterThanOrEqual(8)
    for (const tp of bf11.tri.filter((p) => p.role === 'sleeve')) {
      const off = bf11.cloth.pieceOffset[tp.pieceId]
      let sleevePins = 0
      for (let k = 0; k < tp.positions2D.length; k++) {
        if (bf11.mask[bf11.cloth.renderVertexToSimParticle[off + k]]) sleevePins++
      }
      expect(sleevePins).toBeLessThan(12)
    }

    const gc18 = assembleForMask('gc18', 'girls', lp)
    for (const tp of gc18.tri.filter((p) => p.role === 'attachWrist')) {
      const off = gc18.cloth.pieceOffset[tp.pieceId]
      const codes = new Set()
      for (let k = 0; k < tp.positions2D.length; k++) {
        const m = gc18.mask[gc18.cloth.renderVertexToSimParticle[off + k]]
        if (m) codes.add(m)
      }
      const expected = (tp.pieceId.endsWith('_r') || tp.pieceId.endsWith('R')) ? 5 : 6
      expect([...codes]).toEqual([expected])
    }
  })
})

describe('dual mannequin version & asset path resolution', () => {
  it('resolves bundled avatars/ paths relative to host root or /cloth-lab/ subpath', () => {
    expect(resolveAvatarAssetUrl('avatars/rigged/woman2.glb', '/')).toBe('avatars/rigged/woman2.glb')
    expect(resolveAvatarAssetUrl('avatars/rigged/woman2.glb', '/index.html')).toBe('avatars/rigged/woman2.glb')
    expect(resolveAvatarAssetUrl('avatars/rigged/woman2.glb', '/cloth-lab/index.html')).toBe('../avatars/rigged/woman2.glb')
    expect(resolveAvatarAssetUrl('', '/cloth-lab/')).toBeNull()
    expect(resolveAvatarAssetUrl(null, '/cloth-lab/')).toBeNull()
    expect(resolveAvatarAssetUrl('https://example.com/a.glb', '/cloth-lab/')).toBe('https://example.com/a.glb')
  })

  it('provides non-empty EN and AR labels for the Cloth Lab dual mannequin switcher', () => {
    for (const k of ['mannequinVersionTitle', 'mannequinVersionProcedural', 'mannequinVersionHint']) {
      expect(typeof STRINGS.en[k]).toBe('string')
      expect(STRINGS.en[k].length).toBeGreaterThan(0)
      expect(typeof STRINGS.ar[k]).toBe('string')
      expect(STRINGS.ar[k].length).toBeGreaterThan(0)
    }
  })
})
