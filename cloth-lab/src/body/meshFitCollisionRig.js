import * as THREE from 'three'
import { computeSkinnedArmWeights } from '../../../js/mannequin-limb-pose.js'
import { torsoProfile } from './computeBodyDims.js'
import { deriveCollisionRig } from './collisionRig.js'

export { computeSkinnedArmWeights }

// WP-8.3 (plan's own numbering: WP-8 item 3) — mesh-fit collision rig for a
// loaded GLB avatar: measure the ACTUAL mesh surface at known heights
// instead of trusting the same formula-derived taper every procedural
// avatar uses, so the collision capsules a real, arbitrarily-proportioned
// GLB body actually agrees with what's on screen.
//
// Scope, and why: THREE.Raycaster intersects a SkinnedMesh's BIND-POSE
// geometry transformed by matrixWorld — it does not run the vertex-shader
// skinning deformation on the CPU, so a raycast against a bone-POSED region
// gives the wrong (rest-pose) answer. reposeGLB.js's applyArmsDownRepose
// only ever rotates the arm bones (see its own header comment) — torso,
// hip, and leg geometry stays exactly in bind pose after normalization, so
// raycasting is reliable there and only there. This measures the
// TORSO/HIP cross-section (the region that actually matters for how a
// garment's bodice/waist/hip drapes) and leaves arms/neck/head/legs on the
// existing formula-derived primitives — an honest, documented split, not a
// silent gap: `deriveMeshFitCollisionRig`'s return always has the same
// primitive count/shape as `deriveCollisionRig`, just with the torso
// segment's radii replaced where a real measurement was found.
const RAY_SAMPLES = 12
const FAR_DISTANCE = 3 // meters — comfortably outside any human torso radius

// Extracts world-space triangles from `scene` whose Y bounds straddle at least
// one target height in `heights`. Raycasting this tiny non-skinned triangle
// subset instead of traversing a 50k+ tri SkinnedMesh per ray avoids CPU bone
// skinning on every sample (~700x faster, identical bind-pose intersection).
export function buildHorizontalSliceMesh(scene, heights, { excludeArmSkin = true } = {}) {
  if (!scene || !Array.isArray(heights) || heights.length === 0) return null
  scene.updateMatrixWorld(true)
  let minTargetY = Infinity
  let maxTargetY = -Infinity
  for (let i = 0; i < heights.length; i++) {
    const y = heights[i]
    if (!Number.isFinite(y)) continue
    if (y < minTargetY) minTargetY = y
    if (y > maxTargetY) maxTargetY = y
  }
  if (!Number.isFinite(minTargetY)) return null

  const eps = 1e-4
  const positions = []
  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const v2 = new THREE.Vector3()
  scene.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return
    const armW = excludeArmSkin ? computeSkinnedArmWeights(mesh) : null
    const pos = mesh.geometry.attributes.position
    const idx = mesh.geometry.index
    const mw = mesh.matrixWorld
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3)
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2
      if (armW && (armW[i0] > 0.25 || armW[i1] > 0.25 || armW[i2] > 0.25)) continue
      v0.fromBufferAttribute(pos, i0).applyMatrix4(mw)
      v1.fromBufferAttribute(pos, i1).applyMatrix4(mw)
      v2.fromBufferAttribute(pos, i2).applyMatrix4(mw)
      const lo = Math.min(v0.y, v1.y, v2.y) - eps
      const hi = Math.max(v0.y, v1.y, v2.y) + eps
      if (hi < minTargetY || lo > maxTargetY) continue
      let hitBand = false
      for (let k = 0; k < heights.length; k++) {
        const y = heights[k]
        if (y >= lo && y <= hi) {
          hitBand = true
          break
        }
      }
      if (!hitBand) continue
      positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z)
    }
  })
  if (positions.length === 0) return null
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  m.updateMatrixWorld(true)
  return m
}

// Casts `samples` rays around a horizontal ellipse (matching collisionRig's
// own zScale front/back squash convention) at world height `y`, toward the
// vertical center axis, and returns the MAX measured radius (the outward-
// facing surface, robust to casting through gaps like an open jacket
// front) — or null if nothing was hit at all (a height above the head, or
// through a real gap in the mesh, e.g. a legs-apart pose at crotch height).
export function measureMeshRadiusAtHeight(scene, y, zScale = 1, samples = RAY_SAMPLES, sliceMesh = undefined) {
  const ownsSlice = sliceMesh === undefined
  const target = ownsSlice ? buildHorizontalSliceMesh(scene, [y]) : sliceMesh
  if (!target) return null
  try {
    const raycaster = new THREE.Raycaster()
    let maxR = null
    for (let i = 0; i < samples; i++) {
      const theta = (i / samples) * Math.PI * 2
      const dirX = Math.sin(theta), dirZ = Math.cos(theta) * zScale
      const dirLen = Math.hypot(dirX, dirZ) || 1
      const originX = (dirX / dirLen) * FAR_DISTANCE, originZ = (dirZ / dirLen) * FAR_DISTANCE
      const origin = new THREE.Vector3(originX, y, originZ)
      const toCenter = new THREE.Vector3(-originX, 0, -originZ).normalize()
      raycaster.set(origin, toCenter)
      const hits = raycaster.intersectObject(target, false)
      if (hits.length === 0) continue
      const r = FAR_DISTANCE - hits[0].distance
      if (r > 0 && (maxR === null || r > maxR)) maxR = r
    }
    return maxR
  } finally {
    if (ownsSlice) {
      target.geometry?.dispose()
      target.material?.dispose()
    }
  }
}

// Drop-in alternative to deriveCollisionRig: same {a,b,ra,rb,zScale}[]
// shape, torso-region radii replaced with real measurements where found.
// `formulaRig`/`formulaProfile` are both derivable from `dims` alone, but
// accepting them as params keeps this a pure function of its real inputs
// for testing (a mock scene + hand-built formula rig/profile) rather than
// needing a real GLTF scene graph in every test.
export function deriveMeshFitCollisionRig(scene, dims, { formulaRig = deriveCollisionRig(dims), formulaProfile = torsoProfile(dims) } = {}) {
  const zScale = dims.female ? 0.72 : 0.78
  // torsoProfile's own keypoints ARE the same (r, y) pairs deriveCollisionRig
  // chains into consecutive capsule segments for the torso — segment i of
  // the rig's first (formulaProfile.length - 1) primitives spans
  // formulaProfile[i] -> formulaProfile[i+1] (see deriveCollisionRig's own
  // construction loop), so replacing measured radii at those same keypoints
  // keeps every segment's fit consistent with its neighbors.
  const sliceMesh = buildHorizontalSliceMesh(scene, formulaProfile.map(([, y]) => y))
  let measuredR
  try {
    measuredR = sliceMesh
      ? formulaProfile.map(([, y]) => measureMeshRadiusAtHeight(scene, y, zScale, RAY_SAMPLES, sliceMesh))
      : formulaProfile.map(() => null)
  } finally {
    if (sliceMesh) {
      sliceMesh.geometry?.dispose()
      sliceMesh.material?.dispose()
    }
  }

  const rig = formulaRig.map((p) => ({ ...p }))
  for (let i = 0; i < formulaProfile.length - 1; i++) {
    const seg = rig[i]
    if (measuredR[i] !== null) seg.ra = measuredR[i]
    if (measuredR[i + 1] !== null) seg.rb = measuredR[i + 1]
  }

  // Ensure every torso segment capsule (evaluated elliptically via zScale in
  // ClothSimulation) strictly encloses all non-arm vertices of any SkinnedMesh.
  const v = new THREE.Vector3()
  scene.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.geometry?.attributes?.position) return
    const pos = mesh.geometry.attributes.position
    const armW = computeSkinnedArmWeights(mesh)
    const mw = mesh.matrixWorld
    const segCount = formulaProfile.length - 1
    const maxLo = new Float32Array(segCount)
    const maxHi = new Float32Array(segCount)
    for (let i = 0; i < pos.count; i++) {
      if (armW && armW[i] > 0.25) continue
      v.fromBufferAttribute(pos, i).applyMatrix4(mw)
      const er = Math.hypot(v.x, v.z / zScale) + 0.006
      for (let s = 0; s < segCount; s++) {
        const y0 = formulaProfile[s][1]
        const y1 = formulaProfile[s + 1][1]
        if (v.y < y0 - 0.015 || v.y > y1 + 0.015) continue
        const t = (v.y - y0) / Math.max(1e-4, y1 - y0)
        if (t <= 0.55 && er > maxLo[s]) maxLo[s] = er
        if (t >= 0.45 && er > maxHi[s]) maxHi[s] = er
      }
    }
    for (let s = 0; s < segCount; s++) {
      if (maxLo[s] > 0) rig[s].ra = Math.max(rig[s].ra, maxLo[s])
      if (maxHi[s] > 0) rig[s].rb = Math.max(rig[s].rb, maxHi[s])
    }
    for (let s = 0; s < segCount - 1; s++) {
      const sharedR = Math.max(rig[s].rb, rig[s + 1].ra)
      rig[s].rb = sharedR
      rig[s + 1].ra = sharedR
    }
  })

  return rig
}
