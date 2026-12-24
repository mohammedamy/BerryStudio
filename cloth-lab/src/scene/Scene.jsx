import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { OrbitControls, Environment } from '@react-three/drei'
import BodyAvatar from '../body/BodyAvatar'
import { resolveSkinToneHex } from '../body/skinTones'
import StaticPiecesDebug from '../cloth/StaticPiecesDebug'
import WeldDebugView from '../cloth/WeldDebugView'
import ClothMesh from '../cloth/ClothMesh'
import SeamEditorScene from '../seam/SeamEditorScene'
import PostFX from './PostFX'
import AdaptiveDpr from './AdaptiveDpr'
import ExportControls from './ExportControls'
import { getAssetBase } from '../assetBase'
import { isSoftwareWebGL } from '../perf/softwareGL'
import { findBlenderAvatarByFile } from '../../../js/mannequin-catalog.js'

function TurntableController({ groupRef, active }) {
  useFrame((_, delta) => {
    if (active && groupRef.current) {
      groupRef.current.rotation.y += Math.min(delta, 0.05) * 0.65
    }
  })
  return null
}

function CatwalkStageController({ groupRef, bodyColliderRef, active }) {
  useFrame(() => {
    if (!groupRef.current) return
    if (!active) {
      groupRef.current.rotation.y = 0
      groupRef.current.position.z = 0
      return
    }
    const cw = bodyColliderRef?.current?.catwalkTransform
    groupRef.current.rotation.y = cw?.yawRad || 0
    groupRef.current.position.z = cw?.zOffsetM || 0
  })
  return null
}

function SoftwareFramePacer() {
  const setFrameloop = useThree((s) => s.setFrameloop)
  const invalidate = useThree((s) => s.invalidate)
  const timerRef = useRef(null)

  useEffect(() => {
    setFrameloop('demand')
    invalidate()
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      setFrameloop('always')
    }
  }, [setFrameloop, invalidate])

  useFrame(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      invalidate()
    }, 70)
  })

  return null
}

// The actual <Canvas> contents: lighting, ground, avatar, orbit camera.
export default function Scene({ paused = false, dims, lang = 'en', debugView, fabricId, qualityTier, fitMapMode = 'none', turntable = false, print = null, stitchConfig = null, skinToneId, mannequin = null, poseId, limbPose = null, garment, seamEditor, avatarGLBUrl, statsRef, exportRef, onPoseWarning, controlsRef }) {
  // Disabled while grabbing a cloth particle — otherwise dragging the mouse
  // to move the pin also orbits the camera at the same time, fighting itself.
  const gl = useThree((s) => s.gl)
  const softwareGL = useMemo(() => isSoftwareWebGL(gl), [gl])
  const [dragging, setDragging] = useState(false)
  const [glbRigVersion, setGlbRigVersion] = useState(0)
  const handleRigReady = useCallback(() => setGlbRigVersion((v) => v + 1), [])
  // WP-8.3: written by BodyAvatar/GLBAvatar (tier 3 of its fallback, a
  // real loaded+reposed GLB) during render, read by ClothMesh's own effect
  // afterward — see BodyAvatar.jsx's header comment for the full flow.
  // Siblings, not parent/child, so this ref is the hand-off point.
  const meshFitRigRef = useRef(null)
  const bodyColliderRef = useRef(null)
  // WP-9.5: the turntable exporters rotate THIS group, not the camera —
  // simpler than animating OrbitControls' azimuth and gives the same
  // visual result (subject spins in place) without fighting user-driven
  // orbit input mid-capture.
  const turntableGroupRef = useRef(null)
  const catwalkGroupRef = useRef(null)
  const blenderPreset = avatarGLBUrl ? findBlenderAvatarByFile(avatarGLBUrl) : null
  const skinColor = skinToneId ? resolveSkinToneHex(skinToneId) : (blenderPreset?.skinHex || mannequin?.skinHex || resolveSkinToneHex())
  const hairColor = mannequin?.hairColor ?? mannequin?.hairHex ?? blenderPreset?.hairHex ?? null
  const hairStyle = mannequin?.hairStyle ?? null
  const hairType = mannequin?.hairType ?? 'straight'
  const hairLength = mannequin?.hairLength ?? 'natural'
  const hairHighlight = mannequin?.hairHighlight ?? 'none'
  const headwear = mannequin?.headwear ?? 'none'
  const headwearColor = mannequin?.headwearColor ?? mannequin?.headwearHex ?? null
  const headwearFabric = mannequin?.headwearFabric ?? null
  const headwearLength = mannequin?.headwearLength ?? null
  const undercapColor = mannequin?.undercapColor ?? mannequin?.undercapHex ?? null
  const niqabEyeScreen = mannequin?.niqabEyeScreen ?? null

  return (
    <>
      <color attach="background" args={['#1b1d24']} />
      <hemisphereLight args={['#dce6f7', '#483a32', softwareGL ? 0.65 : 0.30]} />
      <directionalLight position={[2.4, 3.6, 2.8]} intensity={0.90} color="#fff7ee" castShadow={!softwareGL} shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} />
      <directionalLight position={[-2.8, 2.0, 1.8]} intensity={0.38} color="#d6e4ff" />
      <directionalLight position={[-0.6, 2.9, -2.9]} intensity={0.48} color="#ffe8d6" />
      {/* Real CC0 studio-softbox HDRI (bundled locally, see public/env/README.md)
          for ambient reflection/sheen quality on fabric and skin — deliberately
          a local file rather than drei's preset= (which fetches from a
          third-party GitHub-raw proxy with no SLA) so this has zero live
          network dependency during a demo. Doesn't touch the scene background
          (set above) — reflections/lighting only. */}
      {!softwareGL && <Environment files={`${getAssetBase()}env/studio_small_08_1k.hdr`} background={false} environmentIntensity={0.42} />}

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[6, 6]} />
        <meshStandardMaterial color="#232630" roughness={0.94} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
        <ringGeometry args={[0.45, 0.462, 64]} />
        <meshBasicMaterial color="#64748b" transparent opacity={0.22} side={THREE.DoubleSide} />
      </mesh>

      <group ref={turntableGroupRef}>
        <group ref={catwalkGroupRef}>
        {debugView !== 'seams' && (
          <BodyAvatar
            dims={dims}
            lang={lang}
            url={avatarGLBUrl}
            collisionRigRef={meshFitRigRef}
            bodyColliderRef={bodyColliderRef}
            skinColor={skinColor}
            hairColor={hairColor}
            hairStyle={hairStyle}
            hairType={hairType}
            hairLength={hairLength}
            hairHighlight={hairHighlight}
            headwear={headwear}
            headwearColor={headwearColor}
            headwearFabric={headwearFabric}
            headwearLength={headwearLength}
            undercapColor={undercapColor}
            niqabEyeScreen={niqabEyeScreen}
            pose={poseId}
            limbPose={limbPose}
            paused={paused}
            onPoseWarning={onPoseWarning}
            onRigReady={handleRigReady}
          />
        )}
        {debugView === 'pieces' && <StaticPiecesDebug dims={dims} pose={poseId} limbPose={limbPose} pieces={garment?.pieces} seams={garment?.seams} />}
        {debugView === 'weld' && <WeldDebugView dims={dims} pose={poseId} limbPose={limbPose} pieces={garment?.pieces} seams={garment?.seams} />}
        {debugView === 'cloth' && (
          <ClothMesh paused={paused} dims={dims} pose={poseId} limbPose={limbPose} avatarGLBUrl={avatarGLBUrl || ''} glbRigVersion={glbRigVersion} fabricId={fabricId} qualityTier={qualityTier} fitMapMode={fitMapMode} print={print} stitchConfig={stitchConfig} onDragStateChange={setDragging} pieces={garment?.pieces} seams={garment?.seams} statsRef={statsRef} meshFitRigRef={meshFitRigRef} bodyColliderRef={bodyColliderRef} />
        )}
        {debugView === 'seams' && <SeamEditorScene editor={seamEditor} />}
        </group>
      </group>
      <TurntableController groupRef={turntableGroupRef} active={turntable && !paused && !dragging} />
      <CatwalkStageController groupRef={catwalkGroupRef} bodyColliderRef={bodyColliderRef} active={poseId === 'catwalk'} />

      {/* `controlsRef` (from Workspace, App.jsx) forwards drei's ref straight
          to the underlying three.js OrbitControls instance — App.jsx's
          zoomBy()/fitCamera() read/write it directly (object.position,
          target, min/maxDistance) to serve the root BerryStudio app's
          zoombar (js/app.js), which otherwise has no way to reach a camera
          living inside this separate app/iframe. Fixes a real bug: that
          zoombar used to stay visible over both 3D Preview and Cloth Lab
          but only ever drove the 2D pattern canvas, so its +/−/Fit buttons
          did nothing here — see CHANGELOG. */}
      <OrbitControls
        ref={controlsRef}
        target={[0, dims.H * 0.55, 0]} minDistance={0.6} maxDistance={4}
        enableDamping={!softwareGL} dampingFactor={0.1} enabled={!dragging}
      />
      {!softwareGL && <PostFX />}
      <AdaptiveDpr softwareGL={softwareGL} />
      {softwareGL && <SoftwareFramePacer />}
      {exportRef && <ExportControls exportRef={exportRef} turntableGroupRef={turntableGroupRef} />}
    </>
  )
}
