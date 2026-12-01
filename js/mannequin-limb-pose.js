/* ============================================================
   mannequin-limb-pose.js — Shared interactive per-limb pose
   schema, anatomical clamps, mirroring, plantar grounding,
   and procedural / GLB bone-repose helpers used across
   3D Preview (three-view.js), 3D Cloth Lab (Avatar / GLBAvatar),
   and BodyForm (body.html).
   Zero external dependencies (Three.js injected where needed).
   ============================================================ */

const DEG2RAD = Math.PI / 180;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const LIMB_POSE_GROUPS = Object.freeze([
  {
    id: "arms",
    label: { en: "Arms & Hands", ar: "الذراعان واليدان" },
  },
  {
    id: "legs",
    label: { en: "Legs & Feet", ar: "الساقان والقدمان" },
  },
  {
    id: "head_torso",
    label: { en: "Head & Torso", ar: "الرأس والجذع" },
  },
]);

export const LIMB_JOINTS = Object.freeze([
  // Left & Right Arms (Upper Limbs)
  { key: "armL_lift", group: "arms", side: "L", mirrorKey: "armR_lift", min: -15, max: 155, step: 1, label: { en: "L Shoulder Lift", ar: "رفع الكتف الأيسر" } },
  { key: "armR_lift", group: "arms", side: "R", mirrorKey: "armL_lift", min: -15, max: 155, step: 1, label: { en: "R Shoulder Lift", ar: "رفع الكتف الأيمن" } },
  { key: "armL_swing", group: "arms", side: "L", mirrorKey: "armR_swing", min: -65, max: 115, step: 1, label: { en: "L Arm Front/Back", ar: "أرجحة الذراع الأيسر" } },
  { key: "armR_swing", group: "arms", side: "R", mirrorKey: "armL_swing", min: -65, max: 115, step: 1, label: { en: "R Arm Front/Back", ar: "أرجحة الذراع الأيمن" } },
  { key: "armL_twist", group: "arms", side: "L", mirrorKey: "armR_twist", min: -75, max: 75, step: 1, label: { en: "L Shoulder Twist", ar: "التفاف الكتف الأيسر" } },
  { key: "armR_twist", group: "arms", side: "R", mirrorKey: "armL_twist", min: -75, max: 75, step: 1, label: { en: "R Shoulder Twist", ar: "التفاف الكتف الأيمن" } },
  { key: "elbowL_bend", group: "arms", side: "L", mirrorKey: "elbowR_bend", min: 0, max: 140, step: 1, label: { en: "L Elbow Bend", ar: "ثني المرفق الأيسر" } },
  { key: "elbowR_bend", group: "arms", side: "R", mirrorKey: "elbowL_bend", min: 0, max: 140, step: 1, label: { en: "R Elbow Bend", ar: "ثني المرفق الأيمن" } },
  { key: "wristL_bend", group: "arms", side: "L", mirrorKey: "wristR_bend", min: -60, max: 60, step: 1, label: { en: "L Wrist Flex", ar: "انثناء الرسغ الأيسر" } },
  { key: "wristR_bend", group: "arms", side: "R", mirrorKey: "wristL_bend", min: -60, max: 60, step: 1, label: { en: "R Wrist Flex", ar: "انثناء الرسغ الأيمن" } },
  { key: "wristL_tilt", group: "arms", side: "L", mirrorKey: "wristR_tilt", min: -40, max: 40, step: 1, label: { en: "L Wrist Tilt", ar: "ميلان الرسغ الأيسر" } },
  { key: "wristR_tilt", group: "arms", side: "R", mirrorKey: "wristL_tilt", min: -40, max: 40, step: 1, label: { en: "R Wrist Tilt", ar: "ميلان الرسغ الأيمن" } },

  // Left & Right Legs (Lower Limbs)
  { key: "legL_swing", group: "legs", side: "L", mirrorKey: "legR_swing", min: -45, max: 95, step: 1, label: { en: "L Hip Front/Back", ar: "حركة الفخذ الأيسر" } },
  { key: "legR_swing", group: "legs", side: "R", mirrorKey: "legL_swing", min: -45, max: 95, step: 1, label: { en: "R Hip Front/Back", ar: "حركة الفخذ الأيمن" } },
  { key: "legL_spread", group: "legs", side: "L", mirrorKey: "legR_spread", min: -20, max: 65, step: 1, label: { en: "L Hip Spread", ar: "فتح الساق اليسرى" } },
  { key: "legR_spread", group: "legs", side: "R", mirrorKey: "legL_spread", min: -20, max: 65, step: 1, label: { en: "R Hip Spread", ar: "فتح الساق اليمنى" } },
  { key: "legL_twist", group: "legs", side: "L", mirrorKey: "legR_twist", min: -45, max: 45, step: 1, label: { en: "L Hip Turn", ar: "التفاف الفخذ الأيسر" } },
  { key: "legR_twist", group: "legs", side: "R", mirrorKey: "legL_twist", min: -45, max: 45, step: 1, label: { en: "R Hip Turn", ar: "التفاف الفخذ الأيمن" } },
  { key: "kneeL_bend", group: "legs", side: "L", mirrorKey: "kneeR_bend", min: 0, max: 135, step: 1, label: { en: "L Knee Bend", ar: "ثني الركبة اليسرى" } },
  { key: "kneeR_bend", group: "legs", side: "R", mirrorKey: "kneeL_bend", min: 0, max: 135, step: 1, label: { en: "R Knee Bend", ar: "ثني الركبة اليمنى" } },
  { key: "ankleL_bend", group: "legs", side: "L", mirrorKey: "ankleR_bend", min: -35, max: 45, step: 1, label: { en: "L Ankle Flex", ar: "ثني الكاحل الأيسر" } },
  { key: "ankleR_bend", group: "legs", side: "R", mirrorKey: "ankleL_bend", min: -35, max: 45, step: 1, label: { en: "R Ankle Flex", ar: "ثني الكاحل الأيمن" } },

  // Head, Neck & Spine
  { key: "head_yaw", group: "head_torso", side: "C", mirrorKey: null, min: -60, max: 60, step: 1, label: { en: "Head Turn", ar: "التفات الرأس" } },
  { key: "head_pitch", group: "head_torso", side: "C", mirrorKey: null, min: -35, max: 35, step: 1, label: { en: "Head Tilt Up/Down", ar: "إمالة الرأس" } },
  { key: "head_roll", group: "head_torso", side: "C", mirrorKey: null, min: -30, max: 30, step: 1, label: { en: "Head Side Tilt", ar: "ميلان الرأس الجانبي" } },
  { key: "torso_twist", group: "head_torso", side: "C", mirrorKey: null, min: -45, max: 45, step: 1, label: { en: "Torso Twist", ar: "التفاف الجذع" } },
  { key: "torso_bend", group: "head_torso", side: "C", mirrorKey: null, min: -25, max: 35, step: 1, label: { en: "Torso Lean", ar: "انحناء الجذع" } },
  { key: "torso_tilt", group: "head_torso", side: "C", mirrorKey: null, min: -25, max: 25, step: 1, label: { en: "Torso Side Lean", ar: "ميلان الجذع الجانبي" } },
]);

export const LIMB_JOINT_MAP = Object.freeze(
  Object.fromEntries(LIMB_JOINTS.map((j) => [j.key, j])),
);

export function createDefaultLimbPose() {
  const out = {};
  for (const j of LIMB_JOINTS) out[j.key] = 0;
  return out;
}

export function normalizeLimbPose(input) {
  const out = createDefaultLimbPose();
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const j of LIMB_JOINTS) {
    const raw = Number(input[j.key]);
    if (Number.isFinite(raw)) {
      out[j.key] = clamp(Math.round(raw), j.min, j.max);
    }
  }
  return out;
}

export function countActiveLimbJoints(limbPose) {
  if (!limbPose || typeof limbPose !== "object") return 0;
  let n = 0;
  for (const j of LIMB_JOINTS) {
    const v = Number(limbPose[j.key]);
    if (Number.isFinite(v) && Math.abs(v) > 0.01) n++;
  }
  return n;
}

export function hasActiveLimbPose(limbPose) {
  return countActiveLimbJoints(limbPose) > 0;
}

export function setLimbJointValue(limbPose, key, rawDeg, { mirror = false } = {}) {
  const next = normalizeLimbPose(limbPose);
  const spec = LIMB_JOINT_MAP[key];
  if (!spec) return next;
  const val = Number.isFinite(Number(rawDeg)) ? clamp(Math.round(Number(rawDeg)), spec.min, spec.max) : 0;
  next[key] = val;
  if (mirror && spec.mirrorKey && LIMB_JOINT_MAP[spec.mirrorKey]) {
    const mSpec = LIMB_JOINT_MAP[spec.mirrorKey];
    next[spec.mirrorKey] = clamp(val, mSpec.min, mSpec.max);
  }
  return next;
}

export function mirrorLimbPose(limbPose, direction = "L2R") {
  const next = normalizeLimbPose(limbPose);
  const fromSide = direction === "R2L" ? "R" : "L";
  for (const j of LIMB_JOINTS) {
    if (j.side === fromSide && j.mirrorKey) {
      const targetSpec = LIMB_JOINT_MAP[j.mirrorKey];
      next[j.mirrorKey] = clamp(next[j.key], targetSpec.min, targetSpec.max);
    }
  }
  return next;
}

function computeGroundedPelvisY(dims, landmarks, state) {
  const lm = landmarks || {
    thighLen: dims.hipY * 0.48,
    calfLen: dims.hipY * 0.43,
    ankleY: dims.H * 0.047,
    hipPivotY: dims.hipY - dims.span * 0.04,
    hipPivotX: dims.hipR * 0.46,
  };
  const footLen = clamp(dims.H * 0.145, 0.17, 0.29);
  const hipPivotY = lm.hipPivotY ?? (dims.hipY - dims.span * 0.04);
  const hipPivotX = lm.hipPivotX ?? (dims.hipR * 0.46);
  const thighLen = lm.thighLen ?? (dims.hipY * 0.48);
  const calfLen = lm.calfLen ?? (dims.hipY * 0.43);
  const ankleY = lm.ankleY ?? (dims.H * 0.047);
  const pelvRz = state.pelvisRz || 0;

  const evalSoleY = (hx, hz, kx, fx, sideSign) => {
    const pitch = hx + kx + fx;
    const soleDrop = ankleY * Math.cos(pitch)
      + (pitch >= 0 ? footLen * 0.54 * Math.sin(pitch) : footLen * 0.26 * Math.sin(-pitch));
    const verticalReach = (thighLen * Math.cos(hx) + calfLen * Math.cos(hx + kx)) * Math.cos(hz);
    return hipPivotY + sideSign * hipPivotX * Math.sin(pelvRz) - verticalReach - soleDrop;
  };

  const minSole = Math.min(
    evalSoleY(state.leg1Rx || 0, state.leg1Rz || 0, state.knee1Rx || 0, state.foot1Rx || 0, 1),
    evalSoleY(state.leg_1Rx || 0, state.leg_1Rz || 0, state.knee_1Rx || 0, state.foot_1Rx || 0, -1),
  );
  return clamp(-minSole, -dims.H * 0.55, dims.H * 0.12);
}

/**
 * Layers custom per-limb degree offsets onto a flat pose target map
 * (`computeStaticPoseTargets` / walk frame target) BEFORE frame damping/lerping,
 * guaranteeing zero per-frame angle wind-up during continuous animation loops.
 */
export function applyLimbPoseToTargets(tg, limbPose, dims = null, landmarks = null, { reground = true } = {}) {
  if (!tg || !hasActiveLimbPose(limbPose)) return tg;
  const lp = normalizeLimbPose(limbPose);

  tg.arm1Rz = clamp((tg.arm1Rz || 0) + lp.armL_lift * DEG2RAD, -0.22, 2.75);
  tg.arm1Rx = clamp((tg.arm1Rx || 0) - lp.armL_swing * DEG2RAD, -2.25, 1.35);
  tg.arm1Ry = clamp((tg.arm1Ry || 0) + lp.armL_twist * DEG2RAD, -1.65, 1.65);

  tg.arm_1Rz = clamp((tg.arm_1Rz || 0) - lp.armR_lift * DEG2RAD, -2.75, 0.22);
  tg.arm_1Rx = clamp((tg.arm_1Rx || 0) - lp.armR_swing * DEG2RAD, -2.25, 1.35);
  tg.arm_1Ry = clamp((tg.arm_1Ry || 0) - lp.armR_twist * DEG2RAD, -1.65, 1.65);

  tg.elbow1Rx = clamp((tg.elbow1Rx || 0) - lp.elbowL_bend * DEG2RAD, -2.55, 0);
  tg.elbow_1Rx = clamp((tg.elbow_1Rx || 0) - lp.elbowR_bend * DEG2RAD, -2.55, 0);

  tg.hand1Rx = clamp((tg.hand1Rx || 0) - lp.wristL_bend * DEG2RAD, -1.25, 1.25);
  tg.hand1Rz = clamp((tg.hand1Rz || 0) + lp.wristL_tilt * DEG2RAD, -0.85, 0.85);
  tg.hand_1Rx = clamp((tg.hand_1Rx || 0) - lp.wristR_bend * DEG2RAD, -1.25, 1.25);
  tg.hand_1Rz = clamp((tg.hand_1Rz || 0) - lp.wristR_tilt * DEG2RAD, -0.85, 0.85);

  tg.leg1Rx = clamp((tg.leg1Rx || 0) - lp.legL_swing * DEG2RAD, -1.95, 1.05);
  tg.leg1Rz = clamp((tg.leg1Rz || 0) + lp.legL_spread * DEG2RAD, -0.45, 1.35);
  tg.leg1Ry = clamp((tg.leg1Ry || 0) + lp.legL_twist * DEG2RAD, -1.05, 1.05);

  tg.leg_1Rx = clamp((tg.leg_1Rx || 0) - lp.legR_swing * DEG2RAD, -1.95, 1.05);
  tg.leg_1Rz = clamp((tg.leg_1Rz || 0) - lp.legR_spread * DEG2RAD, -1.35, 0.45);
  tg.leg_1Ry = clamp((tg.leg_1Ry || 0) - lp.legR_twist * DEG2RAD, -1.05, 1.05);

  tg.knee1Rx = clamp((tg.knee1Rx || 0) + lp.kneeL_bend * DEG2RAD, 0, 2.45);
  tg.knee_1Rx = clamp((tg.knee_1Rx || 0) + lp.kneeR_bend * DEG2RAD, 0, 2.45);

  tg.foot1Rx = clamp((tg.foot1Rx || 0) + lp.ankleL_bend * DEG2RAD, -0.75, 0.95);
  tg.foot_1Rx = clamp((tg.foot_1Rx || 0) + lp.ankleR_bend * DEG2RAD, -0.75, 0.95);

  tg.spineRy = clamp((tg.spineRy || 0) + lp.torso_twist * 0.45 * DEG2RAD, -0.95, 0.95);
  tg.spineRx = clamp((tg.spineRx || 0) + lp.torso_bend * 0.45 * DEG2RAD, -0.65, 0.85);
  tg.spineRz = clamp((tg.spineRz || 0) - lp.torso_tilt * 0.45 * DEG2RAD, -0.65, 0.65);

  tg.chestRy = clamp((tg.chestRy || 0) + lp.torso_twist * 0.55 * DEG2RAD, -1.05, 1.05);
  tg.chestRx = clamp((tg.chestRx || 0) + lp.torso_bend * 0.55 * DEG2RAD, -0.65, 0.85);
  tg.chestRz = clamp((tg.chestRz || 0) - lp.torso_tilt * 0.55 * DEG2RAD, -0.65, 0.65);

  tg.neckRy = clamp((tg.neckRy || 0) + lp.head_yaw * 0.35 * DEG2RAD, -1.15, 1.15);
  tg.neckRz = clamp((tg.neckRz || 0) - lp.head_roll * 0.35 * DEG2RAD, -0.65, 0.65);

  tg.headRy = clamp((tg.headRy || 0) + lp.head_yaw * 0.65 * DEG2RAD, -1.25, 1.25);
  tg.headRx = clamp((tg.headRx || 0) - lp.head_pitch * DEG2RAD, -0.80, 0.80);
  tg.headRz = clamp((tg.headRz || 0) - lp.head_roll * 0.65 * DEG2RAD, -0.65, 0.65);

  if (reground && dims) {
    const deltaY = computeGroundedPelvisY(dims, landmarks, tg);
    tg.pelvisY = dims.hipY + deltaY;
  }
  return tg;
}

/**
 * Layer custom per-limb joint angle offsets (degrees) directly onto the
 * procedural 17-bone rig (`limbs`), enforcing anatomical bounds and
 * re-grounding the lowest plantar sole to y = 0.
 *
 * Returns pelvis vertical delta `(limbs.pelvis.position.y - dims.hipY)` when dims
 * are supplied, or `0` otherwise.
 */
export function applyLimbPoseToRig(limbs, limbPose, dims = null, landmarks = null, { reground = true } = {}) {
  if (!limbs || !hasActiveLimbPose(limbPose)) {
    return dims && limbs?.pelvis ? (limbs.pelvis.position.y - dims.hipY) : 0;
  }
  const tg = {
    pelvisRz: limbs.pelvis?.rotation.z || 0,
    spineRx: limbs.spine?.rotation.x || 0,
    spineRy: limbs.spine?.rotation.y || 0,
    spineRz: limbs.spine?.rotation.z || 0,
    chestRx: limbs.chest?.rotation.x || 0,
    chestRy: limbs.chest?.rotation.y || 0,
    chestRz: limbs.chest?.rotation.z || 0,
    neckRy: limbs.neck?.rotation.y || 0,
    neckRz: limbs.neck?.rotation.z || 0,
    headRx: limbs.head?.rotation.x || 0,
    headRy: limbs.head?.rotation.y || 0,
    headRz: limbs.head?.rotation.z || 0,
    arm1Rx: limbs.arm1?.rotation.x || 0,
    arm1Ry: limbs.arm1?.rotation.y || 0,
    arm1Rz: limbs.arm1?.rotation.z || 0,
    arm_1Rx: limbs["arm-1"]?.rotation.x || 0,
    arm_1Ry: limbs["arm-1"]?.rotation.y || 0,
    arm_1Rz: limbs["arm-1"]?.rotation.z || 0,
    elbow1Rx: limbs.elbow1?.rotation.x || 0,
    elbow_1Rx: limbs["elbow-1"]?.rotation.x || 0,
    hand1Rx: limbs.hand1?.rotation.x || 0,
    hand1Rz: limbs.hand1?.rotation.z || 0,
    hand_1Rx: limbs["hand-1"]?.rotation.x || 0,
    hand_1Rz: limbs["hand-1"]?.rotation.z || 0,
    leg1Rx: limbs.leg1?.rotation.x || 0,
    leg1Ry: limbs.leg1?.rotation.y || 0,
    leg1Rz: limbs.leg1?.rotation.z || 0,
    leg_1Rx: limbs["leg-1"]?.rotation.x || 0,
    leg_1Ry: limbs["leg-1"]?.rotation.y || 0,
    leg_1Rz: limbs["leg-1"]?.rotation.z || 0,
    knee1Rx: limbs.knee1?.rotation.x || 0,
    knee_1Rx: limbs["knee-1"]?.rotation.x || 0,
    foot1Rx: limbs.foot1?.rotation.x || 0,
    foot_1Rx: limbs["foot-1"]?.rotation.x || 0,
    pelvisY: limbs.pelvis?.position.y || (dims?.hipY || 0),
  };

  applyLimbPoseToTargets(tg, limbPose, dims, landmarks, { reground });

  if (limbs.arm1) limbs.arm1.rotation.set(tg.arm1Rx, tg.arm1Ry, tg.arm1Rz);
  if (limbs["arm-1"]) limbs["arm-1"].rotation.set(tg.arm_1Rx, tg.arm_1Ry, tg.arm_1Rz);
  if (limbs.elbow1) limbs.elbow1.rotation.x = tg.elbow1Rx;
  if (limbs["elbow-1"]) limbs["elbow-1"].rotation.x = tg.elbow_1Rx;
  if (limbs.hand1) { limbs.hand1.rotation.x = tg.hand1Rx; limbs.hand1.rotation.z = tg.hand1Rz; }
  if (limbs["hand-1"]) { limbs["hand-1"].rotation.x = tg.hand_1Rx; limbs["hand-1"].rotation.z = tg.hand_1Rz; }
  if (limbs.leg1) limbs.leg1.rotation.set(tg.leg1Rx, tg.leg1Ry, tg.leg1Rz);
  if (limbs["leg-1"]) limbs["leg-1"].rotation.set(tg.leg_1Rx, tg.leg_1Ry, tg.leg_1Rz);
  if (limbs.knee1) limbs.knee1.rotation.x = tg.knee1Rx;
  if (limbs["knee-1"]) limbs["knee-1"].rotation.x = tg.knee_1Rx;
  if (limbs.foot1) limbs.foot1.rotation.x = tg.foot1Rx;
  if (limbs["foot-1"]) limbs["foot-1"].rotation.x = tg.foot_1Rx;
  if (limbs.spine) limbs.spine.rotation.set(tg.spineRx, tg.spineRy, tg.spineRz);
  if (limbs.chest) limbs.chest.rotation.set(tg.chestRx, tg.chestRy, tg.chestRz);
  if (limbs.neck) { limbs.neck.rotation.y = tg.neckRy; limbs.neck.rotation.z = tg.neckRz; }
  if (limbs.head) limbs.head.rotation.set(tg.headRx, tg.headRy, tg.headRz);
  if (reground && dims && limbs.pelvis) {
    limbs.pelvis.position.y = tg.pelvisY;
    return tg.pelvisY - dims.hipY;
  }
  return dims && limbs.pelvis ? (limbs.pelvis.position.y - dims.hipY) : 0;
}

// ---------- World-Space GLB / VRM Limb Repose Helpers ----------

export const GLB_EXT_BONES = Object.freeze({
  leftHand: ["LeftHand", "mixamorig:LeftHand"],
  rightHand: ["RightHand", "mixamorig:RightHand"],
  hips: ["Hips", "mixamorig:Hips"],
  spine: ["Spine", "mixamorig:Spine"],
  chest: ["Chest", "Spine1", "Spine2", "mixamorig:Spine1", "mixamorig:Spine2"],
  neck: ["Neck", "mixamorig:Neck"],
  head: ["Head", "mixamorig:Head"],
  leftArm: ["LeftArm", "mixamorig:LeftArm"],
  leftFore: ["LeftForeArm", "mixamorig:LeftForeArm"],
  rightArm: ["RightArm", "mixamorig:RightArm"],
  rightFore: ["RightForeArm", "mixamorig:RightForeArm"],
  leftUpLeg: ["LeftUpLeg", "mixamorig:LeftUpLeg"],
  leftLowLeg: ["LeftLeg", "mixamorig:LeftLeg"],
  leftFoot: ["LeftFoot", "mixamorig:LeftFoot"],
  leftToe: ["LeftToeBase", "mixamorig:LeftToeBase"],
  rightUpLeg: ["RightUpLeg", "mixamorig:RightUpLeg"],
  rightLowLeg: ["RightLeg", "mixamorig:RightLeg"],
  rightFoot: ["RightFoot", "mixamorig:RightFoot"],
  rightToe: ["RightToeBase", "mixamorig:RightToeBase"],
});

export const GLB_VRM_MAP = Object.freeze({
  leftArm: "leftUpperArm",
  leftFore: "leftLowerArm",
  leftHand: "leftHand",
  rightArm: "rightUpperArm",
  rightFore: "rightLowerArm",
  rightHand: "rightHand",
  leftUpLeg: "leftUpperLeg",
  leftLowLeg: "leftLowerLeg",
  leftFoot: "leftFoot",
  leftToe: "leftToes",
  rightUpLeg: "rightUpperLeg",
  rightLowLeg: "rightLowerLeg",
  rightFoot: "rightFoot",
  rightToe: "rightToes",
  hips: "hips",
  spine: "spine",
  chest: "chest",
  neck: "neck",
  head: "head",
});

export function findHumanoidBone(scene, key, vrmBoneNames = null) {
  if (!scene) return null;
  const vrmKey = GLB_VRM_MAP[key];
  const vrmName = vrmKey && vrmBoneNames ? vrmBoneNames[vrmKey] : null;
  if (vrmName) {
    const b = scene.getObjectByName(vrmName);
    if (b) return b;
  }
  const names = GLB_EXT_BONES[key] || [];
  for (const name of names) {
    const b = scene.getObjectByName(name);
    if (b) return b;
  }
  return null;
}

export function rotateBoneAroundWorldAxis(THREE, bone, worldAxis, angleRad) {
  if (!bone || !bone.parent || !Math.abs(angleRad)) return;
  const axisLenSq = worldAxis.lengthSq();
  if (!(axisLenSq > 1e-10)) return;
  const unitAxis = worldAxis.clone().divideScalar(Math.sqrt(axisLenSq));
  const deltaWorld = new THREE.Quaternion().setFromAxisAngle(unitAxis, angleRad);
  const curWorld = new THREE.Quaternion();
  const parentWorld = new THREE.Quaternion();
  bone.getWorldQuaternion(curWorld);
  bone.parent.getWorldQuaternion(parentWorld);
  const desiredWorld = deltaWorld.multiply(curWorld);
  bone.quaternion.copy(parentWorld.invert().multiply(desiredWorld));
  bone.updateMatrixWorld(true);
}

/**
 * Snapshot all Object3D / Bone local quaternions and scene root Y position so
 * multiple slider updates can cleanly reset and re-evaluate in < 0.1 ms.
 */
export function snapshotGLBRestState(scene) {
  if (!scene) return null;
  scene.updateMatrixWorld(true);
  const boneQuats = [];
  scene.traverse((obj) => {
    if (obj && obj.quaternion) {
      boneQuats.push([obj, obj.quaternion.clone()]);
    }
  });
  return {
    rootY: scene.position.y,
    boneQuats,
  };
}

export function restoreGLBRestState(scene, restState) {
  if (!scene || !restState) return;
  scene.position.y = restState.rootY;
  for (const [obj, quat] of restState.boneQuats) {
    obj.quaternion.copy(quat);
  }
  scene.updateMatrixWorld(true);
}

/**
 * Re-ground a GLB hierarchy so its lowest point sits on y = 0.
 */
export function groundGLBToFloor(THREE, scene, targetFloorY = 0) {
  if (!scene) return;
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (o.isSkinnedMesh && typeof o.computeBoundingBox === "function") {
      o.computeBoundingBox();
    }
  });
  const box = new THREE.Box3().setFromObject(scene);
  if (!box.isEmpty() && Number.isFinite(box.min.y)) {
    scene.position.y += (targetFloorY - box.min.y);
    scene.updateMatrixWorld(true);
  }
}

/**
 * Apply custom per-limb degree offsets onto any humanoid GLB/VRM rig
 * (supporting both Blender `-X = Left` and Mixamo/RPM `+X = Left` conventions)
 * by deriving lateral outward & forward axes directly from the rig's world
 * geometry and applying rotations distal-to-proximal so child bends compose
 * naturally under shoulder/hip twists and lifts.
 */
export function applyLimbPoseToGLBScene(THREE, scene, limbPose, vrmBoneNames = null, { reground = true } = {}) {
  if (!scene || !hasActiveLimbPose(limbPose)) return false;
  const lp = normalizeLimbPose(limbPose);
  scene.updateMatrixWorld(true);

  const leftArm = findHumanoidBone(scene, "leftArm", vrmBoneNames);
  const leftFore = findHumanoidBone(scene, "leftFore", vrmBoneNames);
  const leftHand = findHumanoidBone(scene, "leftHand", vrmBoneNames);
  const rightArm = findHumanoidBone(scene, "rightArm", vrmBoneNames);
  const rightFore = findHumanoidBone(scene, "rightFore", vrmBoneNames);
  const rightHand = findHumanoidBone(scene, "rightHand", vrmBoneNames);

  const leftUp = findHumanoidBone(scene, "leftUpLeg", vrmBoneNames);
  const leftLow = findHumanoidBone(scene, "leftLowLeg", vrmBoneNames);
  const leftFoot = findHumanoidBone(scene, "leftFoot", vrmBoneNames);
  const leftToe = findHumanoidBone(scene, "leftToe", vrmBoneNames);
  const rightUp = findHumanoidBone(scene, "rightUpLeg", vrmBoneNames);
  const rightLow = findHumanoidBone(scene, "rightLowLeg", vrmBoneNames);
  const rightFoot = findHumanoidBone(scene, "rightFoot", vrmBoneNames);
  const rightToe = findHumanoidBone(scene, "rightToe", vrmBoneNames);

  const spine = findHumanoidBone(scene, "spine", vrmBoneNames);
  const chest = findHumanoidBone(scene, "chest", vrmBoneNames);
  const neck = findHumanoidBone(scene, "neck", vrmBoneNames);
  const head = findHumanoidBone(scene, "head", vrmBoneNames);

  const worldUp = new THREE.Vector3(0, 1, 0);
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();

  // Determine anatomical forward axis from toe/foot direction if unambiguous, else +Z
  let forward = new THREE.Vector3(0, 0, 1);
  if (leftFoot && leftToe) {
    leftFoot.getWorldPosition(tmpA);
    leftToe.getWorldPosition(tmpB);
    tmpB.sub(tmpA);
    tmpB.y = 0;
    if (tmpB.lengthSq() > 1e-6) {
      forward.copy(tmpB).normalize();
    }
  } else if (rightFoot && rightToe) {
    rightFoot.getWorldPosition(tmpA);
    rightToe.getWorldPosition(tmpB);
    tmpB.sub(tmpA);
    tmpB.y = 0;
    if (tmpB.lengthSq() > 1e-6) {
      forward.copy(tmpB).normalize();
    }
  }

  // `+X` right-handed lateral basis vector relative to `up` & `forward`:
  // For standard `forward = (0,0,1)`, `lateralPlus = (+1, 0, 0)`.
  const lateralPlus = new THREE.Vector3().crossVectors(worldUp, forward).normalize();

  // Body X center for automatic Blender (-X Left) vs Mixamo (+X Left) side sign detection
  const centerVec = new THREE.Vector3();
  let centerCount = 0;
  for (const b of [leftArm, rightArm, leftUp, rightUp]) {
    if (b) {
      b.getWorldPosition(tmpA);
      centerVec.add(tmpA);
      centerCount++;
    }
  }
  const bodyCenter = centerCount > 0 ? centerVec.divideScalar(centerCount) : new THREE.Vector3(0, 0, 0);

  const sideSignOf = (bone, childBone, fallbackSign) => {
    if (bone) {
      bone.getWorldPosition(tmpA);
      const dot = tmpA.sub(bodyCenter).dot(lateralPlus);
      if (Math.abs(dot) > 0.02) return dot >= 0 ? 1 : -1;
    }
    if (childBone) {
      childBone.getWorldPosition(tmpA);
      const cDot = tmpA.sub(bodyCenter).dot(lateralPlus);
      if (Math.abs(cDot) > 0.01) return cDot >= 0 ? 1 : -1;
    }
    return fallbackSign;
  };

  let applied = false;

  // 1. Axial Spine / Chest / Neck / Head (distal head -> neck -> chest -> spine)
  if (head) {
    rotateBoneAroundWorldAxis(THREE, head, worldUp, lp.head_yaw * 0.65 * DEG2RAD);
    rotateBoneAroundWorldAxis(THREE, head, lateralPlus.clone().negate(), lp.head_pitch * DEG2RAD);
    rotateBoneAroundWorldAxis(THREE, head, forward, -lp.head_roll * 0.65 * DEG2RAD);
    applied = true;
  }
  if (neck) {
    rotateBoneAroundWorldAxis(THREE, neck, worldUp, lp.head_yaw * 0.35 * DEG2RAD);
    rotateBoneAroundWorldAxis(THREE, neck, forward, -lp.head_roll * 0.35 * DEG2RAD);
    applied = true;
  }
  if (chest) {
    rotateBoneAroundWorldAxis(THREE, chest, worldUp, lp.torso_twist * 0.55 * DEG2RAD);
    rotateBoneAroundWorldAxis(THREE, chest, lateralPlus, lp.torso_bend * 0.55 * DEG2RAD);
    rotateBoneAroundWorldAxis(THREE, chest, forward, -lp.torso_tilt * 0.55 * DEG2RAD);
    applied = true;
  }
  if (spine) {
    rotateBoneAroundWorldAxis(THREE, spine, worldUp, lp.torso_twist * 0.45 * DEG2RAD);
    rotateBoneAroundWorldAxis(THREE, spine, lateralPlus, lp.torso_bend * 0.45 * DEG2RAD);
    rotateBoneAroundWorldAxis(THREE, spine, forward, -lp.torso_tilt * 0.45 * DEG2RAD);
    applied = true;
  }

  // 2. Arms: distal-to-proximal (`Hand -> ForeArm -> Arm`) so bends carry cleanly with shoulder swing/lift/twist
  const applyArmSide = (armBone, foreBone, handBone, sideKey, fallbackSign) => {
    if (!armBone) return false;
    const sideSign = sideSignOf(armBone, foreBone, fallbackSign);
    const lift = lp[`arm${sideKey}_lift`];
    const swing = lp[`arm${sideKey}_swing`];
    const twist = lp[`arm${sideKey}_twist`];
    const elb = Math.max(0, lp[`elbow${sideKey}_bend`]);
    const wBend = lp[`wrist${sideKey}_bend`];
    const wTilt = lp[`wrist${sideKey}_tilt`];

    // Measure current standing bone axis for shoulder twist and arm orientation
    const twistAxis = new THREE.Vector3(0, -1, 0);
    if (foreBone) {
      armBone.getWorldPosition(tmpA);
      foreBone.getWorldPosition(tmpB);
      const d = tmpB.sub(tmpA);
      if (d.lengthSq() > 1e-8) twistAxis.copy(d).normalize();
    }

    // Current flexion plane axis (`-lateralPlus` rotated by any pre-existing shoulder abduction/lift)
    const swingAxis = lateralPlus.clone().negate();
    const bendAxis = swingAxis.clone();
    if (foreBone) {
      armBone.getWorldPosition(tmpA);
      foreBone.getWorldPosition(tmpB);
      const curDir = tmpB.sub(tmpA);
      if (curDir.lengthSq() > 1e-8) {
        curDir.normalize();
        const fAxis = new THREE.Vector3().crossVectors(curDir, forward);
        if (fAxis.lengthSq() > 1e-6) {
          fAxis.normalize();
          const testFwd = new THREE.Vector3().crossVectors(fAxis, curDir);
          if (testFwd.dot(forward) < 0) fAxis.negate();
          bendAxis.copy(fAxis);
        }
      }
    }
    if (handBone && (wBend || wTilt)) {
      rotateBoneAroundWorldAxis(THREE, handBone, bendAxis, wBend * DEG2RAD);
      rotateBoneAroundWorldAxis(THREE, handBone, forward, sideSign * wTilt * DEG2RAD);
    }
    if (foreBone && elb > 0) {
      rotateBoneAroundWorldAxis(THREE, foreBone, bendAxis, elb * DEG2RAD);
    }

    if (twist) rotateBoneAroundWorldAxis(THREE, armBone, twistAxis, sideSign * twist * DEG2RAD);
    if (lift) rotateBoneAroundWorldAxis(THREE, armBone, forward, sideSign * lift * DEG2RAD);
    if (swing) rotateBoneAroundWorldAxis(THREE, armBone, swingAxis, swing * DEG2RAD);
    return true;
  };

  if (applyArmSide(leftArm, leftFore, leftHand, "L", -1)) applied = true;
  if (applyArmSide(rightArm, rightFore, rightHand, "R", 1)) applied = true;

  // 3. Legs: distal-to-proximal (`Foot -> LowLeg -> UpLeg`) so knee bends carry naturally with hip swings
  const applyLegSide = (upBone, lowBone, footBone, sideKey, fallbackSign) => {
    if (!upBone) return false;
    const sideSign = sideSignOf(upBone, lowBone, fallbackSign);
    const swing = lp[`leg${sideKey}_swing`];
    const spread = lp[`leg${sideKey}_spread`];
    const twist = lp[`leg${sideKey}_twist`];
    const knee = Math.max(0, lp[`knee${sideKey}_bend`]);
    const ankle = lp[`ankle${sideKey}_bend`];

    const swingAxis = lateralPlus.clone().negate();
    const kneeAxis = lateralPlus.clone(); // positive rotation sends hanging (-Y) calf toward (-Z) backward!

    const twistAxis = new THREE.Vector3(0, -1, 0);
    if (lowBone) {
      upBone.getWorldPosition(tmpA);
      lowBone.getWorldPosition(tmpB);
      const d = tmpB.sub(tmpA);
      if (d.lengthSq() > 1e-8) twistAxis.copy(d).normalize();
    }

    if (footBone && ankle) {
      rotateBoneAroundWorldAxis(THREE, footBone, kneeAxis, ankle * DEG2RAD);
    }
    if (lowBone && knee > 0) {
      rotateBoneAroundWorldAxis(THREE, lowBone, kneeAxis, knee * DEG2RAD);
    }
    if (twist) rotateBoneAroundWorldAxis(THREE, upBone, twistAxis, sideSign * twist * DEG2RAD);
    if (spread) rotateBoneAroundWorldAxis(THREE, upBone, forward, sideSign * spread * DEG2RAD);
    if (swing) rotateBoneAroundWorldAxis(THREE, upBone, swingAxis, swing * DEG2RAD);
    return true;
  };

  if (applyLegSide(leftUp, leftLow, leftFoot, "L", -1)) applied = true;
  if (applyLegSide(rightUp, rightLow, rightFoot, "R", 1)) applied = true;

  if (applied && reground) {
    groundGLBToFloor(THREE, scene, 0);
  }
  return applied;
}

/**
 * Clone every BufferGeometry inside a SkeletonUtils-cloned GLB hierarchy so
 * FFD measurement grading or pedestal cleanup never mutates cached glTF assets.
 */
export function cloneGLBGeometries(scene) {
  if (!scene) return scene;
  scene.traverse((o) => {
    if (o.isMesh && o.geometry && typeof o.geometry.clone === "function") {
      o.geometry = o.geometry.clone();
    }
  });
  return scene;
}

export function reposeBoneToWorldDirection(THREE, bone, childBone, targetDir) {
  if (!bone || !childBone || !bone.parent) return false;
  const bonePos = new THREE.Vector3();
  const childPos = new THREE.Vector3();
  bone.getWorldPosition(bonePos);
  childBone.getWorldPosition(childPos);

  const currentDir = childPos.sub(bonePos);
  const len = currentDir.length();
  if (!(len > 1e-6)) return false;
  currentDir.divideScalar(len);

  const tLenSq = targetDir.lengthSq();
  if (!(tLenSq > 1e-10)) return false;
  const normTarget = targetDir.clone().divideScalar(Math.sqrt(tLenSq));

  const correction = new THREE.Quaternion().setFromUnitVectors(currentDir, normTarget);
  const curWorld = new THREE.Quaternion();
  const parentWorld = new THREE.Quaternion();
  bone.getWorldQuaternion(curWorld);
  bone.parent.getWorldQuaternion(parentWorld);
  const desiredWorld = correction.multiply(curWorld);
  bone.quaternion.copy(parentWorld.invert().multiply(desiredWorld));
  bone.updateMatrixWorld(true);
  return true;
}

/**
 * Bring A/T-pose humanoid GLB arms down into a garment-ready standing posture.
 */
export function reposeGLBArmsStanding(THREE, scene, vrmBoneNames = null) {
  const leftArm = findHumanoidBone(scene, "leftArm", vrmBoneNames);
  const leftFore = findHumanoidBone(scene, "leftFore", vrmBoneNames);
  const leftHand = findHumanoidBone(scene, "leftHand", vrmBoneNames);
  const rightArm = findHumanoidBone(scene, "rightArm", vrmBoneNames);
  const rightFore = findHumanoidBone(scene, "rightFore", vrmBoneNames);
  const rightHand = findHumanoidBone(scene, "rightHand", vrmBoneNames);
  if (!leftArm || !leftFore || !rightArm || !rightFore) return false;

  const reposeArm = (armBone, foreBone, handBone) => {
    const pA = new THREE.Vector3();
    const pF = new THREE.Vector3();
    armBone.getWorldPosition(pA);
    foreBone.getWorldPosition(pF);
    const dir = pF.sub(pA);
    if (!(dir.lengthSq() > 1e-10)) return false;
    dir.normalize();
    const sideSign = Math.abs(dir.x) > 0.02
      ? Math.sign(dir.x)
      : (pA.x >= 0 ? 1 : -1);
    const target = new THREE.Vector3(sideSign * 0.10, -1.0, dir.z * 0.10);
    const armOk = reposeBoneToWorldDirection(THREE, armBone, foreBone, target);
    if (armOk && handBone) {
      reposeBoneToWorldDirection(THREE, foreBone, handBone, target);
    }
    return armOk;
  };

  scene.updateMatrixWorld(true);
  return reposeArm(leftArm, leftFore, leftHand) && reposeArm(rightArm, rightFore, rightHand);
}

const ARM_SKIN_BONE_RE = /arm|forearm|hand|wrist|finger|thumb|index|middle|ring|pinky/i;

export function computeSkinnedArmWeights(mesh) {
  if (
    !mesh?.isSkinnedMesh
    || !mesh.skeleton?.bones
    || !mesh.geometry?.attributes?.skinIndex
    || !mesh.geometry?.attributes?.skinWeight
  ) {
    return null;
  }
  const isArmBone = mesh.skeleton.bones.map((b) => ARM_SKIN_BONE_RE.test(b?.name || ""));
  if (!isArmBone.some(Boolean)) return null;
  const si = mesh.geometry.attributes.skinIndex;
  const sw = mesh.geometry.attributes.skinWeight;
  const out = new Float32Array(si.count);
  for (let i = 0; i < si.count; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) {
      const bw = sw.getComponent(i, k);
      if (bw > 0 && isArmBone[si.getComponent(i, k)]) w += bw;
    }
    out[i] = Math.min(1, w);
  }
  return out;
}

export function buildTorsoEnvelopeProfile(dims) {
  const { hipR, waistR, chestR, hipY, shoulderY, span, female } = dims;
  const neckR = dims.neckR || chestR * 0.35;
  return [
    [hipR * 0.55, hipY - span * 0.16],
    [hipR * 0.98, hipY],
    [hipR, hipY + span * 0.05],
    [hipR * 0.94, hipY + span * 0.22],
    [waistR, hipY + span * 0.44],
    [waistR * 1.07, hipY + span * 0.58],
    [chestR * (female ? 0.98 : 1.02), hipY + span * 0.76],
    [chestR * (female ? 0.9 : 1.06), shoulderY - span * 0.03],
    [neckR * 1.15, shoulderY + span * 0.02],
  ];
}

/**
 * Fits a humanoid SkinnedMesh torso smoothly into its graded elliptical
 * garment envelope (with Z-center alignment and zero disturbance to arms,
 * hands, knees, or head) so tailored garments drape with zero poke-through.
 */
export function applySkinnedTorsoEnvelope(THREE, mesh, dims, armWeights, profile) {
  const pos = mesh?.geometry?.attributes?.position;
  if (!pos || !dims || !armWeights || !Array.isArray(profile) || profile.length < 2) return false;

  const zScale = dims.female ? 0.72 : 0.78;
  const legLen = dims.legLen || Math.max(0.35, dims.hipY - (dims.H || 1.67) * 0.05);
  const yStart = dims.hipY - legLen * 0.28;
  const yEnd = dims.shoulderY - dims.span * 0.01;
  if (!(yEnd > yStart + 0.05)) return false;

  const interpProfileR = (y) => {
    if (y <= profile[0][1]) {
      const t = clamp((dims.hipY - y) / Math.max(0.05, legLen * 0.30), 0, 1);
      return dims.hipR * (1 - 0.20 * t);
    }
    for (let k = 0; k < profile.length - 1; k++) {
      const [r0, y0] = profile[k];
      const [r1, y1] = profile[k + 1];
      if (y >= y0 && y <= y1) {
        const t = (y - y0) / Math.max(1e-5, y1 - y0);
        return r0 + (r1 - r0) * t;
      }
    }
    return profile[profile.length - 1][0];
  };

  const N = 20;
  const v = new THREE.Vector3();
  const slices = [];
  for (let s = 0; s <= N; s++) {
    const sy = yStart + (yEnd - yStart) * (s / N);
    const rTarget = interpProfileR(sy) * 0.92;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, cnt = 0;
    for (let i = 0; i < pos.count; i++) {
      if (armWeights[i] > 0.25) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      if (Math.abs(v.y - sy) > 0.028) continue;
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.z < minZ) minZ = v.z;
      if (v.z > maxZ) maxZ = v.z;
      cnt++;
    }
    if (!cnt) {
      slices.push({ y: sy, cz: 0, sx: 1, sz: 1 });
      continue;
    }
    const cz = 0.5 * (minZ + maxZ);
    const hx = Math.max(0.02, Math.abs(minX), Math.abs(maxX));
    const hz = Math.max(0.02, 0.5 * (maxZ - minZ));
    slices.push({
      y: sy,
      cz,
      sx: clamp(rTarget / hx, 0.45, 1.22),
      sz: clamp((rTarget * zScale) / hz, 0.45, 1.22),
    });
  }

  for (let pass = 0; pass < 1; pass++) {
    const next = slices.map((sl) => ({ ...sl }));
    for (let k = 1; k < slices.length - 1; k++) {
      next[k].cz = 0.25 * slices[k - 1].cz + 0.5 * slices[k].cz + 0.25 * slices[k + 1].cz;
      next[k].sx = 0.25 * slices[k - 1].sx + 0.5 * slices[k].sx + 0.25 * slices[k + 1].sx;
      next[k].sz = 0.25 * slices[k - 1].sz + 0.5 * slices[k].sz + 0.25 * slices[k + 1].sz;
    }
    for (let k = 0; k < slices.length; k++) slices[k] = next[k];
  }

  const topFade = Math.min(0.045, Math.max(0.015, ((dims.neckTopY || (dims.H || 1.67) * 0.85) - yEnd) * 0.65));
  const invMat = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
  let touched = false;
  for (let i = 0; i < pos.count; i++) {
    const torsoFactor = 1 - armWeights[i];
    if (torsoFactor <= 1e-4) continue;
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    let yEnv = 1;
    if (v.y < yStart) {
      const t = Math.max(0, 1 - (yStart - v.y) / 0.10);
      yEnv = 0.5 * (1 - Math.cos(t * Math.PI));
    } else if (v.y > yEnd) {
      const t = Math.max(0, 1 - (v.y - yEnd) / topFade);
      yEnv = 0.5 * (1 - Math.cos(t * Math.PI));
    }
    const eff = torsoFactor * yEnv;
    if (eff <= 1e-4) continue;
    const u = clamp(((v.y - yStart) / (yEnd - yStart)) * N, 0, N);
    const k0 = Math.min(N - 1, Math.floor(u));
    const f = u - k0;
    const s0 = slices[k0];
    const s1 = slices[k0 + 1];
    const cz = s0.cz + (s1.cz - s0.cz) * f;
    const sxRaw = s0.sx + (s1.sx - s0.sx) * f;
    const szRaw = s0.sz + (s1.sz - s0.sz) * f;
    v.x *= 1 + (sxRaw - 1) * eff;
    v.z = (v.z - cz * eff) * (1 + (szRaw - 1) * eff);
    v.applyMatrix4(invMat);
    pos.setXYZ(i, v.x, v.y, v.z);
    touched = true;
  }
  if (touched) {
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  }
  return touched;
}

/**
 * Pure Three-injected FFD lattice grading so bundled or custom GLB meshes scale
 * radially/laterally to match XXS-6XL & user body measurements in 3D Preview.
 */
export function applyFFDToGLBScene(THREE, scene, dims) {
  if (!scene || !dims) return false;
  scene.updateMatrixWorld(true);
  const legLen = dims.legLen || Math.max(0.35, dims.hipY - (dims.H || 1.67) * 0.05);
  const regions = [
    { name: "hip", target: dims.hipR, y: dims.hipY, axis: "radial" },
    { name: "waist", target: dims.waistR, y: dims.hipY + dims.span * 0.44, axis: "radial" },
    { name: "bust", target: dims.chestR, y: dims.hipY + dims.span * 0.76, axis: "radial" },
    { name: "shoulder", target: dims.shoulderHalf, y: dims.shoulderY - dims.span * 0.03, axis: "lateral" },
    { name: "thigh", target: dims.thighR, y: dims.hipY - legLen * 0.15, axis: "radial" },
  ];
  const zScale = dims.female ? 0.72 : 0.78;
  const raycaster = new THREE.Raycaster();
  const far = 3;
  const radialHeights = regions.filter((r) => r.axis !== "lateral").map((r) => r.y).filter(Number.isFinite);
  const lateralHeights = regions.filter((r) => r.axis === "lateral").map((r) => r.y).filter(Number.isFinite);

  const buildSliceMesh = (heights, excludeArmSkin) => {
    if (!heights.length) return null;
    let minTargetY = Infinity;
    let maxTargetY = -Infinity;
    for (const hy of heights) {
      if (hy < minTargetY) minTargetY = hy;
      if (hy > maxTargetY) maxTargetY = hy;
    }
    if (!Number.isFinite(minTargetY)) return null;
    const eps = 1e-4;
    const positions = [];
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    scene.traverse((mesh) => {
      if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return;
      const armW = excludeArmSkin ? computeSkinnedArmWeights(mesh) : null;
      const pos = mesh.geometry.attributes.position;
      const idx = mesh.geometry.index;
      const mw = mesh.matrixWorld;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        if (armW && (armW[i0] > 0.25 || armW[i1] > 0.25 || armW[i2] > 0.25)) continue;
        v0.fromBufferAttribute(pos, i0).applyMatrix4(mw);
        v1.fromBufferAttribute(pos, i1).applyMatrix4(mw);
        v2.fromBufferAttribute(pos, i2).applyMatrix4(mw);
        const lo = Math.min(v0.y, v1.y, v2.y) - eps;
        const hi = Math.max(v0.y, v1.y, v2.y) + eps;
        if (hi < minTargetY || lo > maxTargetY) continue;
        let hitBand = false;
        for (let k = 0; k < heights.length; k++) {
          const hy = heights[k];
          if (hy >= lo && hy <= hi) { hitBand = true; break; }
        }
        if (!hitBand) continue;
        positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
      }
    });
    if (!positions.length) return null;
    const sliceGeo = new THREE.BufferGeometry();
    sliceGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const sliceMesh = new THREE.Mesh(sliceGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    sliceMesh.updateMatrixWorld(true);
    return sliceMesh;
  };

  const torsoSliceMesh = buildSliceMesh(radialHeights, true);
  const shoulderSliceMesh = buildSliceMesh(lateralHeights, false);

  const measureRadiusAtY = (y) => {
    if (!torsoSliceMesh) return null;
    let maxR = null;
    for (let i = 0; i < 12; i++) {
      const th = (i / 12) * Math.PI * 2;
      const dx = Math.sin(th);
      const dz = Math.cos(th) * zScale;
      const dl = Math.hypot(dx, dz) || 1;
      const ox = (dx / dl) * far;
      const oz = (dz / dl) * far;
      const origin = new THREE.Vector3(ox, y, oz);
      const dir = new THREE.Vector3(-ox, 0, -oz).normalize();
      raycaster.set(origin, dir);
      const hits = raycaster.intersectObject(torsoSliceMesh, false);
      if (!hits.length) continue;
      const r = far - hits[0].distance;
      if (r > 0 && (maxR === null || r > maxR)) maxR = r;
    }
    return maxR;
  };

  const measureHalfWidthAtY = (y) => {
    if (!shoulderSliceMesh) return null;
    let maxR = null;
    for (const sign of [-1, 1]) {
      raycaster.set(new THREE.Vector3(sign * far, y, 0), new THREE.Vector3(-sign, 0, 0));
      const hits = raycaster.intersectObject(shoulderSliceMesh, false);
      if (!hits.length) continue;
      const r = far - hits[0].distance;
      if (r > 0 && (maxR === null || r > maxR)) maxR = r;
    }
    return maxR;
  };

  let scales;
  try {
    scales = regions.map((r) => {
      const slice = r.axis === "lateral" ? shoulderSliceMesh : torsoSliceMesh;
      const measured = !slice ? null : (r.axis === "lateral" ? measureHalfWidthAtY(r.y) : measureRadiusAtY(r.y));
      return measured && measured > 1e-4 && Number.isFinite(r.target) ? clamp(r.target / measured, 0.65, 1.55) : 1;
    });
  } finally {
    if (torsoSliceMesh) {
      torsoSliceMesh.geometry?.dispose();
      torsoSliceMesh.material?.dispose();
    }
    if (shoulderSliceMesh) {
      shoulderSliceMesh.geometry?.dispose();
      shoulderSliceMesh.material?.dispose();
    }
  }

  const BAND_HALF = 0.12;
  const falloff = (dy) => {
    const t = Math.min(1, Math.abs(dy) / BAND_HALF);
    return t >= 1 ? 0 : 0.5 * (1 + Math.cos(t * Math.PI));
  };

  const v = new THREE.Vector3();
  const invMat = new THREE.Matrix4();
  const torsoProf = buildTorsoEnvelopeProfile(dims);
  scene.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.attributes?.position;
    if (!pos) return;
    const armW = computeSkinnedArmWeights(mesh);
    if (mesh.isSkinnedMesh && armW) {
      applySkinnedTorsoEnvelope(THREE, mesh, dims, armW, torsoProf);
      return;
    }
    invMat.copy(mesh.matrixWorld).invert();
    let touched = false;
    for (let i = 0; i < pos.count; i++) {
      const torsoFactor = armW ? 1 - armW[i] : 1;
      if (torsoFactor <= 1e-4) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      let rNum = 0, rDen = 0, lNum = 0, lDen = 0;
      for (let r = 0; r < regions.length; r++) {
        const w = falloff(v.y - regions[r].y);
        if (w === 0) continue;
        const sc = scales[r];
        if (regions[r].axis === "radial") { rNum += w * sc; rDen += w; }
        else { lNum += w * sc; lDen += w; }
      }
      if (rDen === 0 && lDen === 0) continue;
      touched = true;
      if (rDen > 0) { const s = 1 + (rNum / rDen - 1) * torsoFactor; v.x *= s; v.z *= s; }
      if (lDen > 0) { const s = 1 + (lNum / lDen - 1) * torsoFactor; v.x *= s; }
      v.applyMatrix4(invMat);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    if (touched) {
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  });
  return true;
}

/**
 * Synchronizes a standing-reposed GLB skeleton onto the live world transforms of
 * the procedural 17-bone rig (`limbs`) so walk, catwalk, static poses, and limb
 * sliders animate the GLB avatar in exact lockstep with 3D Preview's skinned garments.
 */
export function syncGLBSceneToProceduralLimbs(THREE, scene, restState, limbs, dims, vrmBoneNames = null) {
  if (!scene || !restState || !limbs || !dims) return false;
  restoreGLBRestState(scene, restState);
  limbs.pelvis?.updateMatrixWorld(true);

  const hips = findHumanoidBone(scene, "hips", vrmBoneNames);
  const spine = findHumanoidBone(scene, "spine", vrmBoneNames);
  const chest = findHumanoidBone(scene, "chest", vrmBoneNames);
  const neck = findHumanoidBone(scene, "neck", vrmBoneNames);
  const head = findHumanoidBone(scene, "head", vrmBoneNames);

  const leftArm = findHumanoidBone(scene, "leftArm", vrmBoneNames);
  const leftFore = findHumanoidBone(scene, "leftFore", vrmBoneNames);
  const leftHand = findHumanoidBone(scene, "leftHand", vrmBoneNames);
  const rightArm = findHumanoidBone(scene, "rightArm", vrmBoneNames);
  const rightFore = findHumanoidBone(scene, "rightFore", vrmBoneNames);
  const rightHand = findHumanoidBone(scene, "rightHand", vrmBoneNames);

  const leftUp = findHumanoidBone(scene, "leftUpLeg", vrmBoneNames);
  const leftLow = findHumanoidBone(scene, "leftLowLeg", vrmBoneNames);
  const leftFoot = findHumanoidBone(scene, "leftFoot", vrmBoneNames);
  const rightUp = findHumanoidBone(scene, "rightUpLeg", vrmBoneNames);
  const rightLow = findHumanoidBone(scene, "rightLowLeg", vrmBoneNames);
  const rightFoot = findHumanoidBone(scene, "rightFoot", vrmBoneNames);

  // Snapshot rest world quaternions of axial bones BEFORE rotating parent bones
  const axialPairs = [
    [hips, limbs.pelvis],
    [spine, limbs.spine],
    [chest, limbs.chest],
    [neck, limbs.neck],
    [head, limbs.head],
  ].filter(([glbB, procB]) => Boolean(glbB && procB));

  const axialRestQuats = axialPairs.map(([glbB]) => {
    const q = new THREE.Quaternion();
    glbB.getWorldQuaternion(q);
    return q;
  });

  // Determine lateral sides before limbs rotate so `+X` GLB always follows `+X` garments (`arm1`/`leg1`)
  const pBone = (b) => {
    const out = new THREE.Vector3();
    b.getWorldPosition(out);
    return out;
  };

  let centerX = 0;
  if (leftUp && rightUp) centerX = (pBone(leftUp).x + pBone(rightUp).x) * 0.5;
  else if (leftArm && rightArm) centerX = (pBone(leftArm).x + pBone(rightArm).x) * 0.5;

  const armSideIsPlus = (armB, foreB, fallback) => {
    if (!armB) return fallback;
    const ax = pBone(armB).x;
    if (Math.abs(ax - centerX) > 0.04) return ax >= centerX;
    if (foreB) return pBone(foreB).x >= centerX;
    return fallback;
  };
  let leftArmMapsToPlus = armSideIsPlus(leftArm, leftFore, false);
  if (leftArm && rightArm) {
    const lx = Math.abs(pBone(leftArm).x - centerX) > 0.04 ? pBone(leftArm).x : (leftFore ? pBone(leftFore).x : -1);
    const rx = Math.abs(pBone(rightArm).x - centerX) > 0.04 ? pBone(rightArm).x : (rightFore ? pBone(rightFore).x : 1);
    leftArmMapsToPlus = lx >= rx;
  }

  let leftLegMapsToPlus = false;
  if (leftUp && rightUp) {
    leftLegMapsToPlus = pBone(leftUp).x >= pBone(rightUp).x;
  } else if (leftUp) {
    leftLegMapsToPlus = pBone(leftUp).x >= centerX;
  }

  // Root translation follows pelvis bounce & lateral sway while keeping resting sole clearance
  const pelX = limbs.pelvis?.position?.x;
  const pelY = limbs.pelvis?.position?.y;
  scene.position.x = Number.isFinite(pelX) ? pelX : 0;
  scene.position.y = restState.rootY + ((Number.isFinite(pelY) ? pelY : dims.hipY) - dims.hipY);
  scene.updateMatrixWorld(true);

  const procWorldQ = new THREE.Quaternion();
  const parentWorldQ = new THREE.Quaternion();
  axialPairs.forEach(([glbB, procB], idx) => {
    if (!glbB.parent) return;
    procB.getWorldQuaternion(procWorldQ);
    const desiredWorld = procWorldQ.multiply(axialRestQuats[idx]);
    glbB.parent.getWorldQuaternion(parentWorldQ);
    glbB.quaternion.copy(parentWorldQ.invert().multiply(desiredWorld));
    glbB.updateMatrixWorld(true);
  });

  const syncArm = (glbArm, glbFore, glbHand, procArm, procElbow, procHand) => {
    if (!glbArm || !glbFore || !procArm || !procElbow || !procHand) return;
    const armTarget = pBone(procElbow).sub(pBone(procArm));
    const foreTarget = pBone(procHand).sub(pBone(procElbow));
    if (armTarget.lengthSq() > 1e-8) {
      reposeBoneToWorldDirection(THREE, glbArm, glbFore, armTarget);
      if (Math.abs(procArm.rotation.y || 0) > 1e-4) {
        rotateBoneAroundWorldAxis(THREE, glbArm, armTarget, procArm.rotation.y);
      }
    }
    if (foreTarget.lengthSq() > 1e-8) {
      if (glbHand) {
        reposeBoneToWorldDirection(THREE, glbFore, glbHand, foreTarget);
      }
    }
    if (glbHand && (Math.abs(procHand.rotation.x || 0) > 1e-4 || Math.abs(procHand.rotation.z || 0) > 1e-4)) {
      const lat = new THREE.Vector3(1, 0, 0);
      if (procHand.rotation.x) rotateBoneAroundWorldAxis(THREE, glbHand, lat, procHand.rotation.x);
      if (procHand.rotation.z) rotateBoneAroundWorldAxis(THREE, glbHand, new THREE.Vector3(0, 0, 1), procHand.rotation.z);
    }
  };

  if (leftArmMapsToPlus) {
    syncArm(leftArm, leftFore, leftHand, limbs.arm1, limbs.elbow1, limbs.hand1);
    syncArm(rightArm, rightFore, rightHand, limbs["arm-1"], limbs["elbow-1"], limbs["hand-1"]);
  } else {
    syncArm(rightArm, rightFore, rightHand, limbs.arm1, limbs.elbow1, limbs.hand1);
    syncArm(leftArm, leftFore, leftHand, limbs["arm-1"], limbs["elbow-1"], limbs["hand-1"]);
  }

  const syncLeg = (glbUp, glbLow, glbFoot, procLeg, procKnee, procFoot) => {
    if (!glbUp || !glbLow || !procLeg || !procKnee || !procFoot) return;
    const thighTarget = pBone(procKnee).sub(pBone(procLeg));
    const calfTarget = pBone(procFoot).sub(pBone(procKnee));
    if (thighTarget.lengthSq() > 1e-8) {
      reposeBoneToWorldDirection(THREE, glbUp, glbLow, thighTarget);
      if (Math.abs(procLeg.rotation.y || 0) > 1e-4) {
        rotateBoneAroundWorldAxis(THREE, glbUp, thighTarget, procLeg.rotation.y);
      }
    }
    if (calfTarget.lengthSq() > 1e-8 && glbFoot) {
      reposeBoneToWorldDirection(THREE, glbLow, glbFoot, calfTarget);
    }
    if (glbFoot && Math.abs(procFoot.rotation.x || 0) > 1e-4) {
      rotateBoneAroundWorldAxis(THREE, glbFoot, new THREE.Vector3(1, 0, 0), procFoot.rotation.x);
    }
  };

  if (leftLegMapsToPlus) {
    syncLeg(leftUp, leftLow, leftFoot, limbs.leg1, limbs.knee1, limbs.foot1);
    syncLeg(rightUp, rightLow, rightFoot, limbs["leg-1"], limbs["knee-1"], limbs["foot-1"]);
  } else {
    syncLeg(rightUp, rightLow, rightFoot, limbs.leg1, limbs.knee1, limbs.foot1);
    syncLeg(leftUp, leftLow, leftFoot, limbs["leg-1"], limbs["knee-1"], limbs["foot-1"]);
  }

  scene.updateMatrixWorld(true);
  return true;
}
