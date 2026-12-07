import * as THREE from 'three'
import { torsoProfile } from './computeBodyDims.js'
import { femaleTorsoExtraRadius, maleTorsoExtraRadius } from './torsoSculpt.js'
import { applyLimbPoseToTargets, hasActiveLimbPose } from '../../../js/mannequin-limb-pose.js'

// Full-body, pose-synchronized tapered-capsule collision rig (up to 32
// primitives) matching the unified sculpted human mannequin (`Avatar.jsx` /
// `js/human-mannequin.js`).
//
// Invariants preserved for downstream consumers:
// - Primitives `0 .. torsoProfile(dims).length - 2` (the first 8 segments)
//   are ALWAYS the `torsoProfile` spine chain so `deriveMeshFitCollisionRig`
//   can measure & replace torso radii on external GLB avatars unchanged.
// - Subsequent primitives cover the neck, cranium, sloped clavicles/deltoids,
//   anterior bust/pectoral lobes, posterior gluteal lobes, groin saddle,
//   bilateral posed upper arms -> elbows -> forearms -> hands, and bilateral
//   posed thighs -> knees -> gastrocnemius calves -> ankles -> feet across
//   `standing`, `apose`, `tpose`, `contrapposto`, `seated`, and live `walk`.
export const MAX_COLLISION_CAPSULES = 32

// Outward cloth-thickness + triangle-chord sag clearance (7.6mm) so
// tight garments hug the skin cleanly without polygon chord clipping.
const SKIN_CLEARANCE = 0.0076

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function rotZVec(x, y, z, theta) {
  const c = Math.cos(theta), s = Math.sin(theta)
  return [x * c - y * s, x * s + y * c, z]
}

function rotXVec(x, y, z, phi) {
  const c = Math.cos(phi), s = Math.sin(phi)
  return [x, y * c - z * s, y * s + z * c]
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function lerp3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]
}

const _fkPos = new THREE.Vector3()
const _fkEuler = new THREE.Euler(0, 0, 0, 'XYZ')
const _fkQuat = new THREE.Quaternion()
const _fkScale = new THREE.Vector3(1, 1, 1)
const _fkLocal = new THREE.Matrix4()
const _fkPt = new THREE.Vector3()
const _pinDelta = new THREE.Matrix4()

function computePoseTargetsForFK(pose = 'standing', dims = null, reground = true) {
  const p = pose || 'standing'
  const armBase = 0.11
  const tg = {
    pelvisX: 0,
    pelvisY: dims ? dims.hipY : 0,
    pelvisRx: 0,
    pelvisRy: 0,
    pelvisRz: 0,
    spineRx: 0,
    spineRy: 0,
    spineRz: 0,
    chestRx: 0,
    chestRy: 0,
    chestRz: 0,
    neckRy: 0,
    neckRz: 0,
    headRx: 0,
    headRy: 0,
    headRz: 0,
    arm1Rx: -0.015,
    arm1Ry: -0.03,
    arm1Rz: armBase + 0.002,
    arm_1Rx: -0.015,
    arm_1Ry: 0.03,
    arm_1Rz: -(armBase + 0.002),
    elbow1Rx: -0.11,
    elbow1Rz: 0,
    elbow_1Rx: -0.11,
    elbow_1Rz: 0,
    hand1Rx: 0,
    hand1Rz: 0,
    hand_1Rx: 0,
    hand_1Rz: 0,
    leg1Rx: 0,
    leg1Ry: 0,
    leg1Rz: 0.006,
    leg_1Rx: 0,
    leg_1Ry: 0,
    leg_1Rz: -0.006,
    knee1Rx: 0.012,
    knee_1Rx: 0.012,
    foot1Rx: 0,
    foot_1Rx: 0,
  }

  if (p === 'standing') {
    tg.arm1Rz = Math.max(0.175, armBase)
    tg.arm_1Rz = -Math.max(0.175, armBase)
  } else if (p === 'apose') {
    tg.arm1Rz = Math.max(0.45, armBase)
    tg.arm_1Rz = -Math.max(0.45, armBase)
    tg.elbow1Rx = -0.06
    tg.elbow_1Rx = -0.06
  } else if (p === 'tpose') {
    tg.arm1Rz = Math.PI / 2 - 0.04
    tg.arm_1Rz = -(Math.PI / 2 - 0.04)
    tg.elbow1Rx = 0
    tg.elbow_1Rx = 0
  } else if (p === 'contrapposto') {
    tg.pelvisRz = -0.045
    tg.pelvisRy = 0.04
    tg.spineRz = 0.035
    tg.chestRz = 0.025
    tg.chestRy = -0.035
    tg.headRz = -0.015
    tg.arm1Rz = Math.max(0.14, armBase)
    tg.arm_1Rz = -Math.max(0.10, armBase)
    tg.elbow1Rx = -0.16
    tg.elbow_1Rx = -0.09
    tg.leg1Rz = 0.055
    tg.leg1Rx = -0.075
    tg.knee1Rx = 0.15
    tg.foot1Rx = 0.06
    tg.leg_1Rz = 0.025
  } else if (p === 'editorial') {
    tg.pelvisX = 0.016
    tg.pelvisRz = -0.055
    tg.pelvisRy = 0.085
    tg.spineRz = 0.042
    tg.spineRy = -0.045
    tg.chestRz = 0.028
    tg.chestRy = -0.075
    tg.neckRy = 0.045
    tg.headRy = 0.055
    tg.headRz = -0.020
    tg.headRx = -0.025
    tg.arm1Rx = 0.04
    tg.arm1Rz = Math.max(0.165, armBase)
    tg.arm1Ry = -0.08
    tg.elbow1Rx = -0.24
    tg.arm_1Rx = -0.06
    tg.arm_1Rz = -Math.max(0.145, armBase)
    tg.arm_1Ry = 0.06
    tg.elbow_1Rx = -0.18
    tg.hand1Rx = 0.06
    tg.hand_1Rx = 0.04
    tg.leg1Rx = -0.11
    tg.leg1Rz = 0.045
    tg.knee1Rx = 0.21
    tg.foot1Rx = 0.11
    tg.leg_1Rx = 0.02
    tg.leg_1Rz = 0.032
    tg.knee_1Rx = 0.02
  } else if (p === 'showcase') {
    tg.pelvisRz = -0.022
    tg.pelvisRy = 0.035
    tg.spineRz = 0.018
    tg.chestRy = -0.04
    tg.headRy = 0.035
    tg.arm1Rz = Math.max(0.28, armBase + 0.12)
    tg.arm_1Rz = -Math.max(0.28, armBase + 0.12)
    tg.arm1Rx = -0.06
    tg.arm_1Rx = -0.06
    tg.elbow1Rx = -0.22
    tg.elbow_1Rx = -0.22
    tg.leg1Rz = 0.05
    tg.leg_1Rz = -0.05
    tg.leg1Rx = -0.04
    tg.knee1Rx = 0.08
  } else if (p === 'arms_up') {
    tg.arm1Rz = Math.max(1.06, armBase + 0.82)
    tg.arm_1Rz = -Math.max(1.06, armBase + 0.82)
    tg.arm1Rx = -0.22
    tg.arm_1Rx = -0.22
    tg.arm1Ry = 0.12
    tg.arm_1Ry = -0.12
    tg.elbow1Rx = -0.38
    tg.elbow_1Rx = -0.38
    tg.chestRx = -0.022
    tg.spineRx = -0.012
    tg.leg1Rz = 0.035
    tg.leg_1Rz = -0.035
  } else if (p === 'seated') {
    tg.arm1Rz = 0.09
    tg.arm_1Rz = -0.09
    tg.elbow1Rx = -0.22
    tg.elbow_1Rx = -0.22
    tg.leg1Rx = -Math.PI / 2
    tg.leg_1Rx = -Math.PI / 2
    tg.knee1Rx = Math.PI / 2
    tg.knee_1Rx = Math.PI / 2
  }

  if (reground && dims && p !== 'seated') {
    const thighLen = dims.hipY * 0.48
    const calfLen = dims.hipY * 0.43
    const ankleY = dims.H * 0.047
    const hipPivotY = dims.hipY - dims.span * 0.04
    const hipPivotX = dims.hipR * 0.46
    const footLen = clamp(dims.H * 0.145, 0.17, 0.29)
    const evalY = (hx, kx, fx, sideSign) => {
      const pitch = hx + kx + fx
      const soleDrop = ankleY * Math.cos(pitch) + (pitch >= 0 ? footLen * 0.54 * Math.sin(pitch) : footLen * 0.26 * Math.sin(-pitch))
      return hipPivotY + sideSign * hipPivotX * Math.sin(tg.pelvisRz)
        - (thighLen * Math.cos(hx) + calfLen * Math.cos(hx + kx)) - soleDrop
    }
    const minSole = Math.min(evalY(tg.leg1Rx, tg.knee1Rx, tg.foot1Rx, 1), evalY(tg.leg_1Rx, tg.knee_1Rx, tg.foot_1Rx, -1))
    tg.pelvisY = dims.hipY + clamp(-minSole, -0.05, 0.03)
  }
  return tg
}

function buildSkeletonWorldMatrices(dims, tg) {
  const { hipY, shoulderY, neckTopY, headH, span, shoulderHalf, hipR, armLen, H, female } = dims
  const waistY = hipY + span * 0.44
  const chestBoneY = hipY + span * 0.68
  const neckBaseY = shoulderY + span * 0.02
  const headCenterY = neckTopY + headH * 0.50

  const shoulderPivotY = shoulderY - span * 0.052
  const shoulderPivotX = shoulderHalf * 0.82
  const upperArmLen = armLen * 0.48
  const forearmLen = armLen * 0.46

  const hipPivotY = hipY - span * 0.04
  const hipPivotX = hipR * (female ? 0.45 : 0.47)
  const ankleY = Math.max(0.054, H * 0.047)
  const totalLegSpan = Math.max(0.25, hipPivotY - ankleY)
  const thighLen = totalLegSpan * 0.53
  const calfLen = totalLegSpan * 0.47

  const mulChild = (parentMat, x, y, z, rx, ry, rz) => {
    _fkPos.set(x, y, z)
    _fkEuler.set(rx || 0, ry || 0, rz || 0, 'XYZ')
    _fkQuat.setFromEuler(_fkEuler)
    _fkLocal.compose(_fkPos, _fkQuat, _fkScale)
    return parentMat ? new THREE.Matrix4().multiplyMatrices(parentMat, _fkLocal) : _fkLocal.clone()
  }

  const pelvis = mulChild(null, tg.pelvisX || 0, tg.pelvisY ?? hipY, 0, tg.pelvisRx, tg.pelvisRy, tg.pelvisRz)
  const spine = mulChild(pelvis, 0, waistY - hipY, 0, tg.spineRx, tg.spineRy, tg.spineRz)
  const chest = mulChild(spine, 0, chestBoneY - waistY, 0, tg.chestRx, tg.chestRy, tg.chestRz)
  const neck = mulChild(chest, 0, neckBaseY - chestBoneY, 0, 0, tg.neckRy, tg.neckRz)
  const head = mulChild(neck, 0, headCenterY - neckBaseY, 0, tg.headRx, tg.headRy, tg.headRz)

  const armL = mulChild(chest, shoulderPivotX, shoulderPivotY - chestBoneY, 0, tg.arm1Rx, tg.arm1Ry, tg.arm1Rz)
  const elbowL = mulChild(armL, 0, -upperArmLen, 0, tg.elbow1Rx, 0, tg.elbow1Rz)
  const handL = mulChild(elbowL, 0, -forearmLen, 0, tg.hand1Rx, 0, tg.hand1Rz)

  const armR = mulChild(chest, -shoulderPivotX, shoulderPivotY - chestBoneY, 0, tg.arm_1Rx, tg.arm_1Ry, tg.arm_1Rz)
  const elbowR = mulChild(armR, 0, -upperArmLen, 0, tg.elbow_1Rx, 0, tg.elbow_1Rz)
  const handR = mulChild(elbowR, 0, -forearmLen, 0, tg.hand_1Rx, 0, tg.hand_1Rz)

  const legL = mulChild(pelvis, hipPivotX, hipPivotY - hipY, 0, tg.leg1Rx, tg.leg1Ry, tg.leg1Rz)
  const kneeL = mulChild(legL, 0, -thighLen, 0, tg.knee1Rx, 0, 0)
  const footL = mulChild(kneeL, 0, -calfLen, 0, tg.foot1Rx, 0, 0)

  const legR = mulChild(pelvis, -hipPivotX, hipPivotY - hipY, 0, tg.leg_1Rx, tg.leg_1Ry, tg.leg_1Rz)
  const kneeR = mulChild(legR, 0, -thighLen, 0, tg.knee_1Rx, 0, 0)
  const footR = mulChild(kneeR, 0, -calfLen, 0, tg.foot_1Rx, 0, 0)

  return {
    pelvis, spine, chest, neck, head,
    armL, elbowL, handL,
    armR, elbowR, handR,
    legL, kneeL, footL,
    legR, kneeR, footR,
  }
}

function matPt(mat, ox = 0, oy = 0, oz = 0) {
  return _fkPt.set(ox, oy, oz).applyMatrix4(mat).toArray()
}

/**
 * Analytically computes exact posed joint coordinates matching `js/human-mannequin.js`
 * (`createSkeletonRig` + `applyMannequinPose`) for any static pose (`standing`,
 * `apose`, `tpose`, `contrapposto`, `seated`) plus optional interactive `limbPose`
 * overrides. Shared by both `deriveCollisionRig` and `pattern/placement.js` so
 * sleeves, skirts, dresses, and trousers spawn coaxially around posed limbs.
 *
 * Convention: `side = +1` is `+X` (`arm1` / `leg1` / `_r`), `side = -1` is `-X` (`arm-1` / `leg-1` / `_l`).
 */
export function computeMannequinPoseJoints(dims, pose = 'standing', limbPose = null, { reground = true } = {}) {
  const { hipY, shoulderY, neckTopY, headH, span, shoulderHalf, hipR, armLen, upperR, H, female, kid } = dims
  const p = pose || 'standing'

  if (hasActiveLimbPose(limbPose)) {
    const upperArmLen = armLen * 0.48
    const forearmLen = armLen * 0.46
    const handLen = H * (kid ? 0.108 : (female ? 0.104 : 0.107))
    const wristR = Math.max(upperR * (female ? 0.50 : 0.53), handLen * 0.145)
    const hipPivotY = hipY - span * 0.04
    const hipPivotX = hipR * (female ? 0.45 : 0.47)
    const shoulderPivotY = shoulderY - span * 0.052
    const shoulderPivotX = shoulderHalf * 0.82
    const ankleY = Math.max(0.054, H * 0.047)
    const totalLegSpan = Math.max(0.25, hipPivotY - ankleY)
    const thighLen = totalLegSpan * 0.53
    const calfLen = totalLegSpan * 0.47
    const footLen = clamp(H * (kid ? 0.148 : (female ? 0.142 : 0.150)), 0.14, 0.29)
    const footW = footLen * (female ? 0.37 : 0.39)

    const restTg = computePoseTargetsForFK('standing', dims, true)
    const restMats = buildSkeletonWorldMatrices(dims, restTg)

    const tg = computePoseTargetsForFK(p, dims, reground && p !== 'seated')
    applyLimbPoseToTargets(tg, limbPose, dims, null, { reground: reground && p !== 'seated' })
    const mats = buildSkeletonWorldMatrices(dims, tg)

    const pelvisPos = matPt(mats.pelvis)
    const spinePos = matPt(mats.spine)
    const chestPos = matPt(mats.chest)
    const neckPos = matPt(mats.neck)
    const headPos = matPt(mats.head)
    const crownPos = matPt(mats.head, 0, headH * 0.48, 0)

    const arms = {
      1: {
        shoulder: matPt(mats.armL),
        elbow: matPt(mats.elbowL),
        wrist: matPt(mats.handL),
        handTip: matPt(mats.handL, 0, -handLen, 0),
        upperArmLen,
        forearmLen,
        wristR,
        handLen,
      },
      [-1]: {
        shoulder: matPt(mats.armR),
        elbow: matPt(mats.elbowR),
        wrist: matPt(mats.handR),
        handTip: matPt(mats.handR, 0, -handLen, 0),
        upperArmLen,
        forearmLen,
        wristR,
        handLen,
      },
    }

    const legs = {
      1: {
        hip: matPt(mats.legL),
        knee: matPt(mats.kneeL),
        ankle: matPt(mats.footL),
        heel: matPt(mats.footL, 0, -ankleY * 0.52, -footLen * 0.28),
        toe: matPt(mats.footL, 0, -ankleY * 0.62, footLen * 0.62),
        thighLen,
        calfLen,
        footLen,
        footW,
        hipPivotX,
      },
      [-1]: {
        hip: matPt(mats.legR),
        knee: matPt(mats.kneeR),
        ankle: matPt(mats.footR),
        heel: matPt(mats.footR, 0, -ankleY * 0.52, -footLen * 0.28),
        toe: matPt(mats.footR, 0, -ankleY * 0.62, footLen * 0.62),
        thighLen,
        calfLen,
        footLen,
        footW,
        hipPivotX,
      },
    }

    const relMat = (live, rest) => _pinDelta.multiplyMatrices(live, rest.clone().invert()).elements.slice()
    const pinTransforms = {
      chestMatrix: relMat(mats.chest, restMats.chest),
      pelvisMatrix: relMat(mats.pelvis, restMats.pelvis),
      forearmLMatrix: relMat(mats.elbowL, restMats.elbowL),
      forearmRMatrix: relMat(mats.elbowR, restMats.elbowR),
      upperArmLMatrix: relMat(mats.armL, restMats.armL),
      upperArmRMatrix: relMat(mats.armR, restMats.armR),
      splitY: hipY + span * 0.50,
      wristMinX: shoulderHalf * 0.80,
    }
    const pinOffset = [tg.pelvisX || 0, (dims ? tg.pelvisY : 0) - hipY, 0]

    return {
      pelvisPos,
      spinePos,
      chestPos,
      neckPos,
      headPos,
      crownPos,
      arms,
      legs,
      wristR,
      footW,
      hipPivotX,
      shoulderPivotX,
      shoulderPivotY,
      pinTransforms,
      pinOffset,
    }
  }

  const waistY = hipY + span * 0.44
  const chestBoneY = hipY + span * 0.68
  const neckBaseY = shoulderY + span * 0.02
  const headCenterY = neckTopY + headH * 0.50

  const shoulderPivotY = shoulderY - span * 0.052
  const shoulderPivotX = shoulderHalf * 0.82
  const upperArmLen = armLen * 0.48
  const forearmLen = armLen * 0.46
  const handLen = H * (kid ? 0.108 : (female ? 0.104 : 0.107))
  const wristR = Math.max(upperR * (female ? 0.50 : 0.53), handLen * 0.145)

  const hipPivotY = hipY - span * 0.04
  const hipPivotX = hipR * (female ? 0.45 : 0.47)
  const ankleY = Math.max(0.054, H * 0.047)
  const totalLegSpan = Math.max(0.25, hipPivotY - ankleY)
  const thighLen = totalLegSpan * 0.53
  const calfLen = totalLegSpan * 0.47
  const footLen = clamp(H * (kid ? 0.148 : (female ? 0.142 : 0.150)), 0.14, 0.29)
  const footW = footLen * (female ? 0.37 : 0.39)

  let pelvisRotZ = 0, spineRotZ = 0, chestRotZ = 0, headRotZ = 0
  const armCfg = {
    1: { z: 0.175, elbowX: -0.11 },
    [-1]: { z: -0.175, elbowX: -0.11 },
  }
  const legCfg = {
    1: { x: 0, z: 0, kneeX: 0 },
    [-1]: { x: 0, z: 0, kneeX: 0 },
  }

  if (p === 'apose') {
    armCfg[1] = { z: 0.45, elbowX: -0.06 }
    armCfg[-1] = { z: -0.45, elbowX: -0.06 }
  } else if (p === 'tpose') {
    const tz = Math.PI / 2 - 0.04
    armCfg[1] = { z: tz, elbowX: 0 }
    armCfg[-1] = { z: -tz, elbowX: 0 }
  } else if (p === 'contrapposto') {
    pelvisRotZ = -0.045
    spineRotZ = 0.035
    chestRotZ = 0.025
    headRotZ = -0.015
    armCfg[1] = { z: 0.14, elbowX: -0.16 }
    armCfg[-1] = { z: -0.08, elbowX: -0.09 }
    legCfg[1] = { x: -0.08, z: 0.06, kneeX: 0.16 }
    legCfg[-1] = { x: 0, z: 0.03, kneeX: 0 }
  } else if (p === 'seated') {
    armCfg[1] = { z: 0.09, elbowX: -0.22 }
    armCfg[-1] = { z: -0.09, elbowX: -0.22 }
    legCfg[1] = { x: -Math.PI / 2, z: 0, kneeX: Math.PI / 2 }
    legCfg[-1] = { x: -Math.PI / 2, z: 0, kneeX: Math.PI / 2 }
  } else if (p === 'editorial') {
    pelvisRotZ = -0.045
    spineRotZ = 0.035
    chestRotZ = 0.025
    headRotZ = -0.015
    armCfg[1] = { z: 0.165, elbowX: -0.24 }
    armCfg[-1] = { z: -0.145, elbowX: -0.18 }
    legCfg[1] = { x: -0.11, z: 0.045, kneeX: 0.21 }
    legCfg[-1] = { x: 0.02, z: 0.032, kneeX: 0.02 }
  } else if (p === 'showcase') {
    pelvisRotZ = -0.022
    spineRotZ = 0.018
    armCfg[1] = { z: 0.28, elbowX: -0.22 }
    armCfg[-1] = { z: -0.28, elbowX: -0.22 }
    legCfg[1] = { x: -0.04, z: 0.05, kneeX: 0.08 }
    legCfg[-1] = { x: 0, z: -0.05, kneeX: 0 }
  } else if (p === 'arms_up') {
    armCfg[1] = { z: 1.06, elbowX: -0.38 }
    armCfg[-1] = { z: -1.06, elbowX: -0.38 }
    legCfg[1] = { x: 0, z: 0.035, kneeX: 0 }
    legCfg[-1] = { x: 0, z: -0.035, kneeX: 0 }
  }

  const pelvisPos = [0, hipY, 0]
  const spineWorldZ = pelvisRotZ + spineRotZ
  const chestWorldZ = spineWorldZ + chestRotZ
  const headWorldZ = chestWorldZ + headRotZ

  const spinePos = add3(pelvisPos, rotZVec(0, waistY - hipY, 0, pelvisRotZ))
  const chestPos = add3(spinePos, rotZVec(0, chestBoneY - waistY, 0, spineWorldZ))
  const neckPos = add3(chestPos, rotZVec(0, neckBaseY - chestBoneY, 0, chestWorldZ))
  const headPos = add3(neckPos, rotZVec(0, headCenterY - neckBaseY, 0, chestWorldZ))
  const crownPos = add3(headPos, rotZVec(0, headH * 0.48, 0, headWorldZ))

  const arms = {}
  for (const side of [-1, 1]) {
    const shoulder = add3(chestPos, rotZVec(side * shoulderPivotX, shoulderPivotY - chestBoneY, 0, chestWorldZ))
    const totalArmZ = chestWorldZ + armCfg[side].z
    const upperVec = rotZVec(0, -upperArmLen, 0, totalArmZ)
    const elbow = add3(shoulder, upperVec)
    const foreLocal = rotXVec(0, -forearmLen, 0, armCfg[side].elbowX)
    const foreVec = rotZVec(foreLocal[0], foreLocal[1], foreLocal[2], totalArmZ)
    const wrist = add3(elbow, foreVec)
    const handLocal = rotXVec(0, -handLen, 0, armCfg[side].elbowX)
    const handVec = rotZVec(handLocal[0], handLocal[1], handLocal[2], totalArmZ)
    const handTip = add3(wrist, handVec)
    arms[side] = { shoulder, elbow, wrist, handTip, upperArmLen, forearmLen, wristR, handLen, totalArmZ, elbowX: armCfg[side].elbowX }
  }

  const legs = {}
  for (const side of [-1, 1]) {
    const hip = add3(pelvisPos, rotZVec(side * hipPivotX, hipPivotY - hipY, 0, pelvisRotZ))
    const legZ = pelvisRotZ + legCfg[side].z
    const legX = legCfg[side].x
    // Bone Euler order XYZ: local vector rotated by X then Z (when Y=0)
    const thighLocal = rotXVec(0, -thighLen, 0, legX)
    const thighVec = rotZVec(thighLocal[0], thighLocal[1], thighLocal[2], legZ)
    const knee = add3(hip, thighVec)

    const calfPitch = legX + legCfg[side].kneeX
    const calfLocal = rotXVec(0, -calfLen, 0, calfPitch)
    const calfVec = rotZVec(calfLocal[0], calfLocal[1], calfLocal[2], legZ)
    const ankle = add3(knee, calfVec)

    const heelLocal = rotXVec(0, -ankleY * 0.52, -footLen * 0.28, calfPitch)
    const toeLocal = rotXVec(0, -ankleY * 0.62, footLen * 0.62, calfPitch)
    const heel = add3(ankle, rotZVec(heelLocal[0], heelLocal[1], heelLocal[2], legZ))
    const toe = add3(ankle, rotZVec(toeLocal[0], toeLocal[1], toeLocal[2], legZ))
    legs[side] = { hip, knee, ankle, heel, toe, thighLen, calfLen, footLen, footW, hipPivotX }
  }

  return {
    pelvisPos,
    spinePos,
    chestPos,
    neckPos,
    headPos,
    crownPos,
    arms,
    legs,
    wristR,
    footW,
    hipPivotX,
    shoulderPivotX,
    shoulderPivotY,
  }
}

const _v = new THREE.Vector3()
function worldPos(bone, ox = 0, oy = 0, oz = 0) {
  return _v.set(ox, oy, oz).applyMatrix4(bone.matrixWorld).toArray()
}

/**
 * Extracts live world-space joint coordinates directly from a posed/animated
 * `js/human-mannequin.js` `limbs` rig (used by `Avatar.jsx` for both static
 * poses and real-time `walk` gait frames).
 */
export function extractPoseJointsFromLimbs(dims, limbs) {
  if (!limbs || !limbs.pelvis) return computeMannequinPoseJoints(dims, 'standing')
  const { headH, upperR, H, hipR, shoulderHalf, shoulderY, span, female, kid } = dims
  const handLen = H * (kid ? 0.108 : (female ? 0.104 : 0.107))
  const wristR = Math.max(upperR * (female ? 0.50 : 0.53), handLen * 0.145)
  const ankleY = Math.max(0.054, H * 0.047)
  const footLen = clamp(H * (kid ? 0.148 : (female ? 0.142 : 0.150)), 0.14, 0.29)
  const footW = footLen * (female ? 0.37 : 0.39)

  const pelvisPos = worldPos(limbs.pelvis)
  const spinePos = worldPos(limbs.spine)
  const chestPos = worldPos(limbs.chest)
  const neckPos = worldPos(limbs.neck)
  const headPos = worldPos(limbs.head)
  const crownPos = worldPos(limbs.head, 0, headH * 0.48, 0)

  const arms = {}
  for (const side of [-1, 1]) {
    const bArm = side > 0 ? limbs.arm1 : limbs['arm-1']
    const bElb = side > 0 ? limbs.elbow1 : limbs['elbow-1']
    const bHnd = side > 0 ? limbs.hand1 : limbs['hand-1']
    arms[side] = {
      shoulder: worldPos(bArm),
      elbow: worldPos(bElb),
      wrist: worldPos(bHnd),
      handTip: worldPos(bHnd, 0, -handLen, 0),
      wristR,
    }
  }

  const legs = {}
  for (const side of [-1, 1]) {
    const bLeg = side > 0 ? limbs.leg1 : limbs['leg-1']
    const bKne = side > 0 ? limbs.knee1 : limbs['knee-1']
    const bFot = side > 0 ? limbs.foot1 : limbs['foot-1']
    legs[side] = {
      hip: worldPos(bLeg),
      knee: worldPos(bKne),
      ankle: worldPos(bFot),
      heel: worldPos(bFot, 0, -ankleY * 0.52, -footLen * 0.28),
      toe: worldPos(bFot, 0, -ankleY * 0.62, footLen * 0.62),
      footW,
    }
  }

  return {
    pelvisPos,
    spinePos,
    chestPos,
    neckPos,
    headPos,
    crownPos,
    arms,
    legs,
    wristR,
    footW,
    hipPivotX: hipR * (female ? 0.45 : 0.47),
    shoulderPivotX: shoulderHalf * 0.82,
    shoulderPivotY: shoulderY - span * 0.052,
  }
}

export function deriveCollisionRig(dims, pose = 'standing', precomputedJoints = null) {
  const { hipY, shoulderY, span, headH, neckR, chestR, upperR, hipR, thighR, female, kid } = dims
  const zScale = female ? 0.72 : 0.78
  const primitives = []

  const joints = precomputedJoints || computeMannequinPoseJoints(dims, pose)
  const pelvDX = joints.pelvisPos[0]
  const pelvDY = joints.pelvisPos[1] - hipY
  const pelvDZ = joints.pelvisPos[2]
  const chestDX = joints.chestPos[0]
  const chestDZ = joints.chestPos[2]

  const extraRadiusAt = (y) => {
    // Only apply sagittal extraRadius above the lower hip basin (`hipY + span * 0.14`)
    // so posterior glute sculpt never bloats lateral `+-X` hip or `+Z` pubic radii
    // (`caps 14 & 15` + `bodyEnvelope` already cover the glute prominence in `-Z`).
    const sculpt = kid || y <= hipY + span * 0.14
      ? 0
      : (female ? femaleTorsoExtraRadius(y, dims, zScale) : maleTorsoExtraRadius(y, dims, zScale))
    // Account for male upper-chest latissimus V-taper (1.05x)
    const latMargin = (!female && !kid && y > hipY + span * 0.62) ? chestR * 0.05 : 0
    return sculpt + latMargin + SKIN_CLEARANCE
  }

  // 0..7 (8 primitives): Torso spine chain (kept at indices 0..7 for deriveMeshFitCollisionRig)
  const profile = torsoProfile(dims)
  for (let i = 0; i < profile.length - 1; i++) {
    const [rawR0, rawY0] = profile[i]
    const [r1, y1] = profile[i + 1]
    const y0 = i === 0 ? Math.max(rawY0, hipY - span * 0.088) : rawY0
    const r0 = i === 0 ? Math.min(rawR0, hipR * 0.50) : rawR0
    const f0 = clamp((y0 - hipY) / Math.max(span, 0.1), 0, 1)
    const f1 = clamp((y1 - hipY) / Math.max(span, 0.1), 0, 1)
    const x0 = pelvDX * (1 - f0) + chestDX * f0
    const x1 = pelvDX * (1 - f1) + chestDX * f1
    const z0 = pelvDZ * (1 - f0) + chestDZ * f0
    const z1 = pelvDZ * (1 - f1) + chestDZ * f1
    primitives.push({
      a: [x0, y0 + pelvDY, z0],
      b: [x1, y1 + pelvDY, z1],
      ra: r0 + extraRadiusAt(y0),
      rb: r1 + extraRadiusAt(y1),
      zScale,
    })
  }

  // 8: Neck
  primitives.push({
    a: [chestDX, shoulderY - span * 0.02 + pelvDY, chestDZ],
    b: joints.headPos,
    ra: neckR * 1.08 + SKIN_CLEARANCE,
    rb: neckR * 1.02 + SKIN_CLEARANCE,
    zScale: 1,
  })

  // 9: Head & Cranium (scaled proportionally with responsive headWidthScale)
  const baseHeadW = kid ? 0.82 : (female ? 0.78 : 0.81)
  const headWidthRatio = Math.max(1, (dims.headWidthScale || baseHeadW) / baseHeadW)
  const jawPos = lerp3(joints.neckPos, joints.headPos, 0.55)
  primitives.push({
    a: [jawPos[0], jawPos[1], jawPos[2] + headH * 0.02],
    b: joints.crownPos,
    ra: headH * 0.39 * headWidthRatio + SKIN_CLEARANCE,
    rb: headH * 0.44 * headWidthRatio + SKIN_CLEARANCE,
    zScale: 1,
  })

  // 10, 11: Left & Right sloped clavicle-to-acromion shoulder bridges
  const clavRa = upperR * 0.68 + SKIN_CLEARANCE
  const clavRb = upperR * 0.72 + SKIN_CLEARANCE
  const innerTopY = shoulderY + span * (kid ? 0.040 : 0.028) + pelvDY
  const outerTopY = shoulderY - span * 0.016 + pelvDY
  for (const side of [-1, 1]) {
    const innerClav = [
      joints.neckPos[0] + side * neckR * 0.72,
      innerTopY - clavRa + SKIN_CLEARANCE,
      joints.neckPos[2] + 0.004,
    ]
    const sh = joints.arms[side].shoulder
    const outerAcromion = [
      sh[0] + side * upperR * 0.14,
      outerTopY - clavRb + SKIN_CLEARANCE,
      sh[2],
    ]
    primitives.push({
      a: innerClav,
      b: outerAcromion,
      ra: clavRa,
      rb: clavRb,
      zScale: 1,
    })
  }

  // 12, 13: Bilateral anterior bust / pectoral sculpt lobes
  const bustY = hipY + span * (female ? 0.715 : 0.74) + pelvDY
  const bustX = chestR * (female ? 0.43 : 0.44)
  const bustR = chestR * (female ? (kid ? 0.36 : 0.46) : (kid ? 0.34 : 0.40)) + SKIN_CLEARANCE
  const bustZ = chestR * zScale * (female ? (kid ? 0.58 : 0.68) : 0.60) + chestDZ
  for (const side of [-1, 1]) {
    const c = [chestDX + side * bustX, bustY, bustZ]
    primitives.push({ a: c, b: c, ra: bustR, rb: bustR, zScale: 1 })
  }

  // 14, 15: Bilateral posterior gluteal lobes + 16: Compact pubic/perineal saddle
  const gluteY = hipY - span * 0.025 + pelvDY
  const gluteX = hipR * 0.38
  const gluteR = hipR * (female ? 0.44 : 0.42) + SKIN_CLEARANCE
  const gluteZ = -hipR * zScale * (female ? 0.39 : 0.36) + pelvDZ
  for (const side of [-1, 1]) {
    const g = [pelvDX + side * gluteX, gluteY, gluteZ]
    primitives.push({ a: g, b: g, ra: gluteR, rb: gluteR, zScale: 1 })
  }
  const pelvicSaddleY = hipY - span * (kid ? 0.098 : 0.110) + pelvDY
  const saddleR = Math.min(hipR * zScale * 0.45, span * 0.068) + SKIN_CLEARANCE
  primitives.push({
    a: [pelvDX - joints.hipPivotX * 0.68, pelvicSaddleY, pelvDZ],
    b: [pelvDX + joints.hipPivotX * 0.68, pelvicSaddleY, pelvDZ],
    ra: saddleR,
    rb: saddleR,
    zScale: 0.90,
  })

  // 17..22: Pose-exact Bilateral Upper Arms, Forearms & Hands
  for (const side of [-1, 1]) {
    const arm = joints.arms[side]
    // Upper arm (shoulder -> elbow): start below the deltoid apex so its top hemisphere
    // doesn't project 3-4 cm above the sloped clavicle shoulder bridge
    const ax = arm.elbow[0] - arm.shoulder[0]
    const ay = arm.elbow[1] - arm.shoulder[1]
    const az = arm.elbow[2] - arm.shoulder[2]
    const armSegLen = Math.hypot(ax, ay, az) || 1
    const upperArmStart = lerp3(arm.shoulder, arm.elbow, Math.min(0.35, (upperR * 0.44) / armSegLen))
    primitives.push({
      a: upperArmStart,
      b: arm.elbow,
      ra: upperR * 1.06 + SKIN_CLEARANCE,
      rb: upperR * 0.78 + SKIN_CLEARANCE,
      zScale: 1,
    })
    // Forearm (elbow -> wrist)
    primitives.push({
      a: arm.elbow,
      b: arm.wrist,
      ra: upperR * 0.80 + SKIN_CLEARANCE,
      rb: arm.wristR * 1.12 + SKIN_CLEARANCE,
      zScale: 1,
    })
    // Hand & fingers (wrist -> fingertips)
    primitives.push({
      a: arm.wrist,
      b: arm.handTip,
      ra: arm.wristR * 0.96 + SKIN_CLEARANCE,
      rb: arm.wristR * 0.96 + SKIN_CLEARANCE,
      zScale: 1,
    })
  }

  // 23..30: Pose-exact Bilateral Thighs, Upper Calves, Lower Shins & Feet
  const calfPeakScale = female ? 0.77 : (kid ? 0.73 : 0.80)
  const thighTopR = Math.min(thighR * 0.98, joints.hipPivotX * 0.96) + SKIN_CLEARANCE
  for (const side of [-1, 1]) {
    const leg = joints.legs[side]
    const calfBelly = lerp3(leg.knee, leg.ankle, 0.36)
    // Thigh (hip -> knee): keeps medial side inside its half-pelvis so X=0 doesn't overlap
    primitives.push({
      a: leg.hip,
      b: leg.knee,
      ra: thighTopR,
      rb: thighR * 0.70 + SKIN_CLEARANCE,
      zScale: 1,
    })
    // Upper calf (knee -> gastrocnemius belly)
    primitives.push({
      a: leg.knee,
      b: calfBelly,
      ra: thighR * 0.74 + SKIN_CLEARANCE,
      rb: thighR * (calfPeakScale + 0.05) + SKIN_CLEARANCE,
      zScale: 1,
    })
    // Lower calf / shin (gastrocnemius belly -> ankle)
    primitives.push({
      a: calfBelly,
      b: leg.ankle,
      ra: thighR * (calfPeakScale + 0.05) + SKIN_CLEARANCE,
      rb: thighR * 0.49 + SKIN_CLEARANCE,
      zScale: 1,
    })
    // Foot (heel -> toe)
    primitives.push({
      a: leg.heel,
      b: leg.toe,
      ra: leg.footW * 0.46 + SKIN_CLEARANCE,
      rb: leg.footW * 0.44 + SKIN_CLEARANCE,
      zScale: 1,
    })
  }

  return primitives
}

export function deriveCollisionRigFromLimbs(dims, limbs) {
  return deriveCollisionRig(dims, 'walk', extractPoseJointsFromLimbs(dims, limbs))
}

/**
 * Extracts posed arm & leg joint coordinates directly from a live or GLB-fitted
 * 31-capsule collision rig (`rig[17..30]`), preserving torso/head landmarks from `fallbackJoints`.
 */
export function extractPoseJointsFromCollisionRig(dims, rig, fallbackJoints = null, { unshiftY = 0 } = {}) {
  const base = fallbackJoints || computeMannequinPoseJoints(dims, 'standing')
  const cp = (pt) => (pt ? [pt[0], pt[1], pt[2]] : pt)
  const out = {
    ...base,
    pelvisPos: cp(base.pelvisPos),
    spinePos: cp(base.spinePos),
    chestPos: cp(base.chestPos),
    neckPos: cp(base.neckPos),
    headPos: cp(base.headPos),
    crownPos: cp(base.crownPos),
    arms: {
      [-1]: { ...base.arms[-1] },
      [1]: { ...base.arms[1] },
    },
    legs: {
      [-1]: { ...base.legs[-1] },
      [1]: { ...base.legs[1] },
    },
  }
  if (!Array.isArray(rig) || rig.length < 31) return out

  const subY = (pt) => [pt[0], pt[1] - unshiftY, pt[2]]
  for (const [side, idx] of [[-1, 17], [1, 20]]) {
    if (rig[idx]?.a && rig[idx + 1]?.a && rig[idx + 1]?.b && rig[idx + 2]?.b) {
      const shoulderRaw = rig[idx].jointShoulder || lerp3(rig[idx].a, rig[idx].b, -0.16)
      const shoulder = subY(shoulderRaw)
      const elbow = subY(rig[idx + 1].a)
      const wrist = subY(rig[idx + 1].b)
      const handTip = subY(rig[idx + 2].b)
      out.arms[side] = {
        ...out.arms[side],
        shoulder,
        elbow,
        wrist,
        handTip,
        upperArmLen: Math.hypot(elbow[0] - shoulder[0], elbow[1] - shoulder[1], elbow[2] - shoulder[2]) || out.arms[side].upperArmLen,
        forearmLen: Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1], wrist[2] - elbow[2]) || out.arms[side].forearmLen,
        handLen: Math.hypot(handTip[0] - wrist[0], handTip[1] - wrist[1], handTip[2] - wrist[2]) || out.arms[side].handLen,
      }
    }
  }

  for (const [side, idx] of [[-1, 23], [1, 27]]) {
    if (rig[idx]?.a && rig[idx + 1]?.a && rig[idx + 2]?.b && rig[idx + 3]?.a && rig[idx + 3]?.b) {
      const hip = subY(rig[idx].a)
      const knee = subY(rig[idx + 1].a)
      const ankle = subY(rig[idx + 2].b)
      const heel = subY(rig[idx + 3].a)
      const toe = subY(rig[idx + 3].b)
      out.legs[side] = {
        ...out.legs[side],
        hip,
        knee,
        ankle,
        heel,
        toe,
      }
    }
  }

  return out
}

/**
 * Projects a CPU 3D point `[x, y, z]` outside every primitive of `collisionRig`
 * (used to guarantee initial rest & pinned particles never start inside the body).
 */
export function projectPointOutsideCapsules(p, collisionRig, clearanceOffset = 0) {
  let px = p[0], py = p[1], pz = p[2]
  const effOff = clamp(clearanceOffset || 0, -0.0038, 0.0030)
  for (let pass = 0; pass < 24; pass++) {
    const sx = px, sy = py, sz = pz
    let totalPush = 0
    let hitCount = 0
    for (let i = 0; i < collisionRig.length; i++) {
      const cap = collisionRig[i]
      const abx = cap.b[0] - cap.a[0]
      const aby = cap.b[1] - cap.a[1]
      const abz = cap.b[2] - cap.a[2]
      const abLen2 = Math.max(abx * abx + aby * aby + abz * abz, 1e-8)
      const rawT = ((px - cap.a[0]) * abx + (py - cap.a[1]) * aby + (pz - cap.a[2]) * abz) / abLen2
      if ((i === 1 || i === 2) && rawT < -0.02) continue
      if ((i === 0 || i === 5 || i === 6) && rawT > 1.02) continue
      if (i === 7 && (rawT < -0.02 || rawT > 1.02)) continue
      const t = clamp(rawT, 0, 1)
      const cx = cap.a[0] + abx * t
      const cy = cap.a[1] + aby * t
      const cz = cap.a[2] + abz * t
      const ox = px - cx, oy = py - cy, oz = pz - cz
      const r = Math.max(0.006, (cap.ra + (cap.rb - cap.ra) * t) + effOff)
      if (i === 0 && oy < 0) {
        const yTerm = Math.abs(oy) * 5.5
        const rSlice = Math.sqrt(Math.max(0, r * r - yTerm * yTerm))
        const xzDist = Math.hypot(ox, oz / cap.zScale)
        if (xzDist < rSlice && rSlice > 1e-5) {
          const oldX = px, oldZ = pz
          if (xzDist > 1e-6) {
            const sc = rSlice / xzDist
            px = cx + ox * sc
            pz = cz + oz * sc
          } else {
            pz = cz + rSlice * cap.zScale
          }
          totalPush += Math.hypot(px - oldX, pz - oldZ)
          hitCount++
        }
        continue
      }
      const dist = Math.hypot(ox, oy, oz / cap.zScale)
      if (dist < r) {
        const oldX = px, oldY = py, oldZ = pz
        if (dist > 1e-6) {
          const scale = r / dist
          px = cx + ox * scale
          py = cy + oy * scale
          pz = cz + oz * scale
        } else {
          pz = cz + r * cap.zScale
        }
        totalPush += Math.hypot(px - oldX, py - oldY, pz - oldZ)
        hitCount++
      }
    }
    if (hitCount === 0 || totalPush < 1e-5) break
    const netDisp = Math.hypot(px - sx, py - sy, pz - sz)
    // Escape unstable saddle between opposing capsules (e.g. z ~ 0 armpit crease between torso & arm)
    if (hitCount >= 2 && netDisp < totalPush * 0.25 && totalPush > 1e-4) {
      pz += (pz >= 0 ? 1 : -1) * 0.008
    }
  }
  return [px, py, pz]
}

const SHOULDER_PIN_RADIUS = 0.044

export function deriveShoulderPinSegments(dims) {
  const { shoulderHalf, shoulderY, span, kid } = dims
  return [-1, 1].map((side) => ([
    [side * shoulderHalf * 0.30, shoulderY + span * (kid ? 0.122 : 0.114), 0],
    [side * shoulderHalf * 0.92, shoulderY + span * (kid ? 0.048 : 0.040), 0],
  ]))
}

function distToSegment(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2]
  const abLen2 = abx * abx + aby * aby + abz * abz
  const t = abLen2 > 1e-10
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / abLen2))
    : 0
  const cx = a[0] + abx * t, cy = a[1] + aby * t, cz = a[2] + abz * t
  return Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz)
}

export function deriveShoulderPinMask(simRestPositions, simParticleCount, dims) {
  const segments = deriveShoulderPinSegments(dims)
  const mask = new Uint8Array(simParticleCount)
  for (let i = 0; i < simParticleCount; i++) {
    const p = [simRestPositions[i * 3], simRestPositions[i * 3 + 1], simRestPositions[i * 3 + 2] * 0.42]
    for (const [a, b] of segments) {
      if (distToSegment(p, a, b) < SHOULDER_PIN_RADIUS) { mask[i] = 1; break }
    }
  }
  return mask
}

const WAISTBAND_HEIGHT_TOLERANCE = 0.045
const WAISTBAND_RADIAL_TOLERANCE = 0.055

export function deriveWaistbandPinRing(dims) {
  const { hipY, span, waistR, female } = dims
  return { y: hipY + span * 0.44, r: waistR, zScale: female ? 0.72 : 0.78 }
}

export function deriveWaistbandPinMask(simRestPositions, simParticleCount, dims) {
  const { y: waistY, r: waistR, zScale } = deriveWaistbandPinRing(dims)
  const mask = new Uint8Array(simParticleCount)
  for (let i = 0; i < simParticleCount; i++) {
    const px = simRestPositions[i * 3], py = simRestPositions[i * 3 + 1], pz = simRestPositions[i * 3 + 2]
    if (Math.abs(py - waistY) > WAISTBAND_HEIGHT_TOLERANCE) continue
    const pr = Math.hypot(px, pz / zScale)
    if (Math.abs(pr - waistR) < WAISTBAND_RADIAL_TOLERANCE) mask[i] = 1
  }
  return mask
}

const WAIST_OR_HEM_ATTACH_ROLES = new Set([
  'attachWaist', 'attachWaistBack', 'attachHem', 'attachHemBand',
  'goreFront', 'goreBack', 'goreSideLeft', 'goreSideRight',
])

const BODY_OR_BUST_ATTACH_ROLES = new Set([
  'attachBody', 'attachBodyBack', 'attachBust', 'attachUnderbust', 'attachWrist',
])

const NECK_OR_STRAP_ATTACH_ROLES = new Set([
  'attachNeck', 'attachStrap',
])

const LOWER_BODY_WAIST_PIN_ROLES = new Set([
  'hipPanelFront', 'hipPanelBack',
  'legFront', 'legBack',
  'goreFront', 'goreBack', 'goreSideLeft', 'goreSideRight',
  'attachWaist', 'attachWaistBack',
])

export function deriveGarmentPinMask(cloth, triangulatedPieces = [], dims) {
  const { simParticleCount, simRestPositions, renderTriangles, renderVertexToSimParticle, pieceOffset } = cloth
  const shoulderMask = deriveShoulderPinMask(simRestPositions, simParticleCount, dims)
  const waistbandMask = deriveWaistbandPinMask(simRestPositions, simParticleCount, dims)
  const mask = new Uint8Array(simParticleCount)
  const sleeveSimParticles = new Uint8Array(simParticleCount)

  // Apply shoulder pins only to torso/bodice/strap pieces (never freezing interior
  // vertices of `sleeve` caps in mid-air; sewn sleeves hang naturally from their
  // welded armhole seams while unsewn sleeve components fall back to Stage 3).
  if (Array.isArray(triangulatedPieces) && triangulatedPieces.length > 0 && pieceOffset && renderVertexToSimParticle) {
    for (const tp of triangulatedPieces) {
      if (tp.role !== 'sleeve') continue
      const sOff = pieceOffset[tp.pieceId]
      const sPts = tp.positions2D
      if (sOff == null || !sPts || sPts.length === 0) continue
      let sMinY = Infinity
      for (const [, sy] of sPts) if (sy < sMinY) sMinY = sy
      for (let localIdx = 0; localIdx < sPts.length; localIdx++) {
        if (sPts[localIdx][1] > sMinY + 1.8) {
          sleeveSimParticles[renderVertexToSimParticle[sOff + localIdx]] = 1
        }
      }
    }
    const hasUnsewnCollar = triangulatedPieces.some(
      (p) => p.role === 'attachNeck'
        && !p.placementHint?.hasNeckSeams
        && ['collar', 'collar-stand', 'collar-band', 'undercollar'].includes(p.placementHint?.neckKind),
    )
    for (const tp of triangulatedPieces) {
      if (tp.role === 'sleeve') continue
      const offset = pieceOffset[tp.pieceId]
      const pts = tp.positions2D
      if (offset == null || !pts) continue
      const isTorsoPanel = tp.role === 'frontPanel' || tp.role === 'backPanel'
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
      if (isTorsoPanel) {
        for (const [x, y] of pts) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
      const shoulderCutY = isTorsoPanel
        ? minY + Math.min(6.6, Math.max(3.2, (maxY - minY) * 0.12))
        : Infinity
      let neckBins = null
      let cxP = 0
      let spanXP = 1
      if (isTorsoPanel && hasUnsewnCollar) {
        const splitP = tp.placementHint?.splitSide || 0
        cxP = splitP > 0 ? minX : (splitP < 0 ? maxX : (minX < -1e-2 && maxX > 1e-2 ? 0 : 0.5 * (minX + maxX)))
        spanXP = Math.max(1e-4, splitP ? (maxX - minX) : Math.max(Math.abs(minX - cxP), Math.abs(maxX - cxP)))
        neckBins = new Float32Array(16).fill(Infinity)
        for (const [x, y] of pts) {
          const b = Math.min(15, Math.max(0, Math.floor((Math.abs(x - cxP) / spanXP) * 15)))
          if (y < neckBins[b]) neckBins[b] = y
        }
        for (let pass = 0; pass < 3; pass++) {
          for (let b = 0; b < 16; b++) {
            if (!Number.isFinite(neckBins[b])) {
              const prev = b > 0 && Number.isFinite(neckBins[b - 1]) ? neckBins[b - 1] : Infinity
              const next = b < 15 && Number.isFinite(neckBins[b + 1]) ? neckBins[b + 1] : Infinity
              if (Number.isFinite(prev) && Number.isFinite(next)) neckBins[b] = 0.5 * (prev + next)
              else if (Number.isFinite(prev)) neckBins[b] = prev
              else if (Number.isFinite(next)) neckBins[b] = next
            }
          }
        }
      }
      for (let localIdx = 0; localIdx < pts.length; localIdx++) {
        const sp = renderVertexToSimParticle[offset + localIdx]
        const [px, py] = pts[localIdx]
        if (neckBins && !sleeveSimParticles[sp]) {
          const absX = Math.abs(px - cxP)
          if (absX <= Math.max(10.5, spanXP * 0.48)) {
            const bF = Math.min(15, Math.max(0, (absX / spanXP) * 15))
            const b0 = Math.floor(bF), b1 = Math.min(15, b0 + 1)
            const colTopY = neckBins[b0] * (1 - (bF - b0)) + neckBins[b1] * (bF - b0)
            if (colTopY <= minY + 14.0 && py <= colTopY + 1.8) mask[sp] = 1
          }
        }
        if (isTorsoPanel && py > shoulderCutY) continue
        if (shoulderMask[sp] && !sleeveSimParticles[sp]) mask[sp] = 1
      }
    }
  } else {
    for (let i = 0; i < simParticleCount; i++) {
      if (shoulderMask[i]) mask[i] = 1
    }
  }

  // Only apply waistband ring pins to lower-body/waist roles (skirts, trousers,
  // gores, waistbands) so full-length dresses, shirts, and sleeves hang freely
  // from the shoulders without being pinched at the waist or inner elbows.
  // Restrict pins to each piece's 2D top waist edge so low-rise child trousers
  // never pin mid-rise fly or crotch vertices open. Briefs/trunks sewn to a
  // waist elastic defer their rim pin to that waist elastic band.
  if (Array.isArray(triangulatedPieces) && triangulatedPieces.length > 0 && pieceOffset && renderVertexToSimParticle) {
    const pinTopTacks = (pts, offset, cutY, groupCode = 2) => {
      const bestBySector = new Array(6).fill(-1)
      const bestDist = new Float64Array(6).fill(Infinity)
      for (let localIdx = 0; localIdx < pts.length; localIdx++) {
        if (pts[localIdx][1] > cutY) continue
        const sp = renderVertexToSimParticle[offset + localIdx]
        const px = simRestPositions[sp * 3]
        const pz = simRestPositions[sp * 3 + 2]
        const ang = Math.atan2(px, pz) + Math.PI
        const sec = Math.max(0, Math.min(5, Math.floor((ang / (Math.PI * 2)) * 6)))
        const centerAng = ((sec + 0.5) / 6) * (Math.PI * 2)
        const dAng = Math.abs(ang - centerAng)
        if (dAng < bestDist[sec]) {
          bestDist[sec] = dAng
          bestBySector[sec] = sp
        }
      }
      let count = 0
      for (let s = 0; s < 6; s++) {
        if (bestBySector[s] >= 0) {
          mask[bestBySector[s]] = groupCode
          count++
        }
      }
      if (count < 3) {
        for (let localIdx = 0; localIdx < pts.length; localIdx++) {
          if (pts[localIdx][1] <= cutY) mask[renderVertexToSimParticle[offset + localIdx]] = groupCode
        }
      }
    }

    for (const tp of triangulatedPieces) {
      if (!LOWER_BODY_WAIST_PIN_ROLES.has(tp.role)) continue
      if (tp.placementHint?.sewnToBodiceWaist) continue
      if (tp.placementHint?.isBrief && tp.placementHint?.sewnWaistElastic) continue
      const offset = pieceOffset[tp.pieceId]
      const pts = tp.positions2D
      if (offset == null || !pts || pts.length === 0) continue
      let minY = Infinity
      for (const [, y] of pts) if (y < minY) minY = y
      if (tp.placementHint?.isBrief) {
        pinTopTacks(pts, offset, minY + 1.5, 2)
        continue
      }
      const isTrouserOrSkirtPanel = tp.role === 'legFront' || tp.role === 'legBack' || tp.role === 'hipPanelFront' || tp.role === 'hipPanelBack' || tp.role.startsWith('gore')
      const topCutY = minY + (isTrouserOrSkirtPanel ? 1.8 : 2.8)
      for (let localIdx = 0; localIdx < pts.length; localIdx++) {
        if (isTrouserOrSkirtPanel && pts[localIdx][1] > topCutY) continue
        const sp = renderVertexToSimParticle[offset + localIdx]
        if (waistbandMask[sp]) mask[sp] = 2
      }
    }
  } else {
    for (let i = 0; i < simParticleCount; i++) {
      if (waistbandMask[i]) mask[i] = 2
    }
  }

  // Stage 2: Pin attachment bands for unsewn accessory/overlay roles so
  // collars, pockets, cuffs, waistbands, tiers, gores, and facings stay
  // stitched to their anatomical placement instead of falling or flapping.
  if (Array.isArray(triangulatedPieces) && pieceOffset && renderVertexToSimParticle) {
    for (const tp of triangulatedPieces) {
      const offset = pieceOffset[tp.pieceId]
      const pts = tp.positions2D
      if (offset == null || !pts || pts.length === 0) continue
      if (tp.placementHint?.sewnLegElastic) continue
      if (tp.placementHint?.sewnToBodiceWaist) continue
      const { role } = tp
      if (tp.placementHint?.sewnBriefWaist) {
        let minY = Infinity
        for (const [, y] of pts) if (y < minY) minY = y
        const bestBySector = new Array(6).fill(-1)
        const bestDist = new Float64Array(6).fill(Infinity)
        for (let localIdx = 0; localIdx < pts.length; localIdx++) {
          if (pts[localIdx][1] > minY + 0.7) continue
          const sp = renderVertexToSimParticle[offset + localIdx]
          const ang = Math.atan2(simRestPositions[sp * 3], simRestPositions[sp * 3 + 2]) + Math.PI
          const sec = Math.max(0, Math.min(5, Math.floor((ang / (Math.PI * 2)) * 6)))
          const centerAng = ((sec + 0.5) / 6) * (Math.PI * 2)
          const dAng = Math.abs(ang - centerAng)
          if (dAng < bestDist[sec]) {
            bestDist[sec] = dAng
            bestBySector[sec] = sp
          }
        }
        let tackCount = 0
        for (let s = 0; s < 6; s++) {
          if (bestBySector[s] >= 0) {
            mask[bestBySector[s]] = 2
            tackCount++
          }
        }
        if (tackCount < 3) {
          for (let localIdx = 0; localIdx < pts.length; localIdx++) {
            if (pts[localIdx][1] <= minY + 0.7) mask[renderVertexToSimParticle[offset + localIdx]] = 2
          }
        }
        continue
      }
      if (role === 'attachCrotch') {
        if (tp.placementHint?.sewnCrotchGusset) continue
        let minY = Infinity, maxY = -Infinity
        for (const [, y] of pts) { if (y < minY) minY = y; if (y > maxY) maxY = y }
        for (let localIdx = 0; localIdx < pts.length; localIdx++) {
          const yCm = pts[localIdx][1]
          if (yCm <= minY + 1.8 || yCm >= maxY - 1.8) {
            mask[renderVertexToSimParticle[offset + localIdx]] = 2
          }
        }
        continue
      }
      if (role === 'frontPanel' && tp.placementHint?.splitSide) {
        let fMinX = Infinity, fMaxX = -Infinity, fMinY = Infinity, fMaxY = -Infinity
        for (const [x, y] of pts) {
          if (x < fMinX) fMinX = x; if (x > fMaxX) fMaxX = x
          if (y < fMinY) fMinY = y; if (y > fMaxY) fMaxY = y
        }
        if (fMaxY - fMinY <= 46) {
          const cfMinY = fMinY + (fMaxY - fMinY) * 0.42
          for (let localIdx = 0; localIdx < pts.length; localIdx++) {
            const [xCm, yCm] = pts[localIdx]
            if (yCm < cfMinY) continue
            const isCFCorner = tp.placementHint.splitSide > 0 ? xCm <= fMinX + 3.5 : xCm >= fMaxX - 3.5
            if (isCFCorner) mask[renderVertexToSimParticle[offset + localIdx]] = 1
          }
        } else if (!tp.placementHint?.isLooseGarment && (tp.placementHint?.isStructuredOuter || tp.placementHint?.isOuterGarment || fMaxY - fMinY <= 92)) {
          const H = fMaxY - fMinY
          const btnMinY = fMinY + H * 0.44
          const btnMaxY = fMinY + H * 0.62
          for (let localIdx = 0; localIdx < pts.length; localIdx++) {
            const [xCm, yCm] = pts[localIdx]
            if (yCm < btnMinY || yCm > btnMaxY) continue
            const isCFCorner = tp.placementHint.splitSide > 0 ? xCm <= fMinX + 2.8 : xCm >= fMaxX - 2.8
            if (isCFCorner) mask[renderVertexToSimParticle[offset + localIdx]] = 1
          }
        }
        continue
      }
      if (
        !NECK_OR_STRAP_ATTACH_ROLES.has(role) &&
        !BODY_OR_BUST_ATTACH_ROLES.has(role) &&
        !WAIST_OR_HEM_ATTACH_ROLES.has(role)
      ) continue

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
      for (const [x, y] of pts) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      const widthCm = Math.max(1e-6, maxX - minX)
      const heightCm = Math.max(1e-6, maxY - minY)

      if ((role === 'attachBust' || role === 'attachUnderbust') && (tp.placementHint?.sewnCupBra || tp.placementHint?.sewnSportBand || heightCm <= 24)) {
        if (tp.placementHint?.sewnCupBra) {
          if (role === 'attachUnderbust' && tp.placementHint?.pinTopForStrapless) {
            for (let localIdx = 0; localIdx < pts.length; localIdx++) {
              if (pts[localIdx][1] <= minY + 1.0) {
                mask[renderVertexToSimParticle[offset + localIdx]] = 1
              }
            }
          }
          continue
        }
        if (role === 'attachUnderbust' && tp.placementHint?.sewnSportBand) {
          continue
        }
        for (let localIdx = 0; localIdx < pts.length; localIdx++) {
          mask[renderVertexToSimParticle[offset + localIdx]] = 1
        }
        continue
      }

      let cuffSide = 0
      if (role === 'attachWrist') {
        const pid = String(tp.pieceId || tp.id || '')
        const sideHint = tp.placementHint?.side
        if (sideHint) {
          cuffSide = sideHint > 0 ? 1 : -1
        } else if (pid.endsWith('L') || pid.endsWith('_l')) {
          cuffSide = -1
        } else if (pid.endsWith('R') || pid.endsWith('_r')) {
          cuffSide = 1
        } else {
          let sumX = 0
          for (let k = 0; k < pts.length; k++) {
            sumX += simRestPositions[renderVertexToSimParticle[offset + k] * 3]
          }
          cuffSide = (sumX / pts.length) >= 0 ? 1 : -1
        }
      }

      for (let localIdx = 0; localIdx < pts.length; localIdx++) {
        const [xCm, yCm] = pts[localIdx]
        const sp = renderVertexToSimParticle[offset + localIdx]
        if (NECK_OR_STRAP_ATTACH_ROLES.has(role)) {
          if (role === 'attachStrap' && tp.placementHint?.sewnCupBra) {
            const uStrap = (yCm - minY) / heightCm
            if (uStrap >= 0.42 && uStrap <= 0.58) mask[sp] = 1
            continue
          }
          const nk = tp.placementHint?.neckKind || ''
          if (nk === 'collar-stand' || nk === 'collar-band') {
            if (
              yCm <= minY + Math.max(2.05, heightCm * 0.48) ||
              yCm >= maxY - Math.max(2.05, heightCm * 0.48)
            ) mask[sp] = 1
          } else if (nk === 'collar' || nk === 'undercollar') {
            if (tp.placementHint?.hasNeckSeams) {
              const isCrest = yCm <= minY + Math.max(1.8, heightCm * 0.42)
              const isPointTip = yCm >= maxY - 1.6 && (xCm <= minX + widthCm * 0.14 || xCm >= maxX - widthCm * 0.14)
              if (isCrest || isPointTip) mask[sp] = 1
            } else if (tp.placementHint?.isUnfoldedShawlCollar || heightCm > widthCm * 1.25) {
              if (
                Math.abs(xCm) <= Math.max(2.5, widthCm * 0.30) ||
                yCm <= minY + Math.max(2.8, heightCm * 0.45) ||
                yCm >= maxY - Math.max(2.5, heightCm * 0.22)
              ) mask[sp] = 1
            } else {
              const cxCol = 0.5 * (minX + maxX)
              const isCrest = yCm <= minY + Math.max(2.2, heightCm * 0.50)
              const isFrontWing = Math.abs(xCm - cxCol) >= widthCm * 0.36
              if (isCrest || isFrontWing) mask[sp] = 1
            }
          } else if (nk === 'lapel-facing' || nk === 'placket-facing' || nk === 'epaulette') {
            if (nk === 'epaulette') {
              if (
                yCm <= minY + Math.max(1.4, heightCm * 0.35) ||
                xCm <= minX + Math.max(1.4, widthCm * 0.25) ||
                xCm >= maxX - Math.max(1.4, widthCm * 0.25)
              ) mask[sp] = 1
            } else if (
              yCm <= minY + Math.max(2.6, heightCm * 0.24) ||
              yCm >= maxY - Math.max(2.2, heightCm * 0.20) ||
              xCm <= minX + Math.max(2.0, widthCm * 0.20) ||
              xCm >= maxX - Math.max(2.0, widthCm * 0.20)
            ) mask[sp] = 1
          } else {
            const topBand = yCm <= minY + Math.max(2.0, heightCm * 0.25)
            const isPlacketOrFacing = widthCm <= 16 || heightCm / widthCm >= 2.2
            const compactStitch = (heightCm <= 18 || isPlacketOrFacing) && (
              yCm >= maxY - Math.max(1.6, heightCm * 0.16) ||
              xCm <= minX + Math.max(1.6, widthCm * 0.18) ||
              xCm >= maxX - Math.max(1.6, widthCm * 0.18)
            )
            if (topBand || compactStitch) mask[sp] = 1
          }
        } else if (BODY_OR_BUST_ATTACH_ROLES.has(role)) {
          if (role === 'attachWrist') {
            const topRim = yCm <= minY + Math.max(1.4, heightCm * 0.22)
            const botRim = heightCm <= 12 && yCm >= maxY - Math.max(1.4, heightCm * 0.22)
            if (topRim || botRim) {
              const onUpperArm = Boolean(tp.placementHint?.sleeveLengthCm && tp.placementHint.sleeveLengthCm < 0.78 * (dims.armLen ? dims.armLen * 100 : 60))
              mask[sp] = onUpperArm ? (cuffSide > 0 ? 5 : 6) : (cuffSide > 0 ? 3 : 4)
            }
          } else {
            const topBand = yCm <= minY + Math.max(2.0, heightCm * 0.22)
            const compactStitch = heightCm <= 28 && (
              yCm >= maxY - Math.max(1.8, heightCm * 0.20) ||
              xCm <= minX + Math.max(1.8, widthCm * 0.14) ||
              xCm >= maxX - Math.max(1.8, widthCm * 0.14)
            )
            if (topBand || compactStitch) mask[sp] = 1
          }
        } else if (WAIST_OR_HEM_ATTACH_ROLES.has(role)) {
          const isBeltRole = tp.placementHint?.schemaRole === 'belt' || tp.placementHint?.isBeltTrim
          if (isBeltRole && (role === 'attachWaist' || role === 'attachWaistBack')) {
            const topRim = yCm <= minY + Math.max(1.6, heightCm * 0.30)
            const botRim = heightCm <= 12 && yCm >= maxY - Math.max(1.6, heightCm * 0.30)
            if (topRim || botRim) mask[sp] = 2
          } else {
            const topBand = yCm <= minY + Math.max(2.0, heightCm * 0.16)
            const narrowBand = heightCm <= 12 && yCm >= maxY - Math.max(1.6, heightCm * 0.22)
            if (topBand || narrowBand) mask[sp] = 2
          }
        }
      }
    }
  }

  // Stage 3: Connected-component safeguard — ensure every disconnected mesh
  // component has broad horizontal support along its top edge rather than
  // 0 pins (free-falling to the floor) or 1 corner pin (dangling like a ribbon).
  if (renderTriangles && renderVertexToSimParticle && simParticleCount > 0) {
    const parent = new Int32Array(simParticleCount)
    for (let i = 0; i < simParticleCount; i++) parent[i] = i
    const find = (x) => {
      let r = x
      while (parent[r] !== r) r = parent[r]
      let c = x
      while (c !== r) { const nxt = parent[c]; parent[c] = r; c = nxt }
      return r
    }
    const union = (a, b) => {
      const ra = find(a), rb = find(b)
      if (ra !== rb) parent[ra] = rb
    }
    for (let t = 0; t < renderTriangles.length; t += 3) {
      const a = renderVertexToSimParticle[renderTriangles[t]]
      const b = renderVertexToSimParticle[renderTriangles[t + 1]]
      const c = renderVertexToSimParticle[renderTriangles[t + 2]]
      union(a, b)
      union(b, c)
    }

    const components = new Map()
    for (let i = 0; i < simParticleCount; i++) {
      const r = find(i)
      let list = components.get(r)
      if (!list) { list = []; components.set(r, list) }
      list.push(i)
    }

    for (const comp of components.values()) {
      const hasNonSleeve = comp.some((sp) => !sleeveSimParticles[sp])
      let minY = Infinity, maxY = -Infinity
      for (const sp of comp) {
        if (hasNonSleeve && sleeveSimParticles[sp]) continue
        const py = simRestPositions[sp * 3 + 1]
        if (py < minY) minY = py
        if (py > maxY) maxY = py
      }
      const spanY = Math.max(0, maxY - minY)
      const topProbeY = maxY - Math.max(0.03, spanY * 0.18)
      let topMinX = Infinity, topMaxX = -Infinity
      let pinnedCount = 0, pinnedMinX = Infinity, pinnedMaxX = -Infinity
      for (const sp of comp) {
        if (hasNonSleeve && sleeveSimParticles[sp]) continue
        const px = simRestPositions[sp * 3]
        const py = simRestPositions[sp * 3 + 1]
        if (py >= topProbeY) {
          if (px < topMinX) topMinX = px
          if (px > topMaxX) topMaxX = px
        }
        if (mask[sp]) {
          pinnedCount++
          if (px < pinnedMinX) pinnedMinX = px
          if (px > pinnedMaxX) pinnedMaxX = px
        }
      }
      const topSpanX = Math.max(0, topMaxX - topMinX)
      const pinnedSpanX = pinnedCount > 1 ? (pinnedMaxX - pinnedMinX) : 0
      if (hasNonSleeve && pinnedCount >= 6 && pinnedSpanX >= Math.min(topSpanX * 0.35, (dims?.shoulderHalf ?? 0.18) * 0.85)) {
        continue
      }
      if (pinnedCount < 3 || (topSpanX > 0.04 && pinnedSpanX < topSpanX * 0.35)) {
        const pinBandY = maxY - Math.max(0.025, spanY * 0.14)
        const waistSplitY = (dims?.hipY ?? 0.85) + (dims?.span ?? 0.36) * 0.48
        const wristThresholdX = Math.max(0.18, (dims?.shoulderHalf ?? 0.18) + (dims?.upperR ?? 0.04) * 1.1)
        for (const sp of comp) {
          if (hasNonSleeve && sleeveSimParticles[sp]) continue
          const sy = simRestPositions[sp * 3 + 1]
          if (sy >= pinBandY) {
            const sx = simRestPositions[sp * 3]
            if (sy < waistSplitY && Math.abs(sx) > wristThresholdX) {
              mask[sp] = sx >= 0 ? 3 : 4
            } else {
              mask[sp] = sy < waistSplitY ? 2 : 1
            }
          }
        }
      }
    }
  }

  return mask
}

