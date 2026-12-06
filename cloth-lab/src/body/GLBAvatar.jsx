import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { useGLTF, useAnimations } from '@react-three/drei'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import {
  normalizeGLBHeight,
  applyPoseToGLB,
  applyLimbPoseToGLB,
  updateMeshFitLimbsFromGLB,
  hasActiveLimbPose,
  snapshotGLBRestState,
  restoreGLBRestState,
  detectVRM,
  resolveVRMBoneNames,
} from './reposeGLB'
import { deriveMeshFitCollisionRig } from './meshFitCollisionRig'
import { buildGLBBodyEnvelopeTexture, computeGLBEnvelopeFrames } from './bodyEnvelope'
import { applyFFDLattice } from './ffdLattice'
import { applyGLBSkinTone, attachGLBHeadStyling, cloneGLBMaterials } from '../../../js/human-mannequin.js'
import { cloneGLBGeometries } from '../../../js/mannequin-limb-pose.js'
import { isSoftwareWebGL } from '../perf/softwareGL'
import { t } from '../i18n'

// useGLTF (drei's Suspense-based GLTFLoader hook) caches by URL and returns
// the SAME scene graph across every call/remount for that URL — this app
// remounts its whole Workspace (App.jsx's key={garmentVersion}) on every
// bridge-imported pattern, so mutating that shared scene directly (scale,
// bone rotations) would compound on every remount. SkeletonUtils.clone
// deep-clones the graph AND correctly re-binds SkinnedMesh<->Skeleton<->Bone
// references (a plain Object3D.clone() does not), giving each mount its own
// independent, freely-mutable copy — the standard fix for this exact
// shared-cache problem.
//
// Caller (BodyAvatar) is responsible for the Suspense/error-boundary
// fallback tiers — this component assumes the load already succeeded.
// `collisionRigRef`, if given, gets the WP-8.3 mesh-fit collision rig
// written into it once the scene is prepared — ClothMesh.jsx (a sibling in
// Scene.jsx, not a parent/child of this component) reads it back instead
// of the formula-only rig. Written during render (inside useMemo, not an
// effect) so it's populated before ClothMesh's own effect runs on the same
// mount, matching this component's existing style of doing scene-prep
// side effects inside useMemo rather than useEffect.
// WP-8.5 `walk`: scoped to GLB avatars that ship their own embedded
// animation clips (played via drei's useAnimations/AnimationMixer wrapper)
// — a from-scratch procedural walk-cycle rig is out of scope for a
// fit-draping tool, not a character animator (see README). Every other
// pose is a static repose (reposeGLB.js); `walk` is the one case where the
// pose itself is time-varying, so it's handled here rather than folded
// into applyPoseToGLB.
// `onPoseWarning(message|null)` — the ONLY user-facing surface for the four
// degraded-support cases this component already detected internally (VRM,
// no recognized arm rig, no recognized leg rig for "seated", no animation
// clip for "walk") — previously console.warn only, invisible to anyone not
// watching devtools. Two independent state slots (mesh-level vs walk-level)
// rather than one, because they're set from two different effects that run
// on different dependency changes; combining them declaratively in a third
// effect avoids the staleness bugs a single shared ref written from two
// places would risk (a warning surviving after its own condition cleared).
// The slots hold an i18n KEY (js/i18n.js — cloth-lab/src/i18n.js), not the
// resolved string — resolving happens in the final combining effect below,
// which is the only place with the current `lang`. Storing the resolved
// string instead would mean a language switch never updates an
// already-showing banner unless SOME OTHER dependency (dims/pose/scene)
// happened to also force the expensive scene-prep useMemo to rerun.
export default function GLBAvatar({
  dims,
  lang = 'en',
  url,
  isBundledStudio = false,
  collisionRigRef,
  skinColor = null,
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
  onPoseWarning,
  onRigReady,
}) {
  // Disable Draco/Meshopt WASM decoders: all bundled GLBs are standard binary glTF
  // and production CSP disallows 'unsafe-eval' / external decoder fetches.
  const gltf = useGLTF(url, false, false)
  const { scene, animations } = gltf
  const gl = useThree((s) => s.gl)
  const softwareGL = useMemo(() => isSoftwareWebGL(gl), [gl])
  const category = dims.female ? (dims.kid ? 'girls' : 'women') : (dims.kid ? 'boys' : 'men')
  const rootRef = useRef(null)
  const meshWarningRef = useRef(null)
  const [meshWarning, setMeshWarning] = useState(null)
  const [walkWarning, setWalkWarning] = useState(null)

  const basePrepared = useMemo(() => {
    const cloned = cloneSkeleton(scene)
    cloneGLBGeometries(cloned)
    cloneGLBMaterials(cloned)
    cloned.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = !softwareGL
      o.receiveShadow = !softwareGL
      if (softwareGL && o.material) {
        const toFastMat = (m) => {
          const fm = new THREE.MeshLambertMaterial({
            name: m.name || '',
            color: m.color ? m.color.clone() : new THREE.Color(0xdca98e),
            map: m.map || null,
            transparent: Boolean(m.transparent),
            opacity: m.opacity ?? 1,
            side: m.side ?? THREE.FrontSide,
          })
          fm.name = m.name || ''
          return fm
        }
        o.material = Array.isArray(o.material) ? o.material.map(toFastMat) : toFastMat(o.material)
      }
    })
    normalizeGLBHeight(cloned, dims.H)
    applyFFDLattice(cloned, dims)
    const isVRM = detectVRM(gltf)
    const vrmBoneNames = isVRM ? resolveVRMBoneNames(gltf) : null
    const { poseFixed: standingFixed } = applyPoseToGLB(cloned, 'standing', vrmBoneNames)
    let baseWarn = null
    if (!standingFixed && isVRM) {
      console.warn('GLBAvatar: ' + t('en', 'poseWarnVRM') + ' (VRM humanBones present but did not resolve a full arm rig)')
      baseWarn = 'poseWarnVRM'
      return { cloned, isVRM, vrmBoneNames, standingFixed: false, baseRig: null, restState: null, baseWarn }
    }
    if (!standingFixed) {
      console.warn('GLBAvatar: ' + t('en', 'poseWarnNoRig') + ' (looked for LeftArm/RightArm/LeftForeArm/RightForeArm)')
      baseWarn = 'poseWarnNoRig'
    }
    const rawBaseRig = deriveMeshFitCollisionRig(cloned, dims)
    const restState = snapshotGLBRestState(cloned)
    const baseRig = standingFixed
      ? updateMeshFitLimbsFromGLB(cloned, rawBaseRig, dims, vrmBoneNames, { restRootY: restState.rootY })
      : rawBaseRig
    const baseEnv = baseRig ? buildGLBBodyEnvelopeTexture(cloned, baseRig, dims, vrmBoneNames) : null
    return { cloned, isVRM, vrmBoneNames, standingFixed, baseRig, baseEnv, restState, baseWarn }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, dims, softwareGL])

  useEffect(() => () => {
    basePrepared?.baseEnv?.texture?.dispose?.()
  }, [basePrepared])

  const styledBase = useMemo(() => {
    const { cloned, vrmBoneNames, restState, standingFixed } = basePrepared
    if (!cloned) return basePrepared
    if (restState) restoreGLBRestState(cloned, restState)
    applyGLBSkinTone(THREE, cloned, skinColor)
    if (standingFixed && (isBundledStudio || hairStyle || (headwear && headwear !== 'none'))) {
      attachGLBHeadStyling(THREE, cloned, category, dims, {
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
        lowPower: softwareGL,
        vrmBoneNames,
      })
    }
    return basePrepared
  }, [
    basePrepared,
    category,
    dims,
    isBundledStudio,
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
    softwareGL,
  ])

  const hasCustomLimbs = hasActiveLimbPose(limbPose)
  const preparedScene = useMemo(() => {
    const { cloned, vrmBoneNames, standingFixed, baseRig, baseEnv, restState, baseWarn } = styledBase
    meshWarningRef.current = baseWarn
    if (!baseRig || !restState) {
      if (collisionRigRef) collisionRigRef.current = null
      return cloned
    }
    restoreGLBRestState(cloned, restState)
    if (standingFixed && pose !== 'standing' && pose !== 'walk') {
      const { legPoseFixed } = applyPoseToGLB(cloned, pose, vrmBoneNames)
      if (pose === 'seated' && !legPoseFixed) {
        console.warn('GLBAvatar: ' + t('en', 'poseWarnSeatedLeg') + ' (looked for LeftUpLeg/RightUpLeg/LeftLeg/RightLeg/LeftFoot/RightFoot)')
        meshWarningRef.current = 'poseWarnSeatedLeg'
      }
    }
    if (standingFixed && hasCustomLimbs) {
      applyLimbPoseToGLB(cloned, limbPose, vrmBoneNames, { reground: true })
    }
    if (collisionRigRef) {
      const posedRig = (pose !== 'standing' && pose !== 'walk') || hasCustomLimbs
        ? updateMeshFitLimbsFromGLB(cloned, baseRig, dims, vrmBoneNames, { restRootY: restState.rootY })
        : baseRig.map((c) => ({ ...c, a: [...c.a], b: [...c.b] }))
      if (posedRig && baseRig.pinOffset && !posedRig.pinOffset) posedRig.pinOffset = [...baseRig.pinOffset]
      if (posedRig && baseEnv) {
        posedRig.bodyEnvelope = baseEnv
        posedRig.envelopeFrames = computeGLBEnvelopeFrames(cloned, baseEnv)
      }
      collisionRigRef.current = posedRig
    }
    return cloned
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styledBase, pose, limbPose, dims, hasCustomLimbs])
  useEffect(() => {
    if (basePrepared?.baseRig) onRigReady?.()
  }, [basePrepared, preparedScene, onRigReady])
  // Flush the ref computed above into real state — deferred to an effect
  // (never called directly inside the useMemo above) since that's the
  // earliest point in React's render cycle where updating a component's
  // own state is safe.
  useEffect(() => { setMeshWarning(meshWarningRef.current) }, [preparedScene])

  // WP-8.5 `walk`: only ever tried when the GLB shipped its own animation
  // clips — useAnimations ticks the mixer internally (an R3F useFrame under
  // the hood), so nothing else here needs to drive playback per frame.
  const { actions, names } = useAnimations(animations, rootRef)
  useEffect(() => {
    Object.values(actions || {}).forEach((a) => a && a.stop())
    if (pose !== 'walk' || hasCustomLimbs) { setWalkWarning(null); return }
    if (!names || !names.length) {
      console.warn('GLBAvatar: "walk" pose requested but this GLB has no embedded animation clips — rendering the standing pose instead.')
      setWalkWarning('poseWarnWalkNoClip')
      return
    }
    setWalkWarning(null)
    const walkName = names.find((n) => /walk/i.test(n)) || names[0]
    const action = actions[walkName]
    if (action) action.reset().fadeIn(0.2).play()
  }, [pose, hasCustomLimbs, actions, names])

  useFrame(() => {
    if (pose !== 'walk' || hasCustomLimbs || !names || !names.length) return
    const { standingFixed, baseRig, baseEnv, vrmBoneNames, restState } = basePrepared || {}
    if (!standingFixed || !baseRig || !collisionRigRef) return
    const rig = updateMeshFitLimbsFromGLB(preparedScene, baseRig, dims, vrmBoneNames, { restRootY: restState?.rootY ?? null })
    if (baseEnv) {
      rig.bodyEnvelope = baseEnv
      rig.envelopeFrames = computeGLBEnvelopeFrames(preparedScene, baseEnv)
    }
    collisionRigRef.current = rig
  })

  // Mesh-level limitations (no recognized rig, VRM) take priority over the
  // walk-specific one when both happen to apply — they're the more
  // consequential of the two (they affect every pose, not just one). `lang`
  // is a dep here (not on the scene-prep useMemo above) so switching
  // language updates an already-showing banner instantly, without forcing
  // a full skeleton-clone/FFD/repose rebuild just to change a string.
  useEffect(() => {
    const key = meshWarning || walkWarning
    if (onPoseWarning) onPoseWarning(key ? t(lang, key) : null)
  }, [meshWarning, walkWarning, lang, onPoseWarning])

  return <primitive ref={rootRef} object={preparedScene} />
}
