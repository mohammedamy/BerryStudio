import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { applyMannequinPose, applyNaturalHumanMotion, buildHumanMannequin, evaluateCatwalkChoreography } from '../../../js/human-mannequin.js'
import { hasActiveLimbPose } from '../../../js/mannequin-limb-pose.js'
import { buildBodyEnvelopeTexture, computeEnvelopeFramesFromLimbs } from './bodyEnvelope'
import { deriveCollisionRigFromLimbs } from './collisionRig'

// Unified lifelike procedural human avatar shared with the production app's
// 3D Preview (`js/human-mannequin.js`). Replaces the earlier multi-piece
// torso + deltoid spheres + neck capsule + head/jaw spheres + 5-capsule hand
// + 3-sphere foot construction with a single continuous, watertight,
// 2-manifold sculpted human body mesh (`standing`, `apose`, `tpose`,
// `contrapposto`, `seated`, plus live animated `walk`) alongside exact
// mesh-derived GPU cloth collision.
function categoryOf(female, kid) {
  if (female) return kid ? 'girls' : 'women'
  return kid ? 'boys' : 'men'
}

const _chestPinMat = new THREE.Matrix4()
const _pelvisPinMat = new THREE.Matrix4()
const _forearmLPinMat = new THREE.Matrix4()
const _forearmRPinMat = new THREE.Matrix4()

function computeLivePinTransforms(mannequin) {
  if (!mannequin.restChestInv || !mannequin.restPelvisInv || !mannequin.limbs?.chest || !mannequin.limbs?.pelvis) {
    return null
  }
  _chestPinMat.multiplyMatrices(mannequin.limbs.chest.matrixWorld, mannequin.restChestInv)
  _pelvisPinMat.multiplyMatrices(mannequin.limbs.pelvis.matrixWorld, mannequin.restPelvisInv)
  if (mannequin.restForearmLInv && mannequin.limbs?.elbow1) {
    _forearmLPinMat.multiplyMatrices(mannequin.limbs.elbow1.matrixWorld, mannequin.restForearmLInv)
  } else {
    _forearmLPinMat.copy(_chestPinMat)
  }
  if (mannequin.restForearmRInv && mannequin.limbs?.['elbow-1']) {
    _forearmRPinMat.multiplyMatrices(mannequin.limbs['elbow-1'].matrixWorld, mannequin.restForearmRInv)
  } else {
    _forearmRPinMat.copy(_chestPinMat)
  }
  return {
    chestMatrix: _chestPinMat.elements.slice(),
    pelvisMatrix: _pelvisPinMat.elements.slice(),
    forearmLMatrix: _forearmLPinMat.elements.slice(),
    forearmRMatrix: _forearmRPinMat.elements.slice(),
    splitY: mannequin.dims.hipY + mannequin.dims.span * 0.50,
    wristMinX: mannequin.dims.shoulderHalf * 0.80,
  }
}

function applyLivePoseToMannequin(mannequin, pose, limbPose) {
  const parent = mannequin.group.parent
  mannequin.group.matrixWorld.identity()
  applyMannequinPose(mannequin.limbs, pose || 'standing', mannequin.dims, limbPose)
  mannequin.limbs.pelvis.updateMatrixWorld(true)
  const liveRig = deriveCollisionRigFromLimbs(mannequin.dims, mannequin.limbs)
  const liveFrames = computeEnvelopeFramesFromLimbs(mannequin.limbs, mannequin.dims, mannequin.landmarks)
  const pinTransforms = computeLivePinTransforms(mannequin)
  if (parent) mannequin.group.updateMatrixWorld(true)
  mannequin.skeleton?.update()
  return {
    collisionRig: liveRig,
    bodyEnvelope: mannequin.bodyEnvelope,
    envelopeFrames: liveFrames,
    pinOffset: [mannequin.limbs.pelvis.position.x || 0, mannequin.limbs.pelvis.position.y - mannequin.dims.hipY, 0],
    pinTransforms,
    limbPoseActive: true,
  }
}

function disposeGroup(group) {
  if (!group) return
  const mats = new Set()
  group.traverse((obj) => {
    if (!obj.isMesh) return
    if (obj.geometry) obj.geometry.dispose()
    if (Array.isArray(obj.material)) obj.material.forEach((m) => m && mats.add(m))
    else if (obj.material) mats.add(obj.material)
  })
  mats.forEach((m) => m.dispose())
}

export default function Avatar({
  dims,
  skinColor = '#dca98e',
  hairColor = null,
  hairStyle = null,
  hairType = 'straight',
  hairLength = 'natural',
  hairHighlight = 'none',
  headwear = 'none',
  headwearColor = null,
  headwearFabric = null,
  headwearLength = null,
  undercapColor = null,
  niqabEyeScreen = null,
  pose = 'standing',
  limbPose = null,
  paused = false,
  bodyColliderRef = null,
}) {
  const category = categoryOf(dims.female, dims.kid)
  const walkTimeRef = useRef(0)
  const isAnimated = pose === 'walk' || pose === 'catwalk'
  const hasLimbOverrides = hasActiveLimbPose(limbPose)
  const useLiveRig = isAnimated || hasLimbOverrides
  const restPoseForMemo = useLiveRig ? 'standing' : pose

  const mannequin = useMemo(() => {
    let bodyEnvelope = null
    let collisionRig = null
    let envelopeFrames = null

    const built = buildHumanMannequin(THREE, category, dims, {
      skinColor,
      hairColor,
      hairStyle,
      hairType,
      hairLength,
      hairHighlight,
      headwear,
      headwearColor,
      headwearFabric,
      headwearLength,
      undercapColor,
      niqabEyeScreen,
      morph: dims.morph || null,
      pose: restPoseForMemo,
      bakeStatic: !useLiveRig,
      collisionSafe: false,
      onBindData: ({ bindGeometry, limbs, landmarks }) => {
        bodyEnvelope = buildBodyEnvelopeTexture(bindGeometry, dims, landmarks)
        collisionRig = deriveCollisionRigFromLimbs(dims, limbs)
        envelopeFrames = computeEnvelopeFramesFromLimbs(limbs, dims, landmarks)
      },
    })

    built.bodyEnvelope = bodyEnvelope
    built.collisionRig = collisionRig
    built.envelopeFrames = envelopeFrames
    built.group.matrixWorld.identity()
    built.limbs?.pelvis?.updateMatrixWorld(true)
    built.restPelvisInv = built.limbs?.pelvis ? built.limbs.pelvis.matrixWorld.clone().invert() : null
    built.restChestInv = built.limbs?.chest ? built.limbs.chest.matrixWorld.clone().invert() : null
    built.restForearmLInv = built.limbs?.elbow1 ? built.limbs.elbow1.matrixWorld.clone().invert() : null
    built.restForearmRInv = built.limbs?.['elbow-1'] ? built.limbs['elbow-1'].matrixWorld.clone().invert() : null

    if (bodyColliderRef) {
      if (useLiveRig && !isAnimated && built.skeleton && built.limbs?.pelvis) {
        bodyColliderRef.current = applyLivePoseToMannequin(built, pose, limbPose)
      } else {
        bodyColliderRef.current = {
          collisionRig,
          bodyEnvelope,
          envelopeFrames,
          pinOffset: null,
          pinTransforms: null,
          limbPoseActive: false,
        }
      }
    }

    return built
  }, [
    category,
    dims,
    skinColor,
    hairColor,
    hairStyle,
    hairType,
    hairLength,
    hairHighlight,
    headwear,
    headwearColor,
    headwearFabric,
    headwearLength,
    undercapColor,
    niqabEyeScreen,
    restPoseForMemo,
    useLiveRig,
    bodyColliderRef,
  ])

  useLayoutEffect(() => {
    if (!useLiveRig || isAnimated || !mannequin.skeleton || !mannequin.limbs?.pelvis) return
    if (bodyColliderRef) {
      bodyColliderRef.current = applyLivePoseToMannequin(mannequin, pose, limbPose)
    }
  }, [mannequin, useLiveRig, isAnimated, pose, limbPose, bodyColliderRef])

  useFrame((_, delta) => {
    if ((pose !== 'walk' && pose !== 'catwalk') || paused || !mannequin.skeleton) return
    walkTimeRef.current += Math.min(delta, 0.05)

    const cw = pose === 'catwalk' ? evaluateCatwalkChoreography(walkTimeRef.current) : null
    const motion = applyNaturalHumanMotion(
      mannequin.limbs,
      mannequin.dims,
      mannequin.landmarks,
      cw
        ? {
            time: walkTimeRef.current,
            walking: cw.walkWeight > 0.02,
            pose: cw.poseId,
            limbPose,
            reduceMotion: false,
            category,
            minArmAbduct: 0.14,
            blendAlpha: 1.0,
          }
        : {
            time: walkTimeRef.current,
            walking: true,
            limbPose,
            reduceMotion: false,
            category,
            minArmAbduct: 0.14,
            blendAlpha: 1.0,
          },
    )

    // Evaluate bone transforms in avatar-local coordinates so turntable rotation
    // never skews the cloth solver's local-space collider frames.
    const parent = mannequin.group.parent
    mannequin.group.matrixWorld.identity()
    mannequin.limbs.pelvis.updateMatrixWorld(true)
    const liveRig = deriveCollisionRigFromLimbs(mannequin.dims, mannequin.limbs)
    const liveFrames = computeEnvelopeFramesFromLimbs(mannequin.limbs, mannequin.dims, mannequin.landmarks)
    let pinTransforms = null
    if (mannequin.restChestInv && mannequin.restPelvisInv && mannequin.limbs?.chest && mannequin.limbs?.pelvis) {
      _chestPinMat.multiplyMatrices(mannequin.limbs.chest.matrixWorld, mannequin.restChestInv)
      _pelvisPinMat.multiplyMatrices(mannequin.limbs.pelvis.matrixWorld, mannequin.restPelvisInv)
      if (mannequin.restForearmLInv && mannequin.limbs?.elbow1) {
        _forearmLPinMat.multiplyMatrices(mannequin.limbs.elbow1.matrixWorld, mannequin.restForearmLInv)
      } else {
        _forearmLPinMat.copy(_chestPinMat)
      }
      if (mannequin.restForearmRInv && mannequin.limbs?.['elbow-1']) {
        _forearmRPinMat.multiplyMatrices(mannequin.limbs['elbow-1'].matrixWorld, mannequin.restForearmRInv)
      } else {
        _forearmRPinMat.copy(_chestPinMat)
      }
      pinTransforms = {
        chestMatrix: _chestPinMat.elements.slice(),
        pelvisMatrix: _pelvisPinMat.elements.slice(),
        forearmLMatrix: _forearmLPinMat.elements.slice(),
        forearmRMatrix: _forearmRPinMat.elements.slice(),
        splitY: mannequin.dims.hipY + mannequin.dims.span * 0.50,
        wristMinX: mannequin.dims.shoulderHalf * 0.80,
      }
    }
    if (parent) mannequin.group.updateMatrixWorld(true)
    mannequin.skeleton.update()

    if (bodyColliderRef) {
      bodyColliderRef.current = {
        collisionRig: liveRig,
        bodyEnvelope: mannequin.bodyEnvelope,
        envelopeFrames: liveFrames,
        pinOffset: [motion.swayX || 0, motion.bobY || 0, 0],
        pinTransforms,
        catwalkTransform: cw ? { yawRad: cw.yawRad, zOffsetM: cw.zOffsetM, stage: cw.stage } : null,
      }
    }
  })

  useEffect(() => {
    walkTimeRef.current = 0
    return () => {
      mannequin.bodyEnvelope?.texture?.dispose()
      disposeGroup(mannequin.group)
    }
  }, [mannequin])

  return <primitive object={mannequin.group} />
}
