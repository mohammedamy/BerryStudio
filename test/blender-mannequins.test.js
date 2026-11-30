import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from '../cloth-lab/node_modules/three/build/three.module.js';
import { MANNEQUIN_CATEGORIES, getMannequinFor } from '../js/mannequin-catalog.js';
import { buildHumanMannequin } from '../js/human-mannequin.js';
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
  'LeftArm',
  'LeftForeArm',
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

test('Blender sculpt table exports 4,718 finite non-zero deltas per category and preserves watertightness', () => {
  assert.equal(BLENDER_MANNEQUIN_SCULPT_VERSION, 1);
  assert.equal(BLENDER_SCULPT_VERTEX_COUNT, 4718);

  for (const cat of MANNEQUIN_CATEGORIES) {
    const deltas = getBlenderSculptDeltas(cat);
    assert.equal(deltas.length, 4718 * 3);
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
      assert.equal(pos.count, 4718, `${cat}/${sz}: vertex count invariant`);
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
  }
});
