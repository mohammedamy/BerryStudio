import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../cloth-lab/node_modules/three/build/three.module.js';
import { computeMeasurements } from '../js/data.js';
import { I18N } from '../js/i18n.js';
import { buildHumanMannequin, applyNaturalHumanMotion } from '../js/human-mannequin.js';
import {
  LIMB_JOINTS,
  applyLimbPoseToRig,
  applyLimbPoseToTargets,
  countActiveLimbJoints,
  createDefaultLimbPose,
  hasActiveLimbPose,
  mirrorLimbPose,
  normalizeLimbPose,
  setLimbJointValue,
} from '../js/mannequin-limb-pose.js';

test('mannequin-limb-pose: normalization, anatomical clamping, and mirror operations', () => {
  const def = createDefaultLimbPose();
  assert.equal(Object.keys(def).length, LIMB_JOINTS.length);
  assert.equal(hasActiveLimbPose(def), false);
  assert.equal(countActiveLimbJoints(def), 0);

  const clamped = normalizeLimbPose({
    armL_lift: 999,
    elbowL_bend: -50,
    kneeR_bend: -90,
    kneeL_bend: 500,
    head_yaw: 'not-a-number',
  });
  assert.equal(clamped.armL_lift, 155);
  assert.equal(clamped.elbowL_bend, 0, 'elbow flexion must clamp at 0 to avoid hyperextension');
  assert.equal(clamped.kneeR_bend, 0, 'knee flexion must clamp at 0 to avoid hyperextension');
  assert.equal(clamped.kneeL_bend, 135);
  assert.equal(clamped.head_yaw, 0);
  assert.equal(countActiveLimbJoints(clamped), 2);

  const mirrored = setLimbJointValue(def, 'armL_lift', 75, { mirror: true });
  assert.equal(mirrored.armL_lift, 75);
  assert.equal(mirrored.armR_lift, 75);

  const asymmetrical = setLimbJointValue(def, 'legL_swing', 42, { mirror: false });
  assert.equal(asymmetrical.legR_swing, 0);
  const copied = mirrorLimbPose(asymmetrical, 'L2R');
  assert.equal(copied.legR_swing, 42);
});

test('mannequin-limb-pose: deforms procedural 17-bone skeleton, respects joint bounds, and maintains floor grounding', () => {
  const handPosBefore = new THREE.Vector3();
  const handPosAfter = new THREE.Vector3();
  const footPosAfter = new THREE.Vector3();

  for (const cat of ['women', 'men', 'girls', 'boys']) {
    const m = computeMeasurements({ category: cat, size: 'M', standard: 'intl' });
    const neutral = buildHumanMannequin(THREE, cat, m, { pose: 'standing' });
    neutral.group.updateMatrixWorld(true);
    neutral.limbs.hand1.getWorldPosition(handPosBefore);

    const customPose = normalizeLimbPose({
      armL_lift: 85,
      elbowL_bend: 90,
      wristL_bend: 25,
      legL_swing: 35,
      kneeL_bend: 90,
      ankleL_bend: 20,
      armR_swing: 45,
      legR_spread: 25,
      head_yaw: 30,
      torso_twist: -20,
    });
    const posed = buildHumanMannequin(THREE, cat, m, { pose: 'standing', limbPose: customPose });
    posed.group.updateMatrixWorld(true);
    posed.limbs.hand1.getWorldPosition(handPosAfter);
    posed.limbs.foot1.getWorldPosition(footPosAfter);

    assert.ok(handPosAfter.y > handPosBefore.y + 0.12, `${cat}: raising armL_lift lifts left hand world Y`);
    assert.ok(posed.limbs.elbow1.rotation.x < -1.3, `${cat}: elbowL_bend flexes forearm forward (< 0)`);
    assert.ok(posed.limbs.knee1.rotation.x > 1.3, `${cat}: kneeL_bend flexes knee backward (>= 0)`);
    assert.ok(posed.limbs.knee1.rotation.x >= 0 && posed.limbs['knee-1'].rotation.x >= 0, `${cat}: no knee hyperextension`);
    assert.ok(Math.abs(posed.limbs.pelvis.position.y - posed.dims.hipY) < 0.08, `${cat}: single raised knee keeps stance foot grounded cleanly`);

    // Verify no angle wind-up across repeated static motion ticks (blendAlpha = 0.16)
    const beforeArmZ = posed.limbs.arm1.rotation.z;
    for (let step = 0; step < 30; step++) {
      applyNaturalHumanMotion(posed.limbs, posed.dims, posed.landmarks, {
        time: step * 0.016,
        walking: false,
        reduceMotion: true,
        category: cat,
        limbPose: customPose,
        blendAlpha: 0.16,
      });
    }
    assert.ok(
      Math.abs(posed.limbs.arm1.rotation.z - beforeArmZ) < 0.15,
      `${cat}: repeated frames must converge toward target without angle wind-up`,
    );

    // Direct rig overlay also grounds symmetrical crouch across adult & child proportions
    const bothKnees = buildHumanMannequin(THREE, cat, m, { pose: 'standing' });
    const standingPelvisY = bothKnees.limbs.pelvis.position.y;
    const deltaY = applyLimbPoseToRig(bothKnees.limbs, { kneeL_bend: 60, kneeR_bend: 60, legL_swing: 35, legR_swing: 35 }, bothKnees.dims, bothKnees.landmarks);
    assert.ok(deltaY < -bothKnees.dims.hipY * 0.04, `${cat}: bending both hips/knees lowers pelvis (deltaY=${deltaY})`);
    assert.ok(bothKnees.limbs.pelvis.position.y < standingPelvisY - 0.04, `${cat}: crouched pelvis lowers relative to standing stance`);

    // Exercise applyLimbPoseToTargets helper directly
    const tgt = { arm1Rz: 0.175 };
    applyLimbPoseToTargets(tgt, { armL_lift: 45 });
    assert.ok(tgt.arm1Rz > 0.9);
  }
});

test('Service worker precache and EN/AR i18n keys exist for limb pose system', () => {
  const swText = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(swText.includes('./js/mannequin-limb-pose.js'), 'sw.js must precache ./js/mannequin-limb-pose.js');
  assert.ok(swText.includes('./js/blender-mannequin-sculpt.js'), 'sw.js must precache ./js/blender-mannequin-sculpt.js');

  const keys = [
    'mannequinModeLimbs',
    'v3dPoseCustomLimbs',
    'limbPoseTitle',
    'limbMirrorLock',
    'limbCopyLR',
    'limbCopyRL',
    'limbResetAll',
    'limbResetDone',
    'limbGroupArms',
    'limbGroupLegs',
    'limbGroupHeadTorso',
  ];
  for (const k of keys) {
    assert.equal(typeof I18N.en[k], 'string', `Missing EN i18n key ${k}`);
    assert.equal(typeof I18N.ar[k], 'string', `Missing AR i18n key ${k}`);
    assert.ok(I18N.en[k].length > 0 && I18N.ar[k].length > 0, `Empty i18n string for ${k}`);
  }
});
