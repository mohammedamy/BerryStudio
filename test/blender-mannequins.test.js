import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from '../cloth-lab/node_modules/three/build/three.module.js';
import { GLTFLoader } from '../cloth-lab/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from '../cloth-lab/node_modules/three/examples/jsm/utils/SkeletonUtils.js';
import { MANNEQUIN_CATEGORIES, BLENDER_STUDIO_AVATARS, getBlenderAvatarsByCategory, findBlenderAvatarByFile, getMannequinFor } from '../js/mannequin-catalog.js';
import {
  applyGLBSkinTone,
  applyMannequinPose,
  attachGLBHeadStyling,
  buildHumanMannequin,
  cloneGLBMaterials,
} from '../js/human-mannequin.js';
import {
  applyFFDToGLBScene,
  applyLimbPoseToGLBScene,
  cloneGLBGeometries,
  computeSkinnedArmWeights,
  groundGLBToFloor,
  reposeGLBArmsStanding,
  snapshotGLBRestState,
  syncGLBSceneToProceduralLimbs,
} from '../js/mannequin-limb-pose.js';
import { I18N } from '../js/i18n.js';
import {
  BLENDER_MANNEQUIN_SCULPT_VERSION,
  BLENDER_SCULPT_VERTEX_COUNT,
  getBlenderSculptDeltas,
} from '../js/blender-mannequin-sculpt.js';

const REQUIRED_BONES = [
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
];

const EXPECTED_PRESETS = [
  'woman2',
  'woman_curvy',
  'man',
  'fatman',
  'girl',
  'girl2',
  'girl3',
  'boy',
  'boy2',
];

function parseGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.subarray(0, 4).toString('ascii');
  assert.equal(magic, 'glTF', `${filePath}: valid glTF magic`);
  const version = buf.readUInt32LE(4);
  assert.equal(version, 2, `${filePath}: glTF v2`);
  const chunkLen = buf.readUInt32LE(12);
  const jsonText = buf.subarray(20, 20 + chunkLen).toString('utf8');
  return { sizeBytes: buf.length, json: JSON.parse(jsonText) };
}

test('Blender sculpt table exports 5,042 finite non-zero deltas per category and preserves watertightness', () => {
  assert.equal(BLENDER_MANNEQUIN_SCULPT_VERSION, 1);
  assert.equal(BLENDER_SCULPT_VERTEX_COUNT, 5042);

  for (const cat of MANNEQUIN_CATEGORIES) {
    const deltas = getBlenderSculptDeltas(cat);
    assert.equal(deltas.length, 5042 * 3);
    let maxMag = 0;
    for (let i = 0; i < deltas.length; i++) {
      assert.ok(Number.isFinite(deltas[i]), `${cat}: delta[${i}] finite`);
      if (Math.abs(deltas[i]) > maxMag) maxMag = Math.abs(deltas[i]);
    }
    assert.ok(maxMag > 0.001 && maxMag < 0.020, `${cat}: sculpt max delta ${maxMag.toFixed(5)}m within studio range`);

    for (const sz of ['XXS', 'M', '6XL']) {
      const mq = getMannequinFor(cat, sz);
      const bind = buildHumanMannequin(THREE, cat, mq.measurements, { mannequin: mq, bakeStatic: false });
      const pos = bind.bodyMesh.geometry.attributes.position;
      assert.equal(pos.count, 5042, `${cat}/${sz}: vertex count invariant`);
      assert.ok(Math.abs(bind.bodyMesh.geometry.boundingBox.min.y) < 0.002, `${cat}/${sz}: bind plantar grounding`);
      const baked = buildHumanMannequin(THREE, cat, mq.measurements, { mannequin: mq, bakeStatic: true });
      const bakedMinY = baked.bodyMesh.geometry.boundingBox.min.y;
      assert.ok(bakedMinY >= -0.005 && bakedMinY <= 0.03, `${cat}/${sz}: baked plantar clearance (${bakedMinY})`);
    }
  }
});

test('All 9 Blender-built rigged GLB studio mannequins include BerryStudioHumanoid bones, -X Left convention & Walk clip', () => {
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  for (const id of EXPECTED_PRESETS) {
    const staticPath = path.join(repoRoot, 'avatars', `${id}.glb`);
    const riggedPath = path.join(repoRoot, 'avatars', 'rigged', `${id}.glb`);
    assert.ok(fs.existsSync(staticPath), `Missing static GLB: ${staticPath}`);
    assert.ok(fs.existsSync(riggedPath), `Missing rigged GLB: ${riggedPath}`);

    const { sizeBytes, json } = parseGlbJson(riggedPath);
    assert.ok(sizeBytes > 100_000 && sizeBytes < 4_500_000, `${id}.glb size (${sizeBytes} bytes) compact and valid`);

    const nodeByName = new Map((json.nodes || []).map((n) => [n.name, n]));
    for (const bName of REQUIRED_BONES) {
      assert.ok(nodeByName.has(bName), `${id}.glb missing required bone node ${bName}`);
    }

    // Critical reposeGLB.js convention: LeftUpLeg at -X, RightUpLeg at +X
    const leftHip = nodeByName.get('LeftUpLeg');
    const rightHip = nodeByName.get('RightUpLeg');
    assert.ok(
      Array.isArray(leftHip.translation) && Array.isArray(rightHip.translation)
      && rightHip.translation[0] > leftHip.translation[0],
      `${id}.glb: RightUpLeg.x must exceed LeftUpLeg.x for reposeGLB seated knee sign`,
    );

    const animNames = (json.animations || []).map((a) => a.name);
    assert.ok(animNames.includes('Walk'), `${id}.glb missing 'Walk' animation clip (got ${animNames.join(', ')})`);

    const matNames = new Set((json.materials || []).map((m) => m.name));
    assert.ok(matNames.has('StudioSkin'), `${id}.glb missing StudioSkin material (got ${[...matNames].join(', ')})`);
    assert.ok(matNames.has('StudioBasewear'), `${id}.glb missing StudioBasewear material (got ${[...matNames].join(', ')})`);
  }
});

test('BLENDER_STUDIO_AVATARS metadata & i18n EN/AR keys cover all 9 studio presets', () => {
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  assert.equal(BLENDER_STUDIO_AVATARS.length, 9);
  const seenIds = new Set();
  const seenFiles = new Set();
  for (const preset of BLENDER_STUDIO_AVATARS) {
    assert.ok(EXPECTED_PRESETS.includes(preset.id), `Unexpected preset id ${preset.id}`);
    assert.ok(!seenIds.has(preset.id), `Duplicate preset id ${preset.id}`);
    assert.ok(!seenFiles.has(preset.file), `Duplicate preset file ${preset.file}`);
    seenIds.add(preset.id);
    seenFiles.add(preset.file);
    assert.ok(fs.existsSync(path.join(repoRoot, preset.file)), `Missing file ${preset.file}`);
    assert.ok(preset.name?.en && preset.name?.ar, `${preset.id}: EN & AR names`);
    assert.ok(preset.buildLabel?.en && preset.buildLabel?.ar, `${preset.id}: EN & AR buildLabels`);
    assert.match(preset.skinHex, /^#[0-9a-fA-F]{6}$/);
    assert.match(preset.hairHex, /^#[0-9a-fA-F]{6}$/);
    assert.equal(findBlenderAvatarByFile(preset.file)?.id, preset.id);
    assert.equal(findBlenderAvatarByFile(`./${preset.file}`)?.id, preset.id);
    assert.ok(I18N.en[`blenderOpt_${preset.id}`], `EN key blenderOpt_${preset.id}`);
    assert.ok(I18N.ar[`blenderOpt_${preset.id}`], `AR key blenderOpt_${preset.id}`);
  }
  for (const cat of MANNEQUIN_CATEGORIES) {
    assert.ok(getBlenderAvatarsByCategory(cat).length >= 1, `Expected >=1 Blender preset for ${cat}`);
  }
  assert.equal(getBlenderAvatarsByCategory('all').length, 9);
  for (const k of ['mannequinGroupProcedural', 'mannequinGroupBlender', 'blenderCastHeading', 'classicCastHeading']) {
    assert.ok(I18N.en[k], `EN key ${k}`);
    assert.ok(I18N.ar[k], `AR key ${k}`);
  }
});

test('cloneGLBGeometries, FFD grading, standing repose & syncGLBSceneToProceduralLimbs animate Blender rigs safely', () => {
  const sourceGroup = new THREE.Group();
  const torsoGeom = new THREE.CylinderGeometry(0.15, 0.16, 1.45, 12, 8);
  torsoGeom.translate(0, 0.85, 0);
  const origPosSnapshot = Float32Array.from(torsoGeom.attributes.position.array);
  const hips = new THREE.Bone(); hips.name = 'Hips'; hips.position.set(0, 0.92, 0);
  const spine = new THREE.Bone(); spine.name = 'Spine'; spine.position.set(0, 0.20, 0);
  const chest = new THREE.Bone(); chest.name = 'Chest'; chest.position.set(0, 0.22, 0);
  const neck = new THREE.Bone(); neck.name = 'Neck'; neck.position.set(0, 0.14, 0);
  const head = new THREE.Bone(); head.name = 'Head'; head.position.set(0, 0.14, 0);
  sourceGroup.add(hips); hips.add(spine); spine.add(chest); chest.add(neck); neck.add(head);

  // Blender -X = Left convention in A-pose (arms angled outward), opposite procedural +X arm1
  const leftArm = new THREE.Bone(); leftArm.name = 'LeftArm'; leftArm.position.set(-0.16, 0.04, 0);
  const leftFore = new THREE.Bone(); leftFore.name = 'LeftForeArm'; leftFore.position.set(-0.22, -0.18, 0);
  const leftHand = new THREE.Bone(); leftHand.name = 'LeftHand'; leftHand.position.set(-0.16, -0.14, 0);
  chest.add(leftArm); leftArm.add(leftFore); leftFore.add(leftHand);

  const rightArm = new THREE.Bone(); rightArm.name = 'RightArm'; rightArm.position.set(0.16, 0.04, 0);
  const rightFore = new THREE.Bone(); rightFore.name = 'RightForeArm'; rightFore.position.set(0.22, -0.18, 0);
  const rightHand = new THREE.Bone(); rightHand.name = 'RightHand'; rightHand.position.set(0.16, -0.14, 0);
  chest.add(rightArm); rightArm.add(rightFore); rightFore.add(rightHand);

  const leftUp = new THREE.Bone(); leftUp.name = 'LeftUpLeg'; leftUp.position.set(-0.09, -0.04, 0);
  const leftLow = new THREE.Bone(); leftLow.name = 'LeftLeg'; leftLow.position.set(0, -0.43, 0);
  const leftFoot = new THREE.Bone(); leftFoot.name = 'LeftFoot'; leftFoot.position.set(0, -0.41, 0);
  hips.add(leftUp); leftUp.add(leftLow); leftLow.add(leftFoot);

  const rightUp = new THREE.Bone(); rightUp.name = 'RightUpLeg'; rightUp.position.set(0.09, -0.04, 0);
  const rightLow = new THREE.Bone(); rightLow.name = 'RightLeg'; rightLow.position.set(0, -0.43, 0);
  const rightFoot = new THREE.Bone(); rightFoot.name = 'RightFoot'; rightFoot.position.set(0, -0.41, 0);
  hips.add(rightUp); rightUp.add(rightLow); rightLow.add(rightFoot);

  const bodyMesh = new THREE.Mesh(torsoGeom, new THREE.MeshBasicMaterial());
  sourceGroup.add(bodyMesh);
  sourceGroup.updateMatrixWorld(true);

  const cloned = sourceGroup.clone(true);
  cloneGLBGeometries(cloned);
  const clonedMesh = cloned.children.find((c) => c.isMesh);
  assert.notEqual(clonedMesh.geometry, torsoGeom, 'cloneGLBGeometries must allocate independent BufferGeometry');

  const mqXL = getMannequinFor('women', 'XL');
  const dims = {
    H: mqXL.measurements.height / 100,
    hipY: (mqXL.measurements.height / 100) * 0.52,
    span: (mqXL.measurements.height / 100) * 0.29,
    shoulderY: (mqXL.measurements.height / 100) * 0.81,
    hipR: (mqXL.measurements.hips / 100) / (2 * Math.PI),
    waistR: (mqXL.measurements.waist / 100) / (2 * Math.PI),
    chestR: (mqXL.measurements.chest / 100) / (2 * Math.PI),
    shoulderHalf: (mqXL.measurements.shoulder / 100) * 0.5,
    thighR: ((mqXL.measurements.hips / 100) / (2 * Math.PI)) * 0.56,
    female: true,
  };
  assert.equal(applyFFDToGLBScene(THREE, cloned, dims), true);
  assert.deepEqual(
    Array.from(torsoGeom.attributes.position.array),
    Array.from(origPosSnapshot),
    'Original cached geometry must remain unmutated after FFD on clone',
  );

  // Standing repose pulls angled A-pose arms close to vertical -Y
  assert.equal(reposeGLBArmsStanding(THREE, cloned), true);
  const armP = new THREE.Vector3();
  const foreP = new THREE.Vector3();
  cloned.getObjectByName('LeftArm').getWorldPosition(armP);
  cloned.getObjectByName('LeftForeArm').getWorldPosition(foreP);
  const armDirY = foreP.clone().sub(armP).normalize().y;
  assert.ok(armDirY < -0.95, `Standing repose aligns arm nearly vertical (-Y), got y=${armDirY.toFixed(3)}`);

  const restState = snapshotGLBRestState(cloned);
  const proc = buildHumanMannequin(THREE, 'women', mqXL.measurements, { mannequin: mqXL, pose: 'standing' });
  applyMannequinPose(proc.limbs, 'standing', proc.dims, { armL_lift: 80 });
  assert.equal(syncGLBSceneToProceduralLimbs(THREE, cloned, restState, proc.limbs, proc.dims), true);

  // procedural armL (+X arm1) lifts +X GLB arm (`RightArm`), while -X `LeftArm` stays hanging near -Y
  const rightArmW = new THREE.Vector3();
  const rightForeW = new THREE.Vector3();
  cloned.getObjectByName('RightArm').getWorldPosition(rightArmW);
  cloned.getObjectByName('RightForeArm').getWorldPosition(rightForeW);
  const liftedY = rightForeW.clone().sub(rightArmW).normalize().y;
  assert.ok(liftedY > -0.25, `+X GLB arm synced to procedural armL_lift (got dir.y=${liftedY.toFixed(3)})`);

  const leftArmW = new THREE.Vector3();
  const leftForeW = new THREE.Vector3();
  cloned.getObjectByName('LeftArm').getWorldPosition(leftArmW);
  cloned.getObjectByName('LeftForeArm').getWorldPosition(leftForeW);
  const idleY = leftForeW.clone().sub(leftArmW).normalize().y;
  assert.ok(idleY < -0.9, `-X GLB arm stays hanging when only armL_lift moves +X (got dir.y=${idleY.toFixed(3)})`);
});

test('applyFFDToGLBScene preserves woman2.glb forearm/hand vertices and clean armL_lift=85 elevation', async () => {
  const prevSelf = globalThis.self;
  const prevCreateBitmap = globalThis.createImageBitmap;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  if (typeof globalThis.createImageBitmap === 'undefined') {
    globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() { } });
  }
  try {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
    const buf = fs.readFileSync(path.join(repoRoot, 'avatars', 'rigged', 'woman2.glb'));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(ab, '', resolve, reject));

    const scene = cloneSkeleton(gltf.scene);
    cloneGLBGeometries(scene);
    const mqM = getMannequinFor('women', 'M');
    const box = new THREE.Box3().setFromObject(scene);
    const sz = new THREE.Vector3();
    box.getSize(sz);
    scene.scale.setScalar((mqM.measurements.height / 100) / (sz.y || 1));
    groundGLBToFloor(THREE, scene, 0);

    const { dims } = buildHumanMannequin(THREE, 'women', mqM.measurements, { mannequin: mqM, pose: 'standing' });
    let sm = null;
    scene.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
    assert.ok(sm, 'woman2.glb must contain a SkinnedMesh');

    const si = sm.geometry.attributes.skinIndex;
    const sw = sm.geometry.attributes.skinWeight;
    const foreHandMask = new Uint8Array(sm.geometry.attributes.position.count);
    for (let i = 0; i < foreHandMask.length; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) {
        const bn = sm.skeleton.bones[si.getComponent(i, k)]?.name || '';
        if (/^(LeftForeArm|LeftHand)$/.test(bn)) w += sw.getComponent(i, k);
      }
      if (w > 0.8) foreHandMask[i] = 1;
    }

    const posPre = Float32Array.from(sm.geometry.attributes.position.array);
    assert.equal(applyFFDToGLBScene(THREE, scene, dims), true);

    const posPost = sm.geometry.attributes.position.array;
    let maxArmFfdShift = 0;
    for (let i = 0; i < foreHandMask.length; i++) {
      if (!foreHandMask[i]) continue;
      const dx = posPost[i * 3] - posPre[i * 3];
      const dy = posPost[i * 3 + 1] - posPre[i * 3 + 1];
      const dz = posPost[i * 3 + 2] - posPre[i * 3 + 2];
      maxArmFfdShift = Math.max(maxArmFfdShift, Math.hypot(dx, dy, dz));
    }
    assert.ok(maxArmFfdShift < 1e-5, `FFD must not shift LeftForeArm/LeftHand bind vertices (got ${maxArmFfdShift})`);

    assert.equal(reposeGLBArmsStanding(THREE, scene), true);
    groundGLBToFloor(THREE, scene, 0);
    assert.equal(applyLimbPoseToGLBScene(THREE, scene, { armL_lift: 85 }), true);
    sm.skeleton.update();

    const v = new THREE.Vector3();
    let minPosedArmY = Infinity;
    for (let i = 0; i < foreHandMask.length; i++) {
      if (!foreHandMask[i]) continue;
      sm.getVertexPosition(i, v);
      v.applyMatrix4(sm.matrixWorld);
      if (v.y < minPosedArmY) minPosedArmY = v.y;
    }
    assert.ok(minPosedArmY > 1.20, `Raised LeftForeArm/LeftHand must clear y > 1.20 m (got ${minPosedArmY.toFixed(3)})`);
  } finally {
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
    if (prevCreateBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateBitmap;
  }
});

test('XL & 6XL FFD grading keeps smooth hip-to-thigh widths and live GLB skin-tone + head styling work cleanly', async () => {
  const prevSelf = globalThis.self;
  const prevCreateBitmap = globalThis.createImageBitmap;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  if (typeof globalThis.createImageBitmap === 'undefined') {
    globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() { } });
  }
  try {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
    for (const [file, size] of [
      ['woman_curvy.glb', 'XL'],
      ['woman_curvy.glb', '6XL'],
      ['woman2.glb', 'XL'],
    ]) {
      const buf = fs.readFileSync(path.join(repoRoot, 'avatars', 'rigged', file));
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(ab, '', resolve, reject));
      const scene = cloneSkeleton(gltf.scene);
      cloneGLBGeometries(scene);
      cloneGLBMaterials(scene);

      const mq = getMannequinFor('women', size);
      const { dims } = buildHumanMannequin(THREE, 'women', mq.measurements, { mannequin: mq, pose: 'standing', bakeStatic: true });
      const box = new THREE.Box3().setFromObject(scene);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      scene.scale.setScalar(dims.H / (sz.y || 1));
      groundGLBToFloor(THREE, scene, 0);

      assert.equal(applyFFDToGLBScene(THREE, scene, dims), true);

      const sliceWidth = (y, singleLeg = false) => {
        const v = new THREE.Vector3();
        let minX = Infinity;
        let maxX = -Infinity;
        scene.traverse((m) => {
          if (!m.isMesh || !m.geometry?.attributes?.position) return;
          const armW = computeSkinnedArmWeights(m);
          const p = m.geometry.attributes.position;
          for (let i = 0; i < p.count; i++) {
            if (armW && armW[i] > 0.25) continue;
            v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
            if (Math.abs(v.y - y) > 0.015) continue;
            if (singleLeg && v.x <= 0.008) continue;
            if (v.x < minX) minX = v.x;
            if (v.x > maxX) maxX = v.x;
          }
        });
        return maxX - minX;
      };

      const waistW = sliceWidth(dims.hipY + dims.span * 0.36);
      const hipW = sliceWidth(dims.hipY);
      const upperThighW = sliceWidth(dims.hipY - dims.legLen * 0.12, true);
      const midThighW = sliceWidth(dims.hipY - dims.legLen * 0.24, true);
      assert.ok(hipW > waistW * 0.90, `${file}/${size}: hip (${hipW.toFixed(3)}) must not pinch inside waist (${waistW.toFixed(3)})`);
      assert.ok(upperThighW < hipW * 0.60, `${file}/${size}: single upper thigh (${upperThighW.toFixed(3)}) must not balloon vs hip (${hipW.toFixed(3)})`);
      assert.ok(upperThighW >= midThighW * 0.95, `${file}/${size}: smooth upper-to-mid thigh taper (${upperThighW.toFixed(3)} -> ${midThighW.toFixed(3)})`);

      if (file === 'woman_curvy.glb' && size === 'XL') {
        const wearMats = [];
        const skinMats = [];
        const seamMeshes = [];
        scene.traverse((m) => {
          if (!m.isMesh) return;
          seamMeshes.push(m);
          const list = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of list) {
            if (mat?.name === 'StudioSkin') skinMats.push(mat);
            if (mat?.name === 'StudioBasewear') wearMats.push(mat);
          }
        });
        assert.ok(skinMats.length >= 1 && wearMats.length >= 1);
        if (seamMeshes.length >= 2) {
          const n0 = seamMeshes[0].geometry.attributes.normal;
          const n1 = seamMeshes[1].geometry.attributes.normal;
          let maxSeamDiff = 0;
          for (let i = 0; i < Math.min(n0.count, n1.count); i++) {
            const l0 = Math.hypot(n0.getX(i), n0.getY(i), n0.getZ(i));
            const l1 = Math.hypot(n1.getX(i), n1.getY(i), n1.getZ(i));
            if (l0 > 0.5 && l1 > 0.5) {
              maxSeamDiff = Math.max(maxSeamDiff, Math.hypot(n0.getX(i) - n1.getX(i), n0.getY(i) - n1.getY(i), n0.getZ(i) - n1.getZ(i)));
            }
          }
          assert.ok(maxSeamDiff < 1e-4, `StudioSkin/StudioBasewear seam normals must weld cleanly (got ${maxSeamDiff})`);
        }
        const origWearHex = wearMats[0].color.getHexString();
        assert.equal(applyGLBSkinTone(THREE, scene, '#7a4a2b'), true);
        assert.equal(skinMats[0].color.getHexString(), new THREE.Color('#7a4a2b').getHexString());
        assert.equal(wearMats[0].color.getHexString(), origWearHex, 'StudioBasewear must ignore skin-tone tint');

        const anchor = attachGLBHeadStyling(THREE, scene, 'women', dims, {
          skinColor: '#7a4a2b',
          hairColor: 0x261812,
          hairStyle: 'pixie_crop',
          headwear: 'hijab_classic',
          headwearColor: '#f3ece4',
        });
        assert.ok(anchor, 'attachGLBHeadStyling must mount anchor onto Head bone');
        assert.ok(anchor.getObjectByName('hairGroup'), 'hairGroup must be attached');
        assert.ok(anchor.getObjectByName('headwearGroup'), 'headwearGroup must be attached');
        assert.ok(anchor.getObjectByName('eyeSclera_L'), 'eyeSclera_L must be attached on StudioSkin GLB');
        assert.ok(anchor.getObjectByName('lipMesh'), 'lipMesh must be attached on StudioSkin GLB');
      }
    }
  } finally {
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
    if (prevCreateBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateBitmap;
  }
});
