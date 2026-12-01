import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { computeBodyDims } from './computeBodyDims.js'
import { measureMeshRadiusAtHeight } from './meshFitCollisionRig.js'
import { applyFFDLattice } from './ffdLattice.js'

const WOMEN_M = { chest: 88, waist: 70, hips: 96, shoulder: 39, backLen: 41, sleeve: 58, neck: 37, bicep: 28, inseam: 78, thigh: 56, height: 167 }

// A tall vertical cylinder, uniform radius top to bottom — a stand-in for
// "an avatar mesh with the wrong proportions everywhere," so any change at
// a given height is unambiguously attributable to that region's own scale
// factor, not incidental mesh shape.
function makeCylinderScene(radius, height) {
  const geo = new THREE.CylinderGeometry(radius, radius, height, 24, 40)
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial())
  mesh.position.y = height / 2
  mesh.updateMatrixWorld(true)
  const scene = new THREE.Group()
  scene.add(mesh)
  scene.updateMatrixWorld(true)
  return scene
}

describe('applyFFDLattice', () => {
  it('pulls the hip region toward dims.hipR when the mesh is uniformly narrower', () => {
    const dims = computeBodyDims(WOMEN_M, 'women')
    const narrowR = dims.hipR * 0.6
    const scene = makeCylinderScene(narrowR, dims.H + 0.5)
    applyFFDLattice(scene, dims)
    const zScale = dims.female ? 0.72 : 0.78
    const measured = measureMeshRadiusAtHeight(scene, dims.hipY, zScale)
    expect(measured).toBeGreaterThan(narrowR * 1.3) // moved meaningfully toward the target, not left alone
    expect(measured).toBeLessThanOrEqual(dims.hipR * 1.05) // and didn't overshoot past the target
  })

  it('pulls the waist region toward dims.waistR when the mesh is uniformly wider', () => {
    const dims = computeBodyDims(WOMEN_M, 'women')
    const wideR = dims.waistR * 1.8
    const scene = makeCylinderScene(wideR, dims.H + 0.5)
    applyFFDLattice(scene, dims)
    const zScale = dims.female ? 0.72 : 0.78
    const measured = measureMeshRadiusAtHeight(scene, dims.hipY + dims.span * 0.44, zScale)
    expect(measured).toBeLessThan(wideR * 0.8)
  })

  it('leaves a height far from every region band unchanged', () => {
    const dims = computeBodyDims(WOMEN_M, 'women')
    const r = 0.1
    const scene = makeCylinderScene(r, dims.H + 0.5)
    // The very top of the head sits well outside every deformed region's
    // (hip/waist/bust/shoulder/thigh) falloff band — shoulder is the
    // highest region, and even its 0.12m band doesn't reach this far.
    const topY = dims.H * 0.98
    applyFFDLattice(scene, dims)
    const measured = measureMeshRadiusAtHeight(scene, topY, 1)
    expect(measured).toBeCloseTo(r, 2)
  })

  it('skips a region entirely when the mesh already has a matching-named morph target', () => {
    const dims = computeBodyDims(WOMEN_M, 'women')
    const narrowR = dims.hipR * 0.6
    // NOTE: only the hip region gets a morph target below — waist/bust/
    // shoulder/thigh still apply geometrically, and thigh's own band edge
    // sits close enough to hipY to contribute a small legitimate blended
    // weight there (see REGIONS/BAND_HALF_WIDTH) — this is expected
    // cross-region falloff, not a bug, hence the coarser tolerance below.
    const geo = new THREE.CylinderGeometry(narrowR, narrowR, dims.H + 0.5, 24, 40)
    geo.morphAttributes.position = [geo.attributes.position.clone()] // a dummy morph target
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial())
    mesh.updateMorphTargets()
    mesh.morphTargetDictionary = { hip: 0 }
    mesh.position.y = (dims.H + 0.5) / 2
    mesh.updateMatrixWorld(true)
    const scene = new THREE.Group()
    scene.add(mesh)
    scene.updateMatrixWorld(true)

    applyFFDLattice(scene, dims)
    const zScale = dims.female ? 0.72 : 0.78
    const measured = measureMeshRadiusAtHeight(scene, dims.hipY, zScale)
    expect(measured).toBeCloseTo(narrowR, 1) // close to untouched — the fast-path deferred hip itself to the morph target
  })

  it('excludes standing-bind-pose hanging arms from torso slicing and preserves arm vertices under FFD', () => {
    const dims = computeBodyDims(WOMEN_M, 'women')
    const waistY = dims.hipY + dims.span * 0.44
    const torsoR = dims.waistR * 1.45

    // Build a single SkinnedMesh combining a wide torso cylinder (weighted to Spine, bone 0)
    // and hanging left/right arm cylinders at |x| = torsoR + 0.08 (weighted to LeftForeArm/RightForeArm, bones 1/2).
    const torsoGeo = new THREE.CylinderGeometry(torsoR, torsoR, dims.H + 0.4, 20, 24)
    torsoGeo.translate(0, (dims.H + 0.4) * 0.5, 0)
    const armOffset = torsoR + 0.08
    const leftArmGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.5, 10, 12)
    leftArmGeo.translate(-armOffset, waistY, 0)
    const rightArmGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.5, 10, 12)
    rightArmGeo.translate(armOffset, waistY, 0)

    const geos = [
      { geo: torsoGeo, boneIdx: 0 },
      { geo: leftArmGeo, boneIdx: 1 },
      { geo: rightArmGeo, boneIdx: 2 },
    ]
    const totalVerts = geos.reduce((sum, g) => sum + g.geo.attributes.position.count, 0)
    const posArr = new Float32Array(totalVerts * 3)
    const siArr = new Uint16Array(totalVerts * 4)
    const swArr = new Float32Array(totalVerts * 4)
    const idxArr = []
    let vOff = 0
    for (const { geo, boneIdx } of geos) {
      const p = geo.attributes.position
      posArr.set(p.array, vOff * 3)
      for (let i = 0; i < p.count; i++) {
        siArr[(vOff + i) * 4] = boneIdx
        swArr[(vOff + i) * 4] = 1
      }
      const gi = geo.index
      for (let k = 0; k < gi.count; k++) idxArr.push(gi.getX(k) + vOff)
      vOff += p.count
    }

    const merged = new THREE.BufferGeometry()
    merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3))
    merged.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(siArr, 4))
    merged.setAttribute('skinWeight', new THREE.Float32BufferAttribute(swArr, 4))
    merged.setIndex(idxArr)

    const spine = new THREE.Bone(); spine.name = 'Spine'
    const leftFore = new THREE.Bone(); leftFore.name = 'LeftForeArm'; leftFore.position.set(-armOffset, waistY, 0)
    const rightFore = new THREE.Bone(); rightFore.name = 'RightForeArm'; rightFore.position.set(armOffset, waistY, 0)
    spine.add(leftFore, rightFore)

    const skinned = new THREE.SkinnedMesh(merged, new THREE.MeshBasicMaterial())
    skinned.add(spine)
    skinned.bind(new THREE.Skeleton([spine, leftFore, rightFore]))
    const scene = new THREE.Group()
    scene.add(skinned)
    scene.updateMatrixWorld(true)

    const torsoCount = torsoGeo.attributes.position.count
    const armStart = torsoCount
    const armEnd = armStart + leftArmGeo.attributes.position.count
    const origArmX = Float32Array.from({ length: armEnd - armStart }, (_, k) => merged.attributes.position.getX(armStart + k))

    applyFFDLattice(scene, dims)

    // LeftForeArm vertices must remain completely unshifted (< 1e-5 m)
    for (let k = 0; k < origArmX.length; k++) {
      expect(Math.abs(merged.attributes.position.getX(armStart + k) - origArmX[k])).toBeLessThan(1e-5)
    }
    // Torso waist itself must still grade inward toward dims.waistR (ignoring the outer arm cylinders!)
    const zScale = dims.female ? 0.72 : 0.78
    const measuredTorso = measureMeshRadiusAtHeight(scene, waistY, zScale)
    expect(measuredTorso).toBeLessThan(torsoR * 0.85)
  })

  it('grades two-legged SkinnedMesh humanoid thighs smoothly per leg without hip pinch', () => {
    const dims = computeBodyDims({ ...WOMEN_M, hips: 112, thigh: 64, height: 172 }, 'women')
    const torsoH = Math.max(0.45, dims.shoulderY - dims.hipY + 0.12)
    const torsoGeo = new THREE.CylinderGeometry(0.14, 0.16, torsoH, 18, 24)
    torsoGeo.translate(0, dims.hipY - 0.04 + torsoH * 0.5, 0)
    const leftLegGeo = new THREE.CylinderGeometry(0.07, 0.08, dims.legLen, 14, 36)
    leftLegGeo.translate(-0.10, dims.legLen * 0.5, 0)
    const rightLegGeo = new THREE.CylinderGeometry(0.07, 0.08, dims.legLen, 14, 36)
    rightLegGeo.translate(0.10, dims.legLen * 0.5, 0)

    const geos = [
      { geo: torsoGeo, boneIdx: 0 },
      { geo: leftLegGeo, boneIdx: 1 },
      { geo: rightLegGeo, boneIdx: 2 },
    ]
    const totalVerts = geos.reduce((s, g) => s + g.geo.attributes.position.count, 0)
    const posArr = new Float32Array(totalVerts * 3)
    const siArr = new Uint16Array(totalVerts * 4)
    const swArr = new Float32Array(totalVerts * 4)
    const idxArr = []
    let vOff = 0
    for (const { geo, boneIdx } of geos) {
      const p = geo.attributes.position
      posArr.set(p.array, vOff * 3)
      for (let i = 0; i < p.count; i++) {
        siArr[(vOff + i) * 4] = boneIdx
        swArr[(vOff + i) * 4] = 1
      }
      for (let k = 0; k < geo.index.count; k++) idxArr.push(geo.index.getX(k) + vOff)
      vOff += p.count
    }

    const merged = new THREE.BufferGeometry()
    merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3))
    merged.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(siArr, 4))
    merged.setAttribute('skinWeight', new THREE.Float32BufferAttribute(swArr, 4))
    merged.setIndex(idxArr)

    const hips = new THREE.Bone(); hips.name = 'Hips'; hips.position.set(0, dims.hipY, 0)
    const leftUp = new THREE.Bone(); leftUp.name = 'LeftUpLeg'; leftUp.position.set(-0.10, 0, 0)
    const rightUp = new THREE.Bone(); rightUp.name = 'RightUpLeg'; rightUp.position.set(0.10, 0, 0)
    hips.add(leftUp, rightUp)

    const skinned = new THREE.SkinnedMesh(merged, new THREE.MeshBasicMaterial())
    skinned.add(hips)
    skinned.bind(new THREE.Skeleton([hips, leftUp, rightUp]))
    const scene = new THREE.Group()
    scene.add(skinned)
    scene.updateMatrixWorld(true)

    applyFFDLattice(scene, dims)

    const thighY = dims.hipY - dims.legLen * 0.24
    const pAttr = merged.attributes.position
    let minRightX = Infinity
    let maxRightX = -Infinity
    for (let i = 0; i < pAttr.count; i++) {
      const x = pAttr.getX(i)
      const y = pAttr.getY(i)
      if (Math.abs(y - thighY) < 0.04 && x > 0.01) {
        if (x < minRightX) minRightX = x
        if (x > maxRightX) maxRightX = x
      }
    }
    const gradedRightWidth = maxRightX - minRightX
    // Target thigh=64cm -> diam ~ 0.204m; raw cylinder was 0.14m -> expanded symmetrically around +0.10m
    expect(gradedRightWidth).toBeGreaterThan(0.175)
    expect(gradedRightWidth).toBeLessThan(0.24)
    expect(Math.abs(0.5 * (minRightX + maxRightX) - 0.10)).toBeLessThan(0.015)
  })
})
