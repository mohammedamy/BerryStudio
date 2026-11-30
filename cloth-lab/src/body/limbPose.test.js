import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { computeBodyDims } from './computeBodyDims.js'
import { DEFAULT_MEASUREMENTS } from '../state/measurements.js'
import { applyMannequinPose, buildHumanMannequin } from '../../../js/human-mannequin.js'
import { applyLimbPoseToGLB, updateMeshFitLimbsFromGLB } from './reposeGLB.js'
import { deriveCollisionRigFromLimbs, MAX_COLLISION_CAPSULES } from './collisionRig.js'
import { computeEnvelopeFramesFromLimbs } from './bodyEnvelope.js'
import { STRINGS } from '../i18n.js'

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
    expect(handAfter.z).toBeGreaterThan(handBefore.z + 0.10)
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
})
