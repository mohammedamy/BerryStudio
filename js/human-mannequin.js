import {
  getHairHighlightSpec,
  getHairLengthSpec,
  getHairTypeSpec,
  getHeadwearFabricSpec,
  getHeadwearLengthSpec,
  getHeadwearSpec,
  hexToInt,
} from "./mannequin-styling.js";
import { applyBlenderSculptDeltas } from "./blender-mannequin-sculpt.js";
import { applyLimbPoseToTargets, computeSkinnedArmWeights, findHumanoidBone, hasActiveLimbPose } from "./mannequin-limb-pose.js";

/* ============================================================
   Unified Lifelike Human Mannequin — BerryStudio 3D System
   Shared between 3D Preview (js/three-view.js) and Cloth Lab
   (cloth-lab/src/body/Avatar.jsx).

   Generates a single continuous, watertight, 2-manifold human
   body surface (feet -> legs -> groin cobordism -> pelvis ->
   sculpted torso -> shoulder cobordism -> arms/hands + neck/head)
   bound to an articulated 17-bone humanoid skeleton with smooth
   4-bone linear-blend skinning, refined facial details, and
   category-specific studio hairstyles.
   ============================================================ */

export const HUMAN_SKIN_PALETTE = {
  women: 0xdca98e,
  men: 0xcb9578,
  girls: 0xe3b59b,
  boys: 0xd5a286,
};

export const HUMAN_HAIR_PALETTE = {
  women: 0x261812,
  men: 0x201610,
  girls: 0x3b2416,
  boys: 0x2a1c13,
};

const cm = (v) => v * 0.01;
const radiusFromCirc = (circ) => cm(circ) / (2 * Math.PI);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function bumpWindow(x, center, halfWidth) {
  const d = Math.abs(x - center);
  return d >= halfWidth ? 0 : 0.5 * (1 + Math.cos((Math.PI * d) / halfWidth));
}

export function femaleTorsoSculpt(d) {
  const { hipY, span, chestR, waistR, hipR, kid } = d;
  const m = d.morph || null;
  const bustScale = m && m.bustScale != null ? m.bustScale : 1.0;
  const lumbarScale = m && m.lumbarScale != null ? m.lumbarScale : 1.0;
  const gluteScale = m && m.gluteFullness != null ? m.gluteFullness : 1.0;
  return {
    breast: {
      centerY: hipY + span * 0.715,
      halfWidth: span * 0.165,
      amplitude: (kid ? chestR * 0.035 : chestR * 0.160) * bustScale,
      phi0: 0.46,
      phiHalfWidth: 0.46,
    },
    lumbar: {
      centerY: hipY + span * 0.39,
      halfWidth: span * 0.17,
      amplitude: waistR * (kid ? 0.065 : 0.105) * lumbarScale,
    },
    glute: {
      centerY: hipY - span * 0.030,
      halfWidth: span * 0.175,
      amplitude: hipR * (kid ? 0.095 : 0.140) * gluteScale,
    },
  };
}

export function torsoZBump(y, phi, d) {
  const { breast, lumbar, glute } = femaleTorsoSculpt(d);
  let dz = 0;
  // Natural teardrop bust contour: gentle upper pole slope, smooth lower underbust curve
  const lobe = bumpWindow(phi, breast.phi0, breast.phiHalfWidth) + bumpWindow(phi, -breast.phi0, breast.phiHalfWidth);
  const yRel = (y - breast.centerY) / (breast.halfWidth || 1);
  const teardrop = yRel > 0 ? Math.max(0, 1 - yRel * 0.22) : 1 + Math.min(0.14, -yRel * 0.12);
  dz += breast.amplitude * bumpWindow(y, breast.centerY, breast.halfWidth) * lobe * teardrop;

  // Soft lower-abdominal fullness with subtle navel indentation
  if (!d.kid) {
    const bellyScale = clamp(d.morph?.bellyFullness ?? 1.0, 0.45, 2.8);
    const bellyWin = bumpWindow(y, d.hipY + d.span * 0.21, d.span * 0.16) * bumpWindow(phi, 0, 0.72);
    dz += d.waistR * 0.038 * bellyScale * bellyWin;
    dz -= d.waistR * 0.016 * bumpWindow(y, d.hipY + d.span * 0.30, d.span * 0.035) * bumpWindow(phi, 0, 0.10);
  }

  const backWeight = Math.max(0, -Math.cos(phi));
  dz += lumbar.amplitude * bumpWindow(y, lumbar.centerY, lumbar.halfWidth) * backWeight;

  // Smooth, rounded gluteus maximus contour (broad vertical envelope -> zero pointy side spike)
  const gluteCleft = 1 - 0.30 * bumpWindow(phi - Math.PI, 0, 0.17) - 0.30 * bumpWindow(phi + Math.PI, 0, 0.17);
  const gluteRound = Math.pow(bumpWindow(y, glute.centerY - d.span * 0.012, glute.halfWidth * 1.18), 0.78);
  dz -= glute.amplitude * 1.08 * gluteRound * Math.pow(backWeight, 0.82) * gluteCleft;
  return dz;
}

export function maleTorsoSculpt(d) {
  const { hipY, span, chestR, waistR, hipR, kid } = d;
  const m = d.morph || null;
  const chestScale = m && m.bustScale != null ? m.bustScale : 1.0;
  const lumbarScale = m && m.lumbarScale != null ? m.lumbarScale : 1.0;
  const gluteScale = m && m.gluteFullness != null ? m.gluteFullness : 1.0;
  return {
    chest: {
      centerY: hipY + span * 0.74,
      halfWidth: span * 0.155,
      amplitude: chestR * (kid ? 0.045 : 0.098) * chestScale,
      phiHalfWidth: 0.84,
    },
    lumbar: {
      centerY: hipY + span * 0.39,
      halfWidth: span * 0.16,
      amplitude: waistR * (kid ? 0.055 : 0.075) * lumbarScale,
    },
    glute: {
      centerY: hipY - span * 0.035,
      halfWidth: span * 0.165,
      amplitude: hipR * (kid ? 0.085 : 0.112) * gluteScale,
    },
  };
}

export function maleTorsoZBump(y, phi, d) {
  const { chest, lumbar, glute } = maleTorsoSculpt(d);
  let dz = 0;
  const pecLobe = bumpWindow(phi, 0.44, 0.40) + bumpWindow(phi, -0.44, 0.40);
  dz += chest.amplitude * bumpWindow(y, chest.centerY, chest.halfWidth) * (pecLobe * 0.84 + bumpWindow(phi, 0, chest.phiHalfWidth) * 0.28);
  if (!d.kid) {
    const bellyScale = clamp(d.morph?.bellyFullness ?? 1.0, 0.45, 2.8);
    dz += d.waistR * 0.024 * bellyScale * bumpWindow(y, d.hipY + d.span * 0.46, d.span * 0.16) * bumpWindow(phi, 0, 0.58);
  }
  const backWeight = Math.max(0, -Math.cos(phi));
  dz += lumbar.amplitude * bumpWindow(y, lumbar.centerY, lumbar.halfWidth) * backWeight;
  const gluteCleft = 1 - 0.24 * bumpWindow(phi - Math.PI, 0, 0.16) - 0.24 * bumpWindow(phi + Math.PI, 0, 0.16);
  const gluteRound = Math.pow(bumpWindow(y, glute.centerY - d.span * 0.010, glute.halfWidth * 1.14), 0.78);
  dz -= glute.amplitude * 1.04 * gluteRound * Math.pow(backWeight, 0.84) * gluteCleft;
  return dz;
}

const HEAD_PROPORTION_REF = Object.freeze({
  women: { height: 167, shoulder: 39, neck: 37, chest: 88, baseRatio: 0.130, widthScale: 0.78, depthScale: 0.92, defaultShoulderYFrac: 0.822 },
  men:   { height: 178, shoulder: 46, neck: 40, chest: 100, baseRatio: 0.130, widthScale: 0.81, depthScale: 0.92, defaultShoulderYFrac: 0.822 },
  girls: { height: 134, shoulder: 31, neck: 30, chest: 68, baseRatio: 0.142, widthScale: 0.82, depthScale: 0.92, defaultShoulderYFrac: 0.805 },
  boys:  { height: 138, shoulder: 32, neck: 31, chest: 70, baseRatio: 0.142, widthScale: 0.82, depthScale: 0.92, defaultShoulderYFrac: 0.805 },
});

/**
 * Computes proportionally responsive head height, head-to-stature ratio, and
 * cranial width/depth scales driven by both height and torso/frame measurements
 * (`shoulder`, `neck`, `chest`) plus pediatric developmental ratios for kids.
 */
export function computeResponsiveHeadDims(category, opts = {}) {
  const ref = HEAD_PROPORTION_REF[category] || HEAD_PROPORTION_REF.women;
  const kid = category === "girls" || category === "boys";
  const heightCm = Number(opts.heightCm) || ref.height;
  const shoulderCm = Number(opts.shoulderCm) || ref.shoulder;
  const neckCm = Number(opts.neckCm) || ref.neck;
  const chestCm = Number(opts.chestCm) || ref.chest;
  const morph = opts.morph || null;
  const shoulderYFrac = opts.shoulderYFrac ?? ref.defaultShoulderYFrac;

  const H = cm(heightCm);
  const hFac = heightCm / ref.height;
  const gFac = 0.42 * (shoulderCm / ref.shoulder) + 0.33 * (neckCm / ref.neck) + 0.25 * (chestCm / ref.chest);
  const girthRel = clamp(gFac / Math.max(0.5, hFac), 0.78, 1.38);

  let baseRatio = ref.baseRatio;
  if (morph && morph.headRatio > 0) {
    baseRatio = morph.headRatio;
  } else if (kid) {
    baseRatio = clamp(0.142 - 0.046 * ((heightCm - ref.height) / 100), 0.131, 0.162);
  }

  const maxRatio = (1 - shoulderYFrac) - (kid ? 0.032 : 0.038);
  const headRatio = clamp(baseRatio * Math.pow(girthRel, 0.34), 0.118, maxRatio);
  const headH = H * headRatio;
  const headWidthScale = ref.widthScale * clamp(Math.pow(girthRel, 0.28), 0.93, 1.12);
  const headDepthScale = ref.depthScale * clamp(Math.pow(girthRel, 0.20), 0.95, 1.08);
  return { headH, headRatio, headWidthScale, headDepthScale };
}

/**
 * Normalizes either raw measurements (in cm) or pre-computed dims (in meters)
 * into a complete anatomical dimensions object in meters.
 */
export function computeHumanBodyDims(category, measurementsOrDims, landmarks, morph = null) {
  const female = category === "women" || category === "girls";
  const kid = category === "girls" || category === "boys";
  if (measurementsOrDims && typeof measurementsOrDims.H === "number" && typeof measurementsOrDims.hipY === "number") {
    const out = (morph && !measurementsOrDims.morph) ? { ...measurementsOrDims, morph } : { ...measurementsOrDims };
    if (out.headWidthScale == null || out.headDepthScale == null) {
      const ref = HEAD_PROPORTION_REF[category] || HEAD_PROPORTION_REF.women;
      out.headWidthScale = out.headWidthScale ?? ref.widthScale;
      out.headDepthScale = out.headDepthScale ?? ref.depthScale;
    }
    return out;
  }
  const m = measurementsOrDims || {};
  const activeMorph = morph || m.morph || null;

  const heightCm = Number(m.height) || (kid ? 136 : female ? 167 : 178);
  const chestCm = Number(m.chest) || (kid ? 68 : female ? 88 : 98);
  const waistCm = Number(m.waist) || (kid ? 60 : female ? 70 : 82);
  const hipsCm = Number(m.hips) || (kid ? 72 : female ? 96 : 96);
  const shoulderCm = Number(m.shoulder) || (kid ? 31 : female ? 39 : 45);
  const neckCm = Number(m.neck) || (kid ? 29 : female ? 35 : 39);
  const bicepCm = Number(m.bicep) || (kid ? 21 : female ? 27 : 32);
  const thighCm = Number(m.thigh) || (kid ? 38.5 : female ? 52 : 55);

  const H = cm(heightCm);
  const kidMature = kid ? clamp((heightCm - 108) / 56, 0, 1) : 1;
  const shoulderYFrac = landmarks ? landmarks.shoulderYFrac : (kid ? (0.810 + kidMature * 0.012) : 0.822);
  const { headH, headWidthScale, headDepthScale } = computeResponsiveHeadDims(category, {
    heightCm,
    shoulderCm,
    neckCm,
    chestCm,
    shoulderYFrac,
    morph: activeMorph,
  });
  const neckTopY = H - headH;
  const shoulderY = H * shoulderYFrac;
  const hipY = H * (landmarks ? landmarks.hipYFrac : (kid ? 0.485 : 0.520));

  let chestR = radiusFromCirc(chestCm);
  let waistR = radiusFromCirc(waistCm);
  let hipR = radiusFromCirc(hipsCm);
  let shoulderHalf = cm(shoulderCm) / 2;
  const neckR = radiusFromCirc(neckCm) * 0.93;

  if (female) {
    waistR *= 0.87;
    hipR *= 1.03;
  } else {
    waistR *= 0.96;
    shoulderHalf *= 1.06;
    chestR *= 1.03;
  }
  if (kid) {
    waistR = (waistR * 0.62 + chestR * 0.38) * 0.96;
    hipR *= 0.98;
    shoulderHalf *= 0.99;
  }
  if (landmarks && landmarks.radiusScale) {
    chestR *= landmarks.radiusScale;
    waistR *= landmarks.radiusScale;
    hipR *= landmarks.radiusScale;
    shoulderHalf *= landmarks.radiusScale;
  }

  const span = shoulderY - hipY;
  const armLen = m.sleeve ? cm(m.sleeve) : H * (kid ? 0.40 : 0.44);
  const upperR = radiusFromCirc(bicepCm) * (female ? 0.94 : 1.0);
  const legLen = hipY;
  const thighR = radiusFromCirc(thighCm) * (female ? 0.96 : 0.95);

  return {
    female, kid, H, headH, headWidthScale, headDepthScale, neckTopY, shoulderY, hipY, span,
    chestR, waistR, hipR, shoulderHalf, neckR, armLen, upperR, legLen, thighR,
    morph: activeMorph,
  };
}

let _cachedDermalMaps = null;
function getDermalSkinMaps(THREE) {
  if (typeof document === "undefined") return { roughnessMap: null, bumpMap: null };
  if (_cachedDermalMaps) return _cachedDermalMaps;
  const size = 256;
  const roughCv = document.createElement("canvas");
  roughCv.width = roughCv.height = size;
  const rCtx = roughCv.getContext("2d");
  const bumpCv = document.createElement("canvas");
  bumpCv.width = bumpCv.height = size;
  const bCtx = bumpCv.getContext("2d");
  if (!rCtx || !bCtx) return { roughnessMap: null, bumpMap: null };

  const rImg = rCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      // Seamless dual-frequency dermal micro-relief + satin sheen dispersion (zero glossy hotspots)
      const u = x / size;
      const v = y / size;
      const p1 = Math.sin(u * Math.PI * 16 + Math.cos(v * Math.PI * 14) * 1.4);
      const p2 = Math.cos(v * Math.PI * 22 - Math.sin(u * Math.PI * 18) * 1.2);
      const p3 = Math.sin((u + v) * Math.PI * 36) * 0.35;
      const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      const fine = ((h & 255) / 255) - 0.5;
      const pore = 0.5 + 0.22 * p1 * p2 + 0.14 * p3 + 0.16 * fine;
      const rVal = Math.max(142, Math.min(214, Math.round(176 + (pore - 0.5) * 52)));
      const bVal = Math.max(96, Math.min(164, Math.round(128 + (pore - 0.5) * 44)));
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
      bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bVal;
      bImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  const roughnessMap = new THREE.CanvasTexture(roughCv);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(8, 12);
  const bumpMap = new THREE.CanvasTexture(bumpCv);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(8, 12);
  _cachedDermalMaps = { roughnessMap, bumpMap };
  return _cachedDermalMaps;
}

export function createHumanSkinMaterial(THREE, category, customColor, lowPower = false) {
  const color = customColor != null ? customColor : (HUMAN_SKIN_PALETTE[category] || 0xdca98e);
  if (lowPower) {
    const mat = new THREE.MeshPhongMaterial({
      color,
      vertexColors: true,
      shininess: 10,
      specular: 0x16100d,
      transparent: false,
      opacity: 1.0,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    mat.sheen = 0.0;
    return mat;
  }
  const { roughnessMap, bumpMap } = getDermalSkinMaps(THREE);
  return new THREE.MeshPhysicalMaterial({
    color,
    vertexColors: true,
    roughness: 0.76,
    roughnessMap: roughnessMap || null,
    bumpMap: bumpMap || null,
    bumpScale: bumpMap ? 0.00024 : 0,
    metalness: 0.0,
    clearcoat: 0.0,
    envMapIntensity: 0.22,
    sheen: 0.0,
    transparent: false,
    opacity: 1.0,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
}

// Bone indices in the 17-bone humanoid skeleton:
export const BONE_IDX = {
  pelvis: 0,
  spine: 1,
  chest: 2,
  neck: 3,
  head: 4,
  armL: 5,      // +X side (s = +1)
  elbowL: 6,
  handL: 7,
  armR: 8,      // -X side (s = -1)
  elbowR: 9,
  handR: 10,
  legL: 11,     // +X side (s = +1)
  kneeL: 12,
  footL: 13,
  legR: 14,     // -X side (s = -1)
  kneeR: 15,
  footR: 16,
};

function createSkeletonRig(THREE, d) {
  const { hipY, shoulderY, neckTopY, headH, span, shoulderHalf, hipR, armLen, female } = d;
  const waistY = hipY + span * 0.44;
  const chestBoneY = hipY + span * 0.68;
  const neckBaseY = shoulderY + span * 0.02;
  const headCenterY = neckTopY + headH * 0.50;

  const shoulderPivotY = shoulderY - span * 0.052;
  const shoulderPivotX = shoulderHalf * 0.82;
  const upperArmLen = armLen * 0.48;
  const forearmLen = armLen * 0.46;

  const hipPivotY = hipY - span * 0.04;
  const hipPivotX = hipR * (female ? 0.45 : 0.47);
  const ankleY = Math.max(0.054, HFrac(d.H, 0.047));
  const totalLegSpan = Math.max(0.25, hipPivotY - ankleY);
  const thighLen = totalLegSpan * 0.53;
  const calfLen = totalLegSpan * 0.47;

  const bones = Array.from({ length: 17 });
  const mk = (idx, name, parent, x, y, z) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    if (parent) parent.add(b);
    bones[idx] = b;
    return b;
  };

  const pelvis = mk(BONE_IDX.pelvis, "pelvis", null, 0, hipY, 0);
  const spine = mk(BONE_IDX.spine, "spine", pelvis, 0, waistY - hipY, 0);
  const chest = mk(BONE_IDX.chest, "chest", spine, 0, chestBoneY - waistY, 0);
  const neck = mk(BONE_IDX.neck, "neck", chest, 0, neckBaseY - chestBoneY, 0);
  const head = mk(BONE_IDX.head, "head", neck, 0, headCenterY - neckBaseY, 0);

  // Left (+X, s = 1) and Right (-X, s = -1) arms
  const armL = mk(BONE_IDX.armL, "arm1", chest, shoulderPivotX, shoulderPivotY - chestBoneY, 0);
  const elbowL = mk(BONE_IDX.elbowL, "elbow1", armL, 0, -upperArmLen, 0);
  const handL = mk(BONE_IDX.handL, "hand1", elbowL, 0, -forearmLen, 0);

  const armR = mk(BONE_IDX.armR, "arm-1", chest, -shoulderPivotX, shoulderPivotY - chestBoneY, 0);
  const elbowR = mk(BONE_IDX.elbowR, "elbow-1", armR, 0, -upperArmLen, 0);
  const handR = mk(BONE_IDX.handR, "hand-1", elbowR, 0, -forearmLen, 0);

  // Left (+X, s = 1) and Right (-X, s = -1) legs
  const legL = mk(BONE_IDX.legL, "leg1", pelvis, hipPivotX, hipPivotY - hipY, 0);
  const kneeL = mk(BONE_IDX.kneeL, "knee1", legL, 0, -thighLen, 0);
  const footL = mk(BONE_IDX.footL, "foot1", kneeL, 0, -calfLen, 0);

  const legR = mk(BONE_IDX.legR, "leg-1", pelvis, -hipPivotX, hipPivotY - hipY, 0);
  const kneeR = mk(BONE_IDX.kneeR, "knee-1", legR, 0, -thighLen, 0);
  const footR = mk(BONE_IDX.footR, "foot-1", kneeR, 0, -calfLen, 0);

  pelvis.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const limbs = {
    pelvis,
    spine,
    chest,
    neck,
    head,
    arm1: armL,
    "arm-1": armR,
    elbow1: elbowL,
    "elbow-1": elbowR,
    hand1: handL,
    "hand-1": handR,
    leg1: legL,
    "leg-1": legR,
    knee1: kneeL,
    "knee-1": kneeR,
    foot1: footL,
    "foot-1": footR,
  };

  return {
    skeleton,
    bones,
    limbs,
    landmarks: {
      waistY,
      chestBoneY,
      neckBaseY,
      headCenterY,
      shoulderPivotY,
      shoulderPivotX,
      upperArmLen,
      forearmLen,
      hipPivotY,
      hipPivotX,
      ankleY,
      thighLen,
      calfLen,
      kneeY: hipPivotY - thighLen,
    },
  };
}

function HFrac(H, f) {
  return H * f;
}

function packWeights(entries) {
  const filtered = entries.filter((e) => e[1] > 1e-5).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (!filtered.length) return [[0, 0, 0, 0], [1, 0, 0, 0]];
  let sum = 0;
  for (const e of filtered) sum += e[1];
  const idx = [0, 0, 0, 0];
  const w = [0, 0, 0, 0];
  for (let i = 0; i < filtered.length; i++) {
    idx[i] = filtered[i][0];
    w[i] = filtered[i][1] / (sum || 1);
  }
  return [idx, w];
}

function computeAngleWeightedNormals(THREE, geo) {
  const posAttr = geo.attributes?.position;
  const idxAttr = geo.getIndex();
  if (!posAttr || !idxAttr) {
    geo.computeVertexNormals();
    return geo;
  }
  const vCount = posAttr.count;
  const pos = posAttr.array;
  const idx = idxAttr.array;
  const normals = new Float32Array(vCount * 3);

  for (let t = 0; t < idx.length; t += 3) {
    const iA = idx[t];
    const iB = idx[t + 1];
    const iC = idx[t + 2];
    const a3 = iA * 3;
    const b3 = iB * 3;
    const c3 = iC * 3;

    const abx = pos[b3] - pos[a3], aby = pos[b3 + 1] - pos[a3 + 1], abz = pos[b3 + 2] - pos[a3 + 2];
    const acx = pos[c3] - pos[a3], acy = pos[c3 + 1] - pos[a3 + 1], acz = pos[c3 + 2] - pos[a3 + 2];
    const bcx = pos[c3] - pos[b3], bcy = pos[c3 + 1] - pos[b3 + 1], bcz = pos[c3 + 2] - pos[b3 + 2];

    let fnx = aby * acz - abz * acy;
    let fny = abz * acx - abx * acz;
    let fnz = abx * acy - aby * acx;
    const fnLen = Math.hypot(fnx, fny, fnz);
    if (fnLen < 1e-12) continue;
    fnx /= fnLen; fny /= fnLen; fnz /= fnLen;

    const lAB = Math.hypot(abx, aby, abz) || 1e-6;
    const lAC = Math.hypot(acx, acy, acz) || 1e-6;
    const lBC = Math.hypot(bcx, bcy, bcz) || 1e-6;

    const wA = Math.acos(clamp((abx * acx + aby * acy + abz * acz) / (lAB * lAC), -1, 1));
    const wB = Math.acos(clamp(((-abx) * bcx + (-aby) * bcy + (-abz) * bcz) / (lAB * lBC), -1, 1));
    const wC = Math.max(0.01, Math.PI - wA - wB);

    normals[a3] += fnx * wA; normals[a3 + 1] += fny * wA; normals[a3 + 2] += fnz * wA;
    normals[b3] += fnx * wB; normals[b3 + 1] += fny * wB; normals[b3 + 2] += fnz * wB;
    normals[c3] += fnx * wC; normals[c3 + 1] += fny * wC; normals[c3 + 2] += fnz * wC;
  }

  for (let v = 0; v < vCount; v++) {
    const i3 = v * 3;
    const len = Math.hypot(normals[i3], normals[i3 + 1], normals[i3 + 2]);
    if (len > 1e-10) {
      normals[i3] /= len;
      normals[i3 + 1] /= len;
      normals[i3 + 2] /= len;
    } else {
      normals[i3 + 1] = 1;
    }
  }
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return geo;
}

/**
 * Builds the unified, closed, 2-manifold human body BufferGeometry with smooth
 * Taubin relaxation at anatomical saddle transitions and 4-bone skin weights.
 */
export function buildWatertightBodyGeometry(THREE, category, d, rigLandmarks, opts = {}) {
  const {
    female, kid, H, headH, neckTopY, shoulderY, hipY, span,
    chestR, waistR, hipR, shoulderHalf, neckR, upperR, thighR,
  } = d;
  const lm = rigLandmarks;
  const zScale = female ? 0.72 : 0.78;
  const collisionSafe = Boolean(opts.collisionSafe);
  const bumpScale = collisionSafe ? 0.68 : 1.0;
  const radCap = collisionSafe ? 0.975 : 1.0;

  const positions = [];   // flat [x, y, z, ...]
  const smoothW = [];     // per-vertex Taubin smoothing weight [0..1]
  const floorLock = [];   // boolean: lock plantar sole y >= 0
  const skinIdx = [];     // flat [i0, i1, i2, i3, ...]
  const skinWgt = [];     // flat [w0, w1, w2, w3, ...]
  const indices = [];     // triangle indices

  function addVertex(x, y, z, sw, weights, lockFloor = false) {
    const id = positions.length / 3;
    positions.push(x, lockFloor ? Math.max(0, y) : y, z);
    smoothW.push(sw);
    floorLock.push(lockFloor);
    const [bi, bw] = packWeights(weights);
    skinIdx.push(bi[0], bi[1], bi[2], bi[3]);
    skinWgt.push(bw[0], bw[1], bw[2], bw[3]);
    return id;
  }

  function connectRings(lower, upper) {
    const n = lower.length;
    const half = n >> 1;
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      const a0 = lower[k], a1 = lower[k1];
      const b0 = upper[k], b1 = upper[k1];
      if (k < half) {
        indices.push(a0, a1, b1);
        indices.push(a0, b1, b0);
      } else {
        indices.push(a0, a1, b0);
        indices.push(a1, b1, b0);
      }
    }
  }

  function capBottom(apex, ring) {
    const n = ring.length;
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      indices.push(apex, ring[k1], ring[k]);
    }
  }

  function capTop(ring, apex) {
    const n = ring.length;
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      indices.push(ring[k], ring[k1], apex);
    }
  }

  const N_LEG = 48;
  const N_TORSO = 48;
  const N_ARM = 28;

  // =========================================================================
  // 1. LEFT & RIGHT FEET -> ANKLES -> CALVES -> KNEES -> THIGHS (N = 48 each)
  // =========================================================================
  const footLen = clamp(H * (kid ? 0.148 : (female ? 0.142 : 0.150)), 0.14, 0.29);
  const footW = footLen * (female ? 0.37 : 0.39);
  const ankleY = lm.ankleY;
  const kneeY = lm.kneeY;
  const crotchMergeY = hipY - span * 0.108;
  const legTopY = hipY - span * 0.118;

  function legWeightsAtY(y, side) {
    const bHip = side > 0 ? BONE_IDX.legL : BONE_IDX.legR;
    const bKnee = side > 0 ? BONE_IDX.kneeL : BONE_IDX.kneeR;
    const bFoot = side > 0 ? BONE_IDX.footL : BONE_IDX.footR;

    if (y <= ankleY + 0.032) {
      const f = smoothstep(ankleY - 0.025, ankleY + 0.032, y);
      return [[bFoot, 1 - f], [bKnee, f]];
    }
    if (y <= kneeY + 0.065) {
      const f = smoothstep(kneeY - 0.065, kneeY + 0.065, y);
      return [[bKnee, 1 - f], [bHip, f]];
    }
    const pelvBlend = smoothstep(crotchMergeY - 0.04, hipY + 0.02, y) * 0.45;
    return [[bHip, 1 - pelvBlend], [BONE_IDX.pelvis, pelvBlend]];
  }

  function buildLegBranch(side) {
    // side = +1 (left, +X) or -1 (right, -X)
    const legX = side * lm.hipPivotX;
    const bFoot = side > 0 ? BONE_IDX.footL : BONE_IDX.footR;

    const toeTipZ = footLen * 0.66;
    const heelBackZ = -footLen * 0.31;

    // Closed toe cap apex
    const toeApex = addVertex(
      legX - side * footW * 0.06,
      0.011,
      toeTipZ,
      0.15,
      [[bFoot, 1]],
      true
    );

    // Monotonic anatomical foot-to-ankle cross-sections (seamless talocrural transition)
    const footSpecs = [
      // [yPlantar, yDorsal, zFront, zBack, rxMed, rxLat, sw, clampSole]
      [0.000, 0.023, toeTipZ * 0.92, toeTipZ * 0.72, footW * 0.43, footW * 0.37, 0.22, true],
      [0.000, 0.034, toeTipZ * 0.74, toeTipZ * 0.42, footW * 0.51, footW * 0.47, 0.25, true],
      [0.000, 0.052, toeTipZ * 0.46, -footLen * 0.14, footW * 0.45, footW * 0.41, 0.30, true],
      [0.002, ankleY * 0.78, toeTipZ * 0.20, heelBackZ * 0.94, footW * 0.37, footW * 0.36, 0.42, true],
      [ankleY * 0.56, ankleY * 0.96, thighR * 0.39, -thighR * 0.44, thighR * 0.36, thighR * 0.35, 0.58, false],
    ];

    let prevRing = null;
    for (let sIdx = 0; sIdx < footSpecs.length; sIdx++) {
      const [yPlant, yDors, zFront, zBack, rxMed, rxLat, sw, clampSole] = footSpecs[sIdx];
      const ring = [];
      const cy = 0.5 * (yPlant + yDors);
      const ry = Math.max(0.009, 0.5 * (yDors - yPlant));
      const cz = 0.5 * (zFront + zBack);
      const rz = Math.max(0.012, 0.5 * (zFront - zBack));

      for (let k = 0; k < N_LEG; k++) {
        const phi = (2 * Math.PI * k) / N_LEG;
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        const isMedial = sinP * side < 0;
        const rx = isMedial ? rxMed : rxLat;

        let archLift = 0;
        if (sIdx === 2 && cosP < -0.1 && isMedial) {
          archLift = 0.0055 * (-cosP) * Math.abs(sinP);
        }
        let halluxZ = 0;
        if (sIdx <= 1 && isMedial && cosP > 0) {
          halluxZ = footLen * 0.016 * cosP * Math.abs(sinP);
        }

        const x = legX + rx * sinP;
        const yAngle = sIdx <= 2 ? cosP : (cosP * (1 - (sIdx - 2) * 0.28));
        let y = cy + ry * yAngle + archLift;
        const z = cz + rz * cosP + halluxZ;
        const lock = clampSole && cosP < -0.20;
        if (lock && y < 0) y = 0;

        ring.push(addVertex(x, y, z, sw, legWeightsAtY(y, side), lock));
      }
      if (!prevRing) capBottom(toeApex, ring);
      else connectRings(prevRing, ring);
      prevRing = ring;
    }

    // Oblique C1 thigh-top rim sitting cleanly 2–4.5 cm below pelvisRing/groinMid so connecting quads always rise in +Y
    function topLegYOffset(phi, isMedial) {
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const absSin = Math.abs(sinP);
      const lateralLift = isMedial
        ? (span * 0.018 * smoothstep(-0.15, 0.85, cosP) + span * 0.006 * (1 - absSin))
        : (span * 0.042 * Math.pow(absSin, 1.25));
      const frontBase = span * 0.024 * Math.max(0, cosP) * Math.pow(1 - absSin, 1.10);
      const backBase = span * 0.018 * Math.max(0, -cosP) * Math.pow(1 - absSin, 1.15);
      return lateralLift + frontBase + backBase;
    }

    // Vertical anatomical leg sections with 3 knee loops and smooth oblique upper-thigh D-contour
    const legSpan = legTopY - ankleY;
    const kneeFrac = clamp((kneeY - ankleY) / legSpan, 0.44, 0.58);

    const pelvicOuterAtMerge = hipR * (female ? 0.968 : 0.950);

    const legFracs = [
      0.00,             // malleoli ankle
      0.08,             // Achilles tendon narrowest waist
      0.20,             // soleus lower calf transition
      0.34,             // gastrocnemius calf belly peak
      0.45,             // upper calf taper
      kneeFrac - 0.04,  // infrapatellar knee loop
      kneeFrac,         // patella / popliteal knee center
      kneeFrac + 0.04,  // suprapatellar knee loop
      kneeFrac + 0.13,  // vastus medialis teardrop
      kneeFrac + 0.27,  // mid quadriceps
      0.81,             // upper quadriceps / hamstrings
      0.89,             // sub-gluteal / upper adductor transition
      0.955,            // proximal thigh transition
      1.00,             // upper-thigh oblique ring connecting up to pelvisRing + groinMid
    ];

    for (let i = 0; i < legFracs.length; i++) {
      const f = legFracs[i];
      const y = ankleY + legSpan * f;
      const ring = [];

      let baseR;
      if (f <= 0.08) {
        const u = f / 0.08;
        baseR = thighR * (0.415 * (1 - u) + 0.395 * u);
      } else if (f <= 0.34) {
        const u = smoothstep(0.08, 0.34, f);
        const calfPeak = female ? 0.72 : (kid ? 0.69 : 0.75);
        baseR = thighR * (0.395 * (1 - u) + calfPeak * u);
      } else if (f <= kneeFrac) {
        const u = smoothstep(0.34, kneeFrac, f);
        const calfPeak = female ? 0.72 : (kid ? 0.69 : 0.75);
        baseR = thighR * (calfPeak * (1 - u) + 0.63 * u);
      } else {
        const u = smoothstep(kneeFrac, 1.0, f);
        baseR = thighR * (0.63 * (1 - u) + 0.95 * u);
      }

      const stanceOffset = side * smoothstep(0.0, 0.26, f) * (1 - f) * (-hipR * 0.014);
      const cx = legX + stanceOffset;
      const cz = -thighR * 0.018 * (1 - smoothstep(0.0, 0.14, f)) - 0.004 * Math.sin(Math.PI * clamp(f / kneeFrac, 0, 1));

      const outerReachAtTop = Math.max(thighR * 0.96, pelvicOuterAtMerge - Math.abs(cx));
      const innerReachAtTop = Math.max(thighR * 0.56, Math.abs(cx) - 0.0025);

      const topBlend = smoothstep(0.56, 1.0, f);
      const depthBlend = smoothstep(kneeFrac + 0.08, 1.0, f);
      const upperThighBlend = smoothstep(kneeFrac, 1.0, f);
      const calfWindow = bumpWindow(f, 0.34, 0.16);
      const ankleWindow = bumpWindow(f, 0.01, 0.045);
      const kneeWindow = bumpWindow(f, kneeFrac, 0.065);
      const quadWindow = bumpWindow(f, kneeFrac + 0.22, 0.24);
      const vmoWindow = bumpWindow(f, kneeFrac + 0.11, 0.085);

      for (let k = 0; k < N_LEG; k++) {
        const phi = (2 * Math.PI * k) / N_LEG;
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        const isMedial = sinP * side < 0;

        let rx = baseR * (0.95 - 0.02 * upperThighBlend);
        let rz = baseR * (1.02 + 0.03 * upperThighBlend);

        if (!isMedial && f >= 0.64) {
          const latEase = smoothstep(0.64, 1.0, f);
          const latGoal = outerReachAtTop * (0.90 + 0.10 * latEase);
          rx = Math.max(rx, lerp(rx, latGoal, latEase * 0.72));
        }

        if (isMedial && f >= 0.68 && f <= 0.96) {
          const medSlim = Math.sin(Math.PI * clamp((f - 0.68) / 0.28, 0, 1)) * Math.abs(sinP);
          rx *= 1 - 0.028 * medSlim;
        }
        if (isMedial) {
          rx += thighR * 0.028 * vmoWindow * Math.abs(sinP);
        }

        const malYShift = ankleWindow * (isMedial ? 0.004 : -0.003) * Math.abs(sinP);
        rx += thighR * 0.036 * ankleWindow * Math.abs(sinP);

        if (cosP < 0) {
          rz += thighR * 0.112 * calfWindow * (-cosP) * (isMedial ? 1.10 : 0.94);
        } else {
          rz -= thighR * 0.032 * calfWindow * cosP;
        }

        if (cosP > 0.25) {
          rz += thighR * 0.038 * kneeWindow * bumpWindow(phi, 0, 0.56);
        } else if (cosP < -0.25) {
          rz -= thighR * 0.026 * kneeWindow * (-cosP);
        }

        if (cosP > 0) {
          rz += thighR * 0.048 * quadWindow * cosP;
        } else {
          rz += thighR * 0.042 * smoothstep(0.60, 1.0, f) * (-cosP);
        }

        const targetRx = isMedial ? innerReachAtTop : outerReachAtTop;
        const targetRz = hipR * zScale * (cosP >= 0 ? 0.93 : 0.98);
        rx = rx * (1 - topBlend) + targetRx * topBlend;
        rz = rz * (1 - depthBlend) + targetRz * depthBlend;

        // Symmetric C2 phase-alignment + flush anterior mons-pubis closure so the leg split tucks cleanly under the perineum
        const alignD = Math.pow(Math.max(0, 1 - Math.abs(sinP)), 2.2) * Math.pow(topBlend, 1.4);
        const pubisClose = isMedial ? (smoothstep(0.82, 1.0, f) * smoothstep(-0.10, 0.55, cosP)) : 0;
        const xThigh = cx + rx * sinP;
        const xAligned = lerp(xThigh, side * hipR * 0.036, alignD * 0.55);
        const x = pubisClose > 0 ? lerp(xAligned, side * 0.0035, pubisClose * 0.78) : xAligned;
        const topArchBlend = smoothstep(0.68, 1.0, f);
        const yVert = y + topLegYOffset(phi, isMedial) * topArchBlend + malYShift;
        const pubisZPad = pubisClose * 0.008 * cosP;
        const z = cz + rz * cosP + pubisZPad + (i >= legFracs.length - 4
          ? (female ? torsoZBump(yVert, phi, d) : maleTorsoZBump(yVert, phi, d)) * smoothstep(0.68, 1.0, f) * 0.72 * bumpScale
          : 0);

        const sw = i <= 1 ? 0.60 : (i >= legFracs.length - 4 ? 0.86 : 0.24);
        ring.push(addVertex(x, yVert, z, sw, legWeightsAtY(yVert, side), false));
      }

      connectRings(prevRing, ring);
      prevRing = ring;
    }

    return prevRing; // 48-vertex top thigh ring
  }

  const topLegL = buildLegBranch(1);   // +X
  const topLegR = buildLegBranch(-1);  // -X

  // =========================================================================
  // 2. PELVIS & TORSO RINGS + GROIN PANTS-COBORDISM (N = 48)
  // =========================================================================
  function torsoWeightsAtY(y, x) {
    const waistY = lm.waistY;
    const chestY = lm.chestBoneY;
    const neckY = lm.neckBaseY;

    if (y < hipY + span * 0.16) {
      const fSpine = smoothstep(hipY + span * 0.02, hipY + span * 0.28, y);
      const latFrac = clamp(Math.abs(x) / (hipR || 0.15), 0, 1) * (1 - smoothstep(hipY - span * 0.12, hipY + span * 0.06, y)) * 0.28;
      const leftRatio = smoothstep(-0.04, 0.04, x);
      return [
        [BONE_IDX.pelvis, (1 - fSpine) * (1 - latFrac)],
        [BONE_IDX.spine, fSpine * (1 - latFrac)],
        [BONE_IDX.legL, latFrac * leftRatio],
        [BONE_IDX.legR, latFrac * (1 - leftRatio)],
      ];
    }
    if (y < chestY) {
      const fSpine = smoothstep(hipY + span * 0.06, waistY + span * 0.04, y);
      const fChest = smoothstep(waistY - span * 0.04, chestY + span * 0.05, y);
      const wPelvis = Math.max(0, 1 - fSpine);
      const wChest = fChest;
      const wSpine = Math.max(0, 1 - wPelvis - wChest);
      return [[BONE_IDX.pelvis, wPelvis], [BONE_IDX.spine, wSpine], [BONE_IDX.chest, wChest]];
    }
    const fNeck = smoothstep(shoulderY - span * 0.02, neckY + 0.02, y) * 0.25;
    return [[BONE_IDX.chest, 1 - fNeck], [BONE_IDX.neck, fNeck]];
  }

  // Coaxial axillary fossa & V-tapered pectoral/latissimus upper torso eliminate T-bar shelves and armpit caves
  const axillaMedialX = Math.max(chestR * (female ? 0.84 : 0.89), lm.shoulderPivotX - upperR * 0.80);
  const axillaRibRx = axillaMedialX;
  const upperRibRx = Math.max(chestR * (female ? 0.93 : 0.98), lm.shoulderPivotX - upperR * 0.70);

  // Denser pelvic & thoracic slices eliminate gluteal side-profile spikes, horizontal hip shelves, and origami shoulder steps
  const torsoSlices = [
    // [y, rx, rzBase, sw, rimMix]
    [hipY - span * 0.068, hipR * 0.992, hipR * 0.955, 0.84, 1.00], // T0: oblique inguinal / subgluteal rim strictly above topLeg
    [hipY - span * 0.034, hipR * 1.006, hipR * 0.980, 0.66, 0.52], // T1: lower gluteal / trochanter blend
    [hipY - span * 0.004, hipR * 1.014, hipR * 0.994, 0.48, 0.18], // T2: greater trochanter / gluteal fullness
    [hipY + span * 0.036, hipR * 1.005, hipR * 0.98, 0.36, 0.0],   // upper glute / sacrum
    [hipY + span * 0.085, hipR * 0.980, hipR * 0.955, 0.28, 0.0],  // iliac crest
    [hipY + span * 0.19, hipR * 0.89 + waistR * 0.11, hipR * 0.88 + waistR * 0.12, 0.24, 0.0],
    [hipY + span * 0.32, hipR * 0.38 + waistR * 0.62, hipR * 0.40 + waistR * 0.60, 0.22, 0.0],
    [hipY + span * 0.44, waistR * 1.00, waistR * 0.98, 0.20, 0.0],  // natural waist anchor
    [hipY + span * 0.55, waistR * 0.60 + chestR * 0.42, waistR * 0.63 + chestR * 0.39, 0.22, 0.0], // lower ribcage
    [hipY + span * 0.65, chestR * (female ? 0.97 : 1.01), chestR * 0.96, 0.24, 0.0], // underbust / lower pecs
    [hipY + span * 0.73, chestR * (female ? 1.01 : 1.06), chestR * (female ? 1.00 : 1.02), 0.28, 0.0], // bust / chest apex
    [hipY + span * 0.79, chestR * (female ? 0.99 : 1.04), chestR * 0.96, 0.42, 0.0], // upper chest / lat V-taper
    [hipY + span * 0.845, upperRibRx, chestR * 0.93, 0.64, 0.0],   // deltopectoral & teres transition
    [shoulderY - span * 0.105, axillaRibRx, chestR * 0.90, 0.88, 0.0], // coaxial axillary fold
  ];

  const medAxillaIndent = Math.min(
    upperR * 0.54,
    Math.max(upperR * 0.24, lm.shoulderPivotX - axillaMedialX)
  ) * radCap;
  const shoulderSeamRx = axillaMedialX * radCap;

  function buildTorsoRing(y, rx, rzBase, sw, isTopAxilla = false, rimMix = 0) {
    const ring = [];
    const upperVBlend = smoothstep(hipY + span * 0.76, hipY + span * 0.90, y) * (isTopAxilla ? 0 : 1);
    for (let k = 0; k < N_TORSO; k++) {
      const phi = (2 * Math.PI * k) / N_TORSO;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const absSin = Math.abs(sinP);

      let x = rx * radCap * sinP;
      let z = rzBase * radCap * zScale * cosP;

      z += (female ? torsoZBump(y, phi, d) : maleTorsoZBump(y, phi, d)) * bumpScale;

      if (cosP < -0.7 && y > hipY + span * 0.12 && y < shoulderY - span * 0.04) {
        const furrow = bumpWindow(phi - Math.PI, 0, 0.16) + bumpWindow(phi + Math.PI, 0, 0.16);
        z += 0.0042 * furrow * bumpWindow(y, hipY + span * 0.52, span * 0.38);
      }

      if (cosP > 0.4 && y > hipY + span * 0.80) {
        const clavLobe = bumpWindow(phi, 0.45, 0.36) + bumpWindow(phi, -0.45, 0.36);
        z += 0.0036 * clavLobe * smoothstep(hipY + span * 0.78, shoulderY, y);
      }

      if (upperVBlend > 0.001) {
        const vRx = lerp(rx * radCap, shoulderSeamRx, 0.35 * upperVBlend * Math.pow(absSin, 1.4));
        x = vRx * sinP;
      }

      let yLocal = y;
      const axillaBlend = isTopAxilla ? 1.0 : smoothstep(hipY + span * 0.81, hipY + span * 0.89, y) * 0.32;
      if (axillaBlend > 0.001) {
        const kSym = k <= 24 ? k : 48 - k;
        const sideSign = (k === 0 || k === 24) ? 0 : (k < 24 ? 1 : -1);
        const zArm = Math.max(upperR * 1.04 * radCap, rzBase * radCap * zScale * 0.62);
        let xAx, zAx, yAx;
        if (kSym <= 5) {
          const uChest = kSym / 5;
          const xTarget = sideSign * shoulderSeamRx * Math.sin((Math.PI * 0.5) * uChest);
          xAx = lerp(x, xTarget, uChest * 0.80);
          const blendZ = smoothstep(0.20, 1.0, uChest) * 0.55;
          zAx = lerp(z, Math.max(z * 0.90, zArm), blendZ);
          yAx = y + span * (0.046 * (1 - uChest) + 0.012 * uChest);
        } else if (kSym >= 19) {
          const uBack = (24 - kSym) / 5;
          const xTarget = sideSign * shoulderSeamRx * Math.sin((Math.PI * 0.5) * uBack);
          xAx = lerp(x, xTarget, uBack * 0.80);
          const blendZ = smoothstep(0.20, 1.0, uBack) * 0.55;
          zAx = lerp(z, Math.min(z * 0.90, -zArm), blendZ);
          yAx = y + span * (0.046 * (1 - uBack) + 0.012 * uBack);
        } else {
          const thetaArm = (Math.PI * (kSym - 5)) / 14;
          const sinArm = Math.sin(thetaArm);
          const cosArm = Math.cos(thetaArm);
          xAx = sideSign * (shoulderSeamRx - upperR * 0.04 * radCap * sinArm);
          zAx = zArm * cosArm;
          yAx = y + span * (0.012 * (1 - sinArm) + 0.006 * sinArm);
        }
        x = x * (1 - axillaBlend) + xAx * axillaBlend;
        z = z * (1 - axillaBlend) + zAx * axillaBlend;
        yLocal = y * (1 - axillaBlend) + yAx * axillaBlend;
      } else if (rimMix > 0.001) {
        // C1 oblique pelvic/inguinal/subgluteal contour sitting cleanly above topLeg (+2..4.5 cm in Y) with smooth belly Z
        const latR = span * 0.030 * Math.pow(absSin, 1.35);
        const frDip = -span * 0.022 * Math.max(0, cosP) * Math.pow(1 - absSin, 1.25);
        const bkCurve = -span * 0.015 * Math.max(0, -cosP) * (0.55 + 0.45 * (1 - absSin));
        const frontCenter = Math.max(0, cosP) * Math.pow(1 - absSin, 1.6);
        z *= 1 - 0.02 * frontCenter * rimMix;
        yLocal = y + (latR + frDip + bkCurve) * rimMix;
      }

      let vWeights = torsoWeightsAtY(yLocal, x);
      if (isTopAxilla) {
        const kSymW = k <= 24 ? k : 48 - k;
        if (kSymW >= 4 && kSymW <= 20) {
          const bArm = k < 24 ? BONE_IDX.armL : BONE_IDX.armR;
          const rimArmW = (kSymW >= 5 && kSymW <= 19) ? 0.16 : 0.06;
          vWeights = [[BONE_IDX.chest, 0.80 - rimArmW], [bArm, rimArmW], [BONE_IDX.neck, 0.20]];
        }
      }
      ring.push(addVertex(x, yLocal, z, sw, vWeights, false));
    }
    return ring;
  }

  const pelvisRing = buildTorsoRing(
    torsoSlices[0][0],
    torsoSlices[0][1],
    torsoSlices[0][2],
    torsoSlices[0][3],
    false,
    torsoSlices[0][4]
  );

  // Build 23-vertex Sagittal Groin / Perineal / Intergluteal Saddle Chain M_1..M_23
  const p0Idx = pelvisRing[0];
  const pBackIdx = pelvisRing[24];
  const p0Z = positions[p0Idx * 3 + 2];
  const p0Y = positions[p0Idx * 3 + 1];
  const pBackZ = positions[pBackIdx * 3 + 2];
  const pBackY = positions[pBackIdx * 3 + 1];
  const crotchArchY = legTopY + span * 0.004;

  const groinMid = [];
  for (let j = 1; j <= 23; j++) {
    const u = j / 24;
    const zLinear = p0Z * (1 - u) + pBackZ * u;
    const pubisOut = 0.009 * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u);
    const z = zLinear + pubisOut;
    const endY = p0Y * (1 - u) + pBackY * u;
    const uTuck = clamp((u - 0.14) / 0.78, 0, 1);
    const archDip = Math.pow(Math.sin(Math.PI * uTuck), 1.55);
    const y = endY * (1 - archDip) + crotchArchY * archDip;
    groinMid.push(addVertex(0, y, z, 0.92, [[BONE_IDX.pelvis, 1]], false));
  }

  const upperLegL = [
    pelvisRing[0],
    ...pelvisRing.slice(1, 24),
    pelvisRing[24],
    ...[...groinMid].reverse(),
  ];
  const upperLegR = [
    pelvisRing[0],
    ...groinMid,
    pelvisRing[24],
    ...pelvisRing.slice(25, 48),
  ];

  connectRings(topLegL, upperLegL);
  connectRings(topLegR, upperLegR);

  let prevTorsoRing = pelvisRing;
  for (let i = 1; i < torsoSlices.length; i++) {
    const [y, rx, rzBase, sw, rimMix] = torsoSlices[i];
    const nextRing = buildTorsoRing(y, rx, rzBase, sw, i === torsoSlices.length - 1, rimMix || 0);
    connectRings(prevTorsoRing, nextRing);
    prevTorsoRing = nextRing;
  }
  const axillaRing = prevTorsoRing; // 48 vertices

  // =========================================================================
  // 3. SHOULDER TRIFURCATION COBORDISM -> NECK (48) + LEFT ARM (28) + RIGHT ARM (28)
  // =========================================================================
  function buildShoulderSaddle(frontIdx, backIdx, side) {
    const fx = positions[frontIdx * 3];
    const fy = positions[frontIdx * 3 + 1];
    const fz = positions[frontIdx * 3 + 2];
    const bx = positions[backIdx * 3];
    const by = positions[backIdx * 3 + 1];
    const bz = positions[backIdx * 3 + 2];
    const bArm = side > 0 ? BONE_IDX.armL : BONE_IDX.armR;
    // Rounded human acromion-to-deltoid cap curving smoothly without hard corner pinch at front/back seams
    const outerAcromionX = Math.min(shoulderHalf * 0.96, lm.shoulderPivotX + upperR * 0.38) * radCap;
    const acromionTargetY = shoulderY - span * (category === "men" ? 0.028 : 0.020);
    const saddle = [];
    for (let j = 1; j <= 13; j++) {
      const u = j / 14;
      const sinU = Math.sin(Math.PI * u);
      const arch = Math.pow(sinU, 0.82);
      const baseLineX = Math.abs(fx) * (1 - u) + Math.abs(bx) * u;
      const x = side * (baseLineX + (outerAcromionX - baseLineX) * arch);
      const baseLineY = fy * (1 - u) + by * u;
      const y = baseLineY * (1 - arch) + acromionTargetY * arch;
      const z = (fz * (1 - u) + bz * u) * (1 - 0.12 * sinU);
      const wArm = 0.24 + 0.34 * sinU;
      const wNeck = 0.08 * (1 - 0.6 * sinU);
      const wChest = 1 - wArm - wNeck;
      saddle.push(addVertex(x, y, z, 0.88, [[BONE_IDX.chest, wChest], [bArm, wArm], [BONE_IDX.neck, wNeck]], false));
    }
    return saddle;
  }

  const saddleL = buildShoulderSaddle(axillaRing[5], axillaRing[19], 1);
  const saddleR = buildShoulderSaddle(axillaRing[43], axillaRing[29], -1);

  // 28-vertex Left Arm Base Ring: [axillaRing[5..19] (15), SL_13..SL_1 (13)]
  const armBaseL = [
    ...axillaRing.slice(5, 20),
    ...[...saddleL].reverse(),
  ];
  // 28-vertex Right Arm Base Ring: [axillaRing[29..43] (15), SR_1..SR_13 (13)]
  const armBaseR = [
    ...axillaRing.slice(29, 44),
    ...saddleR,
  ];
  // 48-vertex Neck Base Ring: 6 + 13 + 11 + 13 + 5 = 48 vertices
  const neckBaseRing = [
    ...axillaRing.slice(0, 6),
    ...saddleL,
    ...axillaRing.slice(19, 30),
    ...[...saddleR].reverse(),
    ...axillaRing.slice(43, 48),
  ];

  // =========================================================================
  // 4. ARMS, FOREARMS & CONTOURED HUMAN HANDS (N = 28 per arm)
  // =========================================================================
  function armWeightsAtOffset(dyDown, side) {
    const bArm = side > 0 ? BONE_IDX.armL : BONE_IDX.armR;
    const bElbow = side > 0 ? BONE_IDX.elbowL : BONE_IDX.elbowR;
    const bHand = side > 0 ? BONE_IDX.handL : BONE_IDX.handR;
    const upperLen = lm.upperArmLen;
    const foreLen = lm.forearmLen;

    if (dyDown < 0.088) {
      const f = smoothstep(-0.022, 0.088, dyDown);
      return [[BONE_IDX.chest, 1 - f], [bArm, f]];
    }
    if (dyDown < upperLen + 0.042) {
      const f = smoothstep(upperLen - 0.042, upperLen + 0.042, dyDown);
      return [[bArm, 1 - f], [bElbow, f]];
    }
    const wristDist = upperLen + foreLen;
    const fHand = smoothstep(wristDist - 0.025, wristDist + 0.020, dyDown);
    return [[bElbow, 1 - fHand], [bHand, fHand]];
  }

  function buildArmAndHandBranch(baseRing, side) {
    const sx = side * lm.shoulderPivotX;
    const sy = lm.shoulderPivotY;
    const upperLen = lm.upperArmLen;
    const foreLen = lm.forearmLen;
    const wristDist = upperLen + foreLen;
    // True Vitruvian human hand proportions (~17.4cm women, ~19.0cm men, ~14.5cm kids)
    const handLen = H * (kid ? 0.108 : (female ? 0.104 : 0.107));
    const palmLen = handLen * 0.54;
    const fingerLen = handLen * 0.46;
    const palmHalfW = handLen * (female ? 0.212 : 0.224);
    const palmHalfThick = handLen * (female ? 0.070 : 0.076);
    const wristBroadR = Math.max(upperR * 0.44, palmHalfW * 0.70);
    const wristThickR = Math.max(upperR * 0.34, palmHalfThick * 1.28);

    // Strictly convex lateral deltoid contour expanding smoothly from sloped acromion -> deltoid belly -> 3 elbow loops -> anatomical wrist & metacarpal palm
    const armStops = [
      // [dyDown, rMedLat, rAntPost, xShiftOut, zShift, sw, baseMix]
      [Math.max(0.030, upperLen * 0.115), upperR * 0.88, upperR * 0.94, side * upperR * 0.03, 0.001, 0.80, 0.32], // proximal deltoid / axillary transition
      [upperLen * 0.22, upperR * 0.94, upperR * 0.99, side * upperR * 0.035, 0.001, 0.56, 0.12], // lateral deltoid belly
      [upperLen * 0.33, upperR * 0.95, upperR * 0.98, side * upperR * 0.02, 0.001, 0.36, 0.04], // deltoid tuberosity
      [upperLen * 0.50, upperR * 0.90, upperR * 0.96, side * upperR * 0.015, 0.002, 0.24, 0.0], // bicep / tricep belly
      [upperLen * 0.78, upperR * 0.80, upperR * 0.82, side * upperR * 0.01, 0.001, 0.22, 0.0], // distal brachium
      [upperLen * 0.93, upperR * 0.74, upperR * 0.73, 0.0, -0.001, 0.25, 0.0],             // supracondylar elbow loop
      [upperLen, upperR * 0.71, upperR * 0.70, 0.0, -0.002, 0.26, 0.0],             // elbow joint center
      [upperLen + foreLen * 0.08, upperR * 0.73, upperR * 0.74, 0.0, 0.001, 0.25, 0.0],    // proximal forearm loop
      [upperLen + foreLen * 0.22, upperR * 0.75, upperR * 0.77, 0.0, 0.002, 0.22, 0.0],    // brachioradialis swell
      [upperLen + foreLen * 0.50, upperR * 0.60, Math.max(upperR * 0.64, wristBroadR * 1.05), 0.0, 0.002, 0.20, 0.0], // mid forearm
      [upperLen + foreLen * 0.80, upperR * 0.46, Math.max(upperR * 0.54, wristBroadR * 0.94), 0.0, 0.001, 0.20, 0.0], // distal forearm
      [wristDist, wristThickR, wristBroadR, 0.0, 0.0, 0.30, 0.0],          // oval carpal wrist
      [wristDist + palmLen * 0.48, palmHalfThick * 1.12, palmHalfW * 0.96, -side * palmHalfThick * 0.14, palmHalfW * 0.10, 0.45, 0.0], // palm + thenar swell
      [wristDist + palmLen * 0.94, palmHalfThick * 0.94, palmHalfW * 1.00, -side * palmHalfThick * 0.28, palmHalfW * 0.04, 0.65, 0.0], // metacarpal web split
    ];

    let prev = baseRing;
    for (let sIdx = 0; sIdx < armStops.length; sIdx++) {
      const [dy, rML, rAP, xOff, zOff, sw, baseMix] = armStops[sIdx];
      const ring = [];
      for (let k = 0; k < N_ARM; k++) {
        const theta = (2 * Math.PI * k) / N_ARM;
        const zDir = side > 0 ? Math.cos(theta) : -Math.cos(theta);
        const xDir = side > 0 ? -Math.sin(theta) : Math.sin(theta);

        let rx = rML;
        let rz = rAP;
        // Proximal pectoral-deltoid anterior/posterior bridge eliminates under-shoulder Z step
        if (sIdx <= 1 && Math.abs(xDir) < 0.65) {
          rz *= 1 + (sIdx === 0 ? 0.12 : 0.05) * (1 - Math.abs(xDir) / 0.65);
        }
        // Olecranon bony contour at back of elbow
        if (sIdx === 6 && zDir < -0.5) rz *= 1.07;
        // Bicep anterior fullness
        if (sIdx === 3 && zDir > 0.3) rz *= (female ? 1.03 : 1.07);
        // Thenar eminence fullness on thumb side of palm
        if (sIdx >= 12 && zDir > 0.2 && xDir * side < 0) {
          rx *= 1.16;
          rz *= 1.07;
        }

        const bxBase = positions[baseRing[k] * 3];
        const byBase = positions[baseRing[k] * 3 + 1];
        const bzBase = positions[baseRing[k] * 3 + 2];

        const xLevel = sx + xOff + rx * xDir;
        const yLevel = sy - dy;
        const zLevel = zOff + rz * zDir;

        const latFactor = smoothstep(-0.25, 0.45, xDir * side);
        const effBaseMix = baseMix * latFactor;
        const x = effBaseMix > 0 ? lerp(xLevel, bxBase + side * upperR * 0.03, effBaseMix * 0.40) : lerp(xLevel, bxBase, baseMix * 0.28);
        const rawY = effBaseMix > 0 ? lerp(yLevel, byBase - dy * 0.55, effBaseMix * 0.45) : yLevel - 0.008 * (1 - latFactor);
        const prevY = positions[prev[k] * 3 + 1];
        const y = sIdx <= 1 ? Math.min(rawY, prevY - 0.010) : rawY;
        const z = baseMix > 0 ? lerp(zLevel, bzBase, baseMix * 0.35) : zLevel;
        ring.push(addVertex(x, y, z, sw, armWeightsAtOffset(dy, side), false));
      }
      connectRings(prev, ring);
      prev = ring;
    }

    const palmSplitRing = prev; // 28 vertices
    const bHand = side > 0 ? BONE_IDX.handL : BONE_IDX.handR;
    const handWeights = [[bHand, 1]];

    // Thumb-web cobordism on 28-vertex palmSplitRing:
    // Left (+1): thumb centered at k=0 -> [26,27,0,1,2] + 3 webVerts = 8; fingers = [2..26] (25) + 3 webVerts = 28
    // Right (-1): thumb centered at k=14 -> [12,13,14,15,16] + 3 webVerts = 8; fingers = [16..27, 0..12] (25) + 3 webVerts = 28
    const webStartIdx = side > 0 ? 2 : 16;
    const webEndIdx = side > 0 ? 26 : 12;
    const wsX = positions[palmSplitRing[webStartIdx] * 3];
    const wsY = positions[palmSplitRing[webStartIdx] * 3 + 1];
    const wsZ = positions[palmSplitRing[webStartIdx] * 3 + 2];
    const weX = positions[palmSplitRing[webEndIdx] * 3];
    const weY = positions[palmSplitRing[webEndIdx] * 3 + 1];
    const weZ = positions[palmSplitRing[webEndIdx] * 3 + 2];

    const webVerts = [];
    for (let j = 1; j <= 3; j++) {
      const u = j / 4;
      const arch = Math.sin(Math.PI * u);
      webVerts.push(addVertex(
        wsX * (1 - u) + weX * u,
        (wsY * (1 - u) + weY * u) - palmHalfThick * 0.36 * arch,
        (wsZ * (1 - u) + weZ * u) - palmHalfW * 0.08 * arch,
        0.80,
        handWeights,
        false
      ));
    }

    let thumbBase, fingersBase;
    if (side > 0) {
      thumbBase = [
        palmSplitRing[26], palmSplitRing[27], palmSplitRing[0], palmSplitRing[1], palmSplitRing[2],
        ...webVerts,
      ]; // 8 vertices
      fingersBase = [
        ...palmSplitRing.slice(2, 27),
        ...[...webVerts].reverse(),
      ]; // 28 vertices
    } else {
      thumbBase = [
        palmSplitRing[12], palmSplitRing[13], palmSplitRing[14], palmSplitRing[15], palmSplitRing[16],
        ...webVerts,
      ]; // 8 vertices
      fingersBase = [
        ...palmSplitRing.slice(16, 28),
        ...palmSplitRing.slice(0, 13),
        ...[...webVerts].reverse(),
      ]; // 28 vertices
    }

    let tPrev = thumbBase;
    let tcx = 0, tcy = 0, tcz = 0;
    for (const vid of thumbBase) {
      tcx += positions[vid * 3];
      tcy += positions[vid * 3 + 1];
      tcz += positions[vid * 3 + 2];
    }
    tcx /= 8; tcy /= 8; tcz /= 8;

    const thumbLen = handLen * 0.32;
    const baseAngs = thumbBase.map((vid) => Math.atan2(positions[vid * 3 + 2] - tcz, (positions[vid * 3] - tcx) * side));
    const thumbStops = [
      [0.32, 0.91, 0.45],
      [0.64, 0.80, 0.75],
      [0.88, 0.62, 0.92],
      [0.97, 0.36, 0.96],
    ];
    for (const [f, radScale, ovalMix] of thumbStops) {
      const tRing = [];
      const cx = tcx - side * palmHalfThick * 0.34 * f;
      const cy = tcy - thumbLen * f;
      const cz = tcz + palmHalfW * 0.24 * f;
      const ovalRx = palmHalfThick * 0.64 * radScale;
      const ovalRz = palmHalfThick * 0.70 * radScale;
      for (let k = 0; k < 8; k++) {
        const vx = positions[thumbBase[k] * 3] - tcx;
        const vz = positions[thumbBase[k] * 3 + 2] - tcz;
        const ang = baseAngs[k];
        const ox = side * ovalRx * Math.cos(ang);
        const oz = ovalRz * Math.sin(ang);
        tRing.push(addVertex(
          cx + vx * radScale * (1 - ovalMix) + ox * ovalMix,
          cy,
          cz + vz * radScale * (1 - ovalMix) + oz * ovalMix,
          0.34,
          handWeights,
          false
        ));
      }
      connectRings(tPrev, tRing);
      tPrev = tRing;
    }
    const thumbTip = addVertex(
      tcx - side * palmHalfThick * 0.35,
      tcy - thumbLen * 0.99,
      tcz + palmHalfW * 0.25,
      0.34,
      handWeights,
      false
    );
    capTop(tPrev, thumbTip);

    let fcx = 0, fcy = 0, fcz = 0;
    for (const vid of fingersBase) {
      fcx += positions[vid * 3];
      fcy += positions[vid * 3 + 1];
      fcz += positions[vid * 3 + 2];
    }
    fcx /= 28; fcy /= 28; fcz /= 28;

    const pronAng = -0.26 * side; // natural relaxed inward palm angle (~15 deg around Y)
    const cosPron = Math.cos(pronAng);
    const sinPron = Math.sin(pronAng);
    const mcpStops = [[0.14, 1.00]];
    let fPrev = fingersBase;
    for (const [f, zScaleF] of mcpStops) {
      const mRing = [];
      for (let k = 0; k < 28; k++) {
        const bx = positions[fingersBase[k] * 3];
        const by = positions[fingersBase[k] * 3 + 1];
        const bz = positions[fingersBase[k] * 3 + 2];
        const dx = (bx - fcx) * 0.96;
        const dz = (bz - fcz) * zScaleF;
        mRing.push(addVertex(
          fcx + dx * cosPron - dz * sinPron,
          by - fingerLen * f,
          fcz + dx * sinPron + dz * cosPron,
          0.36,
          handWeights,
          false
        ));
      }
      connectRings(fPrev, mRing);
      fPrev = mRing;
    }

    const splitLoopPair = (ring, idxA, idxB, webVertsArr) => ({
      high: [...ring.slice(idxA, idxB + 1), ...[...webVertsArr].reverse()],
      low: [...ring.slice(idxB), ...ring.slice(0, idxA + 1), ...webVertsArr],
    });
    const makeWebBetween = (vidA, vidB, count, dropY, shiftX) => {
      const ax = positions[vidA * 3], ay = positions[vidA * 3 + 1], az = positions[vidA * 3 + 2];
      const bx = positions[vidB * 3], by = positions[vidB * 3 + 1], bz = positions[vidB * 3 + 2];
      const out = [];
      for (let j = 1; j <= count; j++) {
        const u = j / (count + 1);
        const arch = Math.sin(Math.PI * u);
        out.push(addVertex(
          ax * (1 - u) + bx * u + shiftX * arch,
          ay * (1 - u) + by * u - dropY * arch,
          az * (1 - u) + bz * u,
          0.42,
          handWeights,
          false
        ));
      }
      return out;
    };

    // Split MCP ring cleanly at Middle-Ring interdigital saddle into 2 paired branches (Ring+Pinky, Index+Middle)
    const webMR = makeWebBetween(fPrev[5], fPrev[19], 3, fingerLen * 0.035, -side * palmHalfThick * 0.08);
    const splitMR = splitLoopPair(fPrev, 5, 19, webMR); // high: Ring+Pinky (18 verts), low: Index+Middle (18 verts)

    const extrudeSubPalm = (baseSubRing, dropF, zSpread) => {
      let sxC = 0, syC = 0, szC = 0;
      for (const vid of baseSubRing) { sxC += positions[vid * 3]; syC += positions[vid * 3 + 1]; szC += positions[vid * 3 + 2]; }
      sxC /= baseSubRing.length; syC /= baseSubRing.length; szC /= baseSubRing.length;
      const out = [];
      for (const vid of baseSubRing) {
        const dx = positions[vid * 3] - sxC;
        const dy = positions[vid * 3 + 1] - syC;
        const dz = positions[vid * 3 + 2] - szC;
        out.push(addVertex(
          sxC + dx * 0.94 - side * palmHalfThick * 0.10,
          positions[vid * 3 + 1] - fingerLen * dropF,
          szC + dz * zSpread + 0.0005 * Math.sign(szC - fcz),
          0.32,
          handWeights,
          false
        ));
      }
      connectRings(baseSubRing, out);
      return out;
    };

    const rpRing = extrudeSubPalm(splitMR.high, 0.09, 1.02);
    const imRing = extrudeSubPalm(splitMR.low, 0.09, 1.02);

    // Split Ring+Pinky (18 verts -> Pinky 11 verts, Ring 13 verts) & Index+Middle (18 verts -> Index 10 verts, Middle 14 verts)
    const webRP = makeWebBetween(rpRing[3], rpRing[11], 2, fingerLen * 0.025, -side * palmHalfThick * 0.06);
    const splitRP = splitLoopPair(rpRing, 3, 11, webRP);

    const webIM = makeWebBetween(imRing[3], imRing[11], 2, fingerLen * 0.025, -side * palmHalfThick * 0.06);
    const splitIM = splitLoopPair(imRing, 3, 11, webIM);

    const extrudeDigit = (dRing, lenScale, splayZ, curlScale, tipOffsetRatio = 0) => {
      let cx0 = 0, cy0 = 0, cz0 = 0;
      const n = dRing.length;
      for (const vid of dRing) { cx0 += positions[vid * 3]; cy0 += positions[vid * 3 + 1]; cz0 += positions[vid * 3 + 2]; }
      cx0 /= n; cy0 /= n; cz0 /= n;
      const dLen = fingerLen * lenScale;
      const dAngs = dRing.map((vid) => Math.atan2(positions[vid * 3 + 2] - cz0, (positions[vid * 3] - cx0) * side));
      let dRx = 0, dRz = 0;
      for (const vid of dRing) {
        dRx = Math.max(dRx, Math.abs(positions[vid * 3] - cx0));
        dRz = Math.max(dRz, Math.abs(positions[vid * 3 + 2] - cz0));
      }
      const baseFingerR = clamp(0.52 * (dRx + dRz), palmHalfThick * 0.40, palmHalfThick * 0.64);
      const stops = [
        [0.32, 0.91, 0.22],
        [0.64, 0.80, 0.58],
        [0.88, 0.64, 0.92],
        [0.97, 0.38, 1.08],
      ];
      let dPrev = dRing;
      for (const [df, rMul, curlMul] of stops) {
        const ring = [];
        const cx = cx0 - side * palmHalfThick * curlScale * curlMul;
        const cy = cy0 - dLen * df;
        const cz = cz0 + palmHalfW * splayZ * df;
        const ovalRx = baseFingerR * rMul;
        const ovalRz = baseFingerR * rMul * 1.05;
        for (let k = 0; k < n; k++) {
          const vx = positions[dRing[k] * 3] - cx0;
          const vz = positions[dRing[k] * 3 + 2] - cz0;
          const ang = dAngs[k];
          const ox = side * ovalRx * Math.cos(ang);
          const oz = ovalRz * Math.sin(ang);
          const oMix = 0.45 + 0.52 * df;
          ring.push(addVertex(
            cx + vx * rMul * (1 - oMix) + ox * oMix,
            cy,
            cz + vz * rMul * (1 - oMix) + oz * oMix,
            df > 0.85 ? 0.36 : 0.22,
            handWeights,
            false
          ));
        }
        connectRings(dPrev, ring);
        dPrev = ring;
      }
      const tipApex = addVertex(
        cx0 - side * palmHalfThick * curlScale * 1.11,
        cy0 - dLen * (1.00 + tipOffsetRatio),
        cz0 + palmHalfW * splayZ,
        0.38,
        handWeights,
        false
      );
      capTop(dPrev, tipApex);
    };

    extrudeDigit(splitIM.high, 0.90, 0.14, 0.54);  // Index finger
    extrudeDigit(splitIM.low,  1.00, 0.03, 0.60);  // Middle finger
    extrudeDigit(splitRP.low,  0.93, -0.05, 0.65); // Ring finger
    extrudeDigit(splitRP.high, 0.72, -0.14, 0.72); // Pinky finger
  }

  buildArmAndHandBranch(armBaseL, 1);
  buildArmAndHandBranch(armBaseR, -1);

  // =========================================================================
  // 5. NECK -> SUBMENTAL TUCK -> SCULPTED HUMAN JAW, FACE, EARS & CRANIUM (N = 48)
  // =========================================================================
  const neckSpan = Math.max(H * 0.025, neckTopY - shoulderY);
  const headCenterY = neckTopY + headH * 0.50;

  // Smooth equilateral anterior azimuth concentrating ~1.4x facial resolution cleanly without x=0 bunching
  function headAzimuth(k, frontFocus) {
    const wrapped = k <= 24 ? k : k - 48; // (-24 .. +24]
    const theta = (2 * Math.PI * wrapped) / 48;
    return theta - frontFocus * (0.28 * Math.sin(theta) + 0.04 * Math.sin(2 * theta));
  }

  function superGauss(x, center, halfW, power = 2.4) {
    const u = Math.abs(x - center) / (halfW || 1e-4);
    return u >= 3.2 ? 0 : Math.exp(-Math.pow(u, power));
  }

  const neckSpecs = [
    // [ny, nrx, nrz, zShift, sw, focus]
    [shoulderY + neckSpan * 0.46, neckR * 0.99, neckR * 0.98, 0.002, 0.42, 0.25],
    [shoulderY + neckSpan * 0.70, neckR * 0.91, neckR * 0.93, 0.004, 0.30, 0.55],
    [shoulderY + neckSpan * 0.91, neckR * 0.87, neckR * 0.90, 0.006, 0.20, 0.82],
  ];

  // Two naturally sloped trapezius / supraclavicular rings rise ~15-18 deg from sloped acromion up to side of neck!
  let prevHeadRing = neckBaseRing;
  for (const [trapFrac, yLiftFrac, swTrap] of [[0.34, 0.17, 0.46], [0.68, 0.33, 0.44]]) {
    const tRing = [];
    const targetNy = shoulderY + neckSpan * yLiftFrac;
    for (let k = 0; k < 48; k++) {
      const baseVid = neckBaseRing[k] * 3;
      const bx0 = positions[baseVid], by0 = positions[baseVid + 1], bz0 = positions[baseVid + 2];
      const phi = headAzimuth(k, 0.14 * trapFrac);
      const cosP = Math.cos(phi);
      const absPhi = Math.abs(phi);
      const tx = neckR * (trapFrac < 0.5 ? 1.10 : 1.02) * Math.sin(phi);
      // Suprasternal jugular hollow between sternocleidomastoid heads at base of throat
      const jugularNotch = 0.0038 * bumpWindow(phi, 0, 0.36) * (1 - trapFrac * 0.55);
      const clavBridge = 0.0030 * (bumpWindow(absPhi, 0.52, 0.30)) * (1 - trapFrac * 0.35);
      const tz = 0.002 + neckR * 0.98 * cosP - jugularNotch + clavBridge;
      const x = bx0 * (1 - trapFrac) + tx * trapFrac;
      // Natural slightly concave human trapezius slope from acromion up to side of neck
      const trapArch = Math.pow(trapFrac, 0.92);
      const postTrapLift = span * 0.005 * Math.max(0, -cosP) * (1 - trapFrac);
      const y = by0 * (1 - trapArch) + targetNy * trapArch + postTrapLift;
      const z = bz0 * (1 - trapFrac) + tz * trapFrac;
      const bArm = x >= 0 ? BONE_IDX.armL : BONE_IDX.armR;
      const latRatio = clamp((Math.abs(x) - neckR * 1.15) / Math.max(0.04, shoulderHalf * 0.8), 0, 1);
      const weights = [
        [BONE_IDX.chest, 0.72 - 0.18 * trapFrac],
        [BONE_IDX.neck, 0.28 * trapFrac],
        [bArm, 0.22 * latRatio * (1 - trapFrac)],
      ];
      tRing.push(addVertex(x, y, z, swTrap, weights, false));
    }
    connectRings(prevHeadRing, tRing);
    prevHeadRing = tRing;
  }

  for (const [ny, nrx, nrz, zShift, sw, focus] of neckSpecs) {
    const ring = [];
    const fHead = smoothstep(shoulderY + neckSpan * 0.65, neckTopY + headH * 0.10, ny);
    const fNeck = smoothstep(shoulderY - 0.02, shoulderY + neckSpan * 0.35, ny);
    const wChest = Math.max(0, 1 - fNeck) * 0.35;
    const wHead = fHead * 0.35;
    const wNeck = Math.max(0, 1 - wChest - wHead);
    const weights = [[BONE_IDX.neck, wNeck], [BONE_IDX.chest, wChest], [BONE_IDX.head, wHead]];

    for (let k = 0; k < 48; k++) {
      const phi = headAzimuth(k, focus);
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      // Sternocleidomastoid V-tendon convergence from mastoid toward sternal notch + gentle cervical concavity
      const nyFrac = clamp((ny - shoulderY) / (neckSpan || 0.05), 0, 1);
      const scmPhi = lerp(0.40, 1.05, nyFrac);
      const scm = 1 + 0.026 * (bumpWindow(phi, scmPhi, 0.32) + bumpWindow(phi, -scmPhi, 0.32));
      const postConcave = -0.0028 * Math.sin(Math.PI * nyFrac) * Math.max(0, -cosP);
      ring.push(addVertex(
        nrx * sinP * scm,
        ny,
        zShift + nrz * cosP + postConcave,
        sw,
        weights,
        false
      ));
    }
    connectRings(prevHeadRing, ring);
    prevHeadRing = ring;
  }

  // Authentic Classical Human Craniofacial Profile (Loomis / Bammes canon):
  // Flat-bottomed central chin pad (|phi| < 0.32) transitions into a diagonal mandibular
  // border rising to gonial jaw corner (-0.27) and occipital skull base (-0.13).
  const headWidthScale = d.headWidthScale ?? (kid ? 0.82 : (female ? 0.78 : 0.81));
  const headDepthScale = d.headDepthScale ?? 0.92;
  const neckRxFrac = clamp((neckR * 0.94) / headH, 0.185, 0.275);
  const neckRzFrac = clamp((neckR * 0.95) / headH, 0.185, 0.275);

  const headSlices = [
    // [yFrac, craniumFrac, sw]
    [-0.485, 0.340, 0.24], // upper throat / hyoid junction
    [-0.445, 0.356, 0.20], // smooth submental transition
    [-0.425, 0.368, 0.18], // smoothed sub-chin pad blend
    [-0.405, 0.378, 0.12], // chin (menton) rounded pad
    [-0.348, 0.396, 0.020], // mentolabial hollow & anterior jaw taper
    [-0.285, 0.400, 0.020], // lower lip cushion & gonial mandibular angle
    [-0.238, 0.403, 0.020], // oral rima / mouth corners
    [-0.196, 0.405, 0.020], // upper lip Cupid's bow & philtrum
    [-0.158, 0.407, 0.020], // subnasale / columella septum beneath nose
    [-0.125, 0.409, 0.020], // pronasale rounded nasal tip & nostril alae
    [-0.075, 0.411, 0.020], // mid nasal dorsum & malar cheeks
    [-0.020, 0.412, 0.020], // upper nasal bridge & infraorbital rim
    [0.036, 0.412, 0.020], // almond eyes & nasion root
    [0.092, 0.413, 0.030], // supraorbital brow arch & glabella
    [0.175, 0.410, 0.08], // frontal forehead
    [0.280, 0.390, 0.10], // upper forehead / trichion
    [0.380, 0.332, 0.11], // parietal cranial vault
    [0.460, 0.212, 0.12], // crown arch
  ];

  const jawSlopeRise = category === "men" ? 0.136 : (kid ? 0.132 : 0.148);
  const ovalChinNarrow = category === "men" ? 0.18 : (kid ? 0.16 : 0.21);

  for (const [yf, crFrac, sw] of headSlices) {
    const yLocal = yf * headH;
    const yWorld = headCenterY + yLocal;
    const fHead = smoothstep(-0.48 * headH, -0.36 * headH, yLocal);
    const weights = [[BONE_IDX.head, 0.52 + 0.48 * fHead], [BONE_IDX.neck, 0.48 * (1 - fHead)]];

    const ring = [];
    for (let k = 0; k < 48; k++) {
      const phi = headAzimuth(k, 1.0);
      const absPhi = Math.abs(phi);
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);

      // Flat-bottomed central chin (|phi| <= 0.30 -> constant -0.422, zero midline notch!) sloping up along mandible
      const latMandible = smoothstep(0.30, 1.52, absPhi);
      const jawLineY = -0.422 + jawSlopeRise * Math.pow(latMandible, 1.28) + 0.145 * smoothstep(1.38, 2.35, absPhi);
      const skullProg = smoothstep(jawLineY - 0.055, jawLineY + 0.045, yf);

      // Natural oval face silhouette tapering from cheekbones (-0.02) down to rounded chin (-0.42)
      const ovalTaper = yf < -0.01
        ? (1 - ovalChinNarrow * Math.pow(smoothstep(-0.01, -0.425, yf), 1.20))
        : 1.0;

      const rxFrac = neckRxFrac * (1 - skullProg) + (crFrac * headWidthScale * ovalTaper) * skullProg;
      const rzFrac = neckRzFrac * (1 - skullProg) + (crFrac * headDepthScale) * skullProg;

      const zShift = headH * (
        0.008 * (1 - skullProg)
        + (yf < 0.04 ? 0.016 : 0.016 * (1 - smoothstep(0.04, 0.36, yf)) - 0.008 * smoothstep(0.04, 0.36, yf)) * skullProg
      );

      const x = rxFrac * headH * sinP;
      const zRaw = rzFrac * headH * cosP;
      let dz = 0;
      let dx = 0;

      // 1. Supraorbital brow ridge & gentle nasion saddle
      const browAmp = headH * (category === "men" ? 0.016 : (kid ? 0.007 : 0.010));
      dz += browAmp * bumpWindow(yLocal, headH * 0.090, headH * 0.048) * superGauss(phi, 0, 0.56, 2.6);
      dz -= headH * 0.004 * bumpWindow(yLocal, headH * 0.046, headH * 0.032) * superGauss(phi, 0, 0.20, 2.6);

      // 2. Recessed almond orbital eye sockets
      const orbitAmp = -headH * 0.0135;
      const orbitLobe = superGauss(phi, 0.37, 0.19, 2.2) + superGauss(phi, -0.37, 0.19, 2.2);
      dz += orbitAmp * bumpWindow(yLocal, headH * 0.036, headH * 0.044) * orbitLobe;

      // 3. Sculpted human nose with rounded dorsum, columella septum & soft nostril wings
      const noseProfile = smoothstep(headH * 0.046, -headH * 0.035, yLocal)
        * (0.60 + 0.40 * smoothstep(-headH * 0.020, -headH * 0.120, yLocal))
        * (1 - smoothstep(-headH * 0.118, -headH * 0.172, yLocal));
      const noseAmp = headH * (category === "men" ? 0.046 : (kid ? 0.035 : 0.041));
      dz += noseAmp * noseProfile * superGauss(phi, 0, 0.165, 3.0);
      dz += headH * 0.0045 * noseProfile * superGauss(phi, 0, 0.095, 2.2);

      // Rounded nasal tip globe, central columella bridge, & soft nostril wings (alae)
      const tipGlobe = headH * (category === "men" ? 0.010 : 0.008);
      dz += tipGlobe * bumpWindow(yLocal, -headH * 0.122, headH * 0.038) * superGauss(phi, 0, 0.185, 2.8);
      dz += headH * 0.011 * bumpWindow(yLocal, -headH * 0.156, headH * 0.028) * superGauss(phi, 0, 0.12, 2.4);
      const alarLobe = superGauss(phi, 0.185, 0.085, 2.2) + superGauss(phi, -0.185, 0.085, 2.2);
      dz += headH * 0.009 * bumpWindow(yLocal, -headH * 0.130, headH * 0.030) * alarLobe;

      // 4. Warm natural smiling lips, upturned oral rima & gentle corner dimples
      const smileAmp = headH * (category === "men" ? 0.023 : 0.0285);
      const smileRise = smileAmp * Math.pow(clamp(absPhi / 0.30, 0, 1), 1.48) * (1 - smoothstep(0.30, 0.48, absPhi));
      dz += headH * 0.0155 * bumpWindow(yLocal - smileRise * 0.72, -headH * 0.200, headH * 0.038) * superGauss(phi, 0, 0.295, 2.5);
      dz += headH * 0.0028 * bumpWindow(yLocal, -headH * 0.194, headH * 0.022) * superGauss(phi, 0, 0.085, 2.0);
      dz -= headH * 0.0045 * bumpWindow(yLocal - smileRise, -headH * 0.238, headH * 0.020) * superGauss(phi, 0, 0.285, 2.4);
      dz += headH * 0.0145 * bumpWindow(yLocal - smileRise * 0.85, -headH * 0.276, headH * 0.038) * superGauss(phi, 0, 0.275, 2.5);
      const cornerDimple = superGauss(phi, 0.29, 0.068, 2.2) + superGauss(phi, -0.29, 0.068, 2.2);
      dz -= headH * 0.0034 * bumpWindow(yLocal - smileAmp * 0.45, -headH * 0.220, headH * 0.024) * cornerDimple;
      const smileCheekLift = superGauss(phi, 0.34, 0.15, 2.1) + superGauss(phi, -0.34, 0.15, 2.1);
      dz += headH * 0.0085 * bumpWindow(yLocal, -headH * 0.130, headH * 0.060) * smileCheekLift;

      // 5. Mentolabial hollow & ultra-broad, smooth rounded human chin pad
      dz -= headH * 0.006 * bumpWindow(yLocal, -headH * 0.340, headH * 0.032) * superGauss(phi, 0, 0.34, 2.6);
      const chinAmp = headH * (category === "men" ? 0.016 : (kid ? 0.011 : 0.014));
      const chinSigma = category === "men" ? 0.42 : 0.36;
      dz += chinAmp * bumpWindow(yLocal, -headH * 0.398, headH * 0.052) * superGauss(phi, 0, chinSigma, 3.0);

      // Subtle mandibular gonial definition below ears
      const gonialAmp = headH * (category === "men" ? 0.016 : 0.007);
      const jawLobe = superGauss(phi, 1.15, 0.28, 2.0) + superGauss(phi, -1.15, 0.28, 2.0);
      dx += Math.sign(sinP) * gonialAmp * bumpWindow(yLocal, -headH * 0.265, headH * 0.075) * jawLobe;

      // 6. Healthy anterior midface & malar cheek fullness (lifted for warm smile + soft youth buccal pad)
      const cheekAmp = headH * (female ? 0.020 : (kid ? 0.021 : 0.016));
      const cheekLobe = superGauss(phi, 0.50, 0.35, 2.2) + superGauss(phi, -0.50, 0.35, 2.2);
      dz += cheekAmp * bumpWindow(yLocal, -headH * 0.105, headH * 0.185) * cheekLobe;
      if (kid) {
        dz += headH * 0.007 * bumpWindow(yLocal, -headH * 0.165, headH * 0.095) * cheekLobe;
      }

      const cheekMorph = clamp(d.morph?.cheekFullness ?? 0, -0.15, 0.25);
      if (Math.abs(cheekMorph) > 1e-4) {
        const midFaceWin = bumpWindow(yLocal, -headH * 0.14, headH * 0.16);
        const latCheekLobe = superGauss(phi, 0.75, 0.42, 2.0) + superGauss(phi, -0.75, 0.42, 2.0);
        dx += Math.sign(sinP) * headH * 0.045 * cheekMorph * midFaceWin * latCheekLobe;
        dz += headH * 0.025 * cheekMorph * midFaceWin * (superGauss(phi, 0.50, 0.38, 2.0) + superGauss(phi, -0.50, 0.38, 2.0));
      }

      // 7. Integrated sculpted human ears (helix + concha hollow) aligned between brow (+0.08) and nose base (-0.14)
      const earLobe = bumpWindow(phi, 1.62, 0.18) + bumpWindow(phi, -1.62, 0.18);
      const earConcha = bumpWindow(phi, 1.58, 0.08) + bumpWindow(phi, -1.58, 0.08);
      const earYWin = bumpWindow(yLocal, -headH * 0.03, headH * 0.115);
      dx += Math.sign(sinP) * headH * (0.040 * earLobe - 0.010 * earConcha) * earYWin;
      dz -= headH * 0.012 * earLobe * earYWin;

      // 8. Natural occipital skull curve at back of head
      const backWeight = Math.max(0, -cosP);
      dz -= headH * 0.046 * bumpWindow(yLocal, headH * 0.11, headH * 0.26) * backWeight;

      ring.push(addVertex(x + dx, yWorld, zShift + zRaw + dz, sw, weights, false));
    }

    connectRings(prevHeadRing, ring);
    prevHeadRing = ring;
  }

  const cranialApex = addVertex(0, headCenterY + headH * 0.50, -headH * 0.02, 0.18, [[BONE_IDX.head, 1]], false);
  capTop(prevHeadRing, cranialApex);

  // =========================================================================
  // 6. VOLUME-PRESERVING TAUBIN SMOOTHING ON SADDLE JUNCTIONS & FACIAL CONTOURS
  // =========================================================================
  const vCount = positions.length / 3;
  const neighbors = Array.from({ length: vCount }, () => new Set());
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    neighbors[a].add(b); neighbors[a].add(c);
    neighbors[b].add(a); neighbors[b].add(c);
    neighbors[c].add(a); neighbors[c].add(b);
  }
  const adj = neighbors.map((s) => Array.from(s));
  const tempPos = new Float64Array(positions.length);

  function laplacianStep(factor) {
    tempPos.set(positions);
    for (let v = 0; v < vCount; v++) {
      const w = smoothW[v];
      if (w <= 0.001) continue;
      const nb = adj[v];
      const deg = nb.length;
      if (!deg) continue;
      let ax = 0, ay = 0, az = 0;
      for (let i = 0; i < deg; i++) {
        const u = nb[i] * 3;
        ax += tempPos[u];
        ay += tempPos[u + 1];
        az += tempPos[u + 2];
      }
      ax /= deg; ay /= deg; az /= deg;
      const idx3 = v * 3;
      const step = factor * w;
      positions[idx3] = tempPos[idx3] + step * (ax - tempPos[idx3]);
      const newY = tempPos[idx3 + 1] + step * (ay - tempPos[idx3 + 1]);
      positions[idx3 + 1] = floorLock[v] ? Math.max(0, newY) : newY;
      positions[idx3 + 2] = tempPos[idx3 + 2] + step * (az - tempPos[idx3 + 2]);
    }
  }

  for (let iter = 0; iter < 7; iter++) {
    laplacianStep(0.46);
    laplacianStep(-0.486);
  }

  // Apply Blender-authored anatomical sculpt & LENGTH_WEIGHTED corrective-smooth deltas
  if (!opts.skipSculpt) {
    applyBlenderSculptDeltas(positions, floorLock, category, d, collisionSafe ? 0.65 : 1.0);
  }

  // Grounding pass: shift entire mesh vertically by millimeter residual if needed so plantar soles touch y = 0.000
  let minY = Infinity;
  for (let v = 0; v < vCount; v++) {
    const y = positions[v * 3 + 1];
    if (y < minY) minY = y;
  }
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-6) {
    for (let v = 0; v < vCount; v++) {
      positions[v * 3 + 1] -= minY;
    }
  }

  // Assemble Three.js BufferGeometry
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIdx, 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWgt, 4));

  // Anatomical Subsurface Dermal & Ambient-Occlusion Vertex Shading (multiplicative tint ~[0.84..1.05])
  const vColors = new Float32Array(vCount * 3);
  const mouthYRel = -headH * 0.238;
  const lipSaturation = female ? 1.0 : (kid ? 0.68 : 0.60);
  for (let v = 0; v < vCount; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    let cr = 1.0, cg = 1.0, cb = 1.0;

    // 1. Craniofacial subsurface flush & subtle AO pockets
    const yHead = y - headCenterY;
    if (yHead >= -headH * 0.65 && Math.abs(x) < headH * 0.55) {
      const zFront = Math.max(0, z - headH * 0.02);
      const phiF = Math.atan2(x, Math.max(0.01, zFront));
      const absPhiF = Math.abs(phiF);
      if (z > 0) {
        // Warm rosy malar cheek blush + subtle nasal bridge/tip highlight
        const cheek = bumpWindow(yHead, -headH * 0.044, headH * 0.120) * bumpWindow(absPhiF, 0.50, 0.35);
        const warmFace = cheek * (female || kid ? 0.82 : 0.50);
        cr += 0.038 * warmFace;
        cg -= 0.032 * warmFace;
        cb -= 0.040 * warmFace;
        const noseBridgeHi = bumpWindow(yHead, -headH * 0.055, headH * 0.095) * bumpWindow(absPhiF, 0, 0.095);
        cr += 0.024 * noseBridgeHi;
        cg += 0.020 * noseBridgeHi;
        cb += 0.016 * noseBridgeHi;

        // Integrated natural smiling vermilion lip base tone blending smoothly into skin
        const smileAmpV = headH * (category === "men" ? 0.023 : 0.0285);
        const smileRiseV = smileAmpV * Math.pow(clamp(absPhiF / 0.30, 0, 1), 1.48) * (1 - smoothstep(0.30, 0.48, absPhiF));
        const cupidsY = mouthYRel + smileRiseV * 0.85 + headH * 0.011 * bumpWindow(absPhiF, 0.10, 0.10);
        const lipVert = bumpWindow(yHead, cupidsY, headH * 0.044);
        const lipHoriz = bumpWindow(absPhiF, 0, 0.36);
        const lipMask = lipVert * lipHoriz * smoothstep(0.02, 0.24, zFront / headH);
        if (lipMask > 0.01) {
          cr += 0.068 * lipMask * lipSaturation;
          cg -= 0.132 * lipMask * lipSaturation;
          cb -= 0.142 * lipMask * lipSaturation;
        }
        // Subtle upturned oral rima parting crease & gentle corner smile dimple
        const rimaCrease = bumpWindow(yHead, mouthYRel + smileRiseV - headH * 0.002, headH * 0.012) * bumpWindow(absPhiF, 0, 0.31);
        const cornerAO = bumpWindow(yHead, mouthYRel + smileAmpV * 0.88, headH * 0.018) * bumpWindow(absPhiF, 0.29, 0.068) * 0.020;
        cr -= 0.024 * rimaCrease + cornerAO; cg -= 0.030 * rimaCrease + cornerAO; cb -= 0.030 * rimaCrease + cornerAO;

        // Soft orbital socket + under-brow + delicate nostril-wing AO depth
        const orbitAO = bumpWindow(yHead, headH * 0.038, headH * 0.052) * bumpWindow(absPhiF, 0.37, 0.22);
        const underNoseAO = bumpWindow(yHead, -headH * 0.154, headH * 0.020) * bumpWindow(absPhiF, 0.11, 0.055);
        const aoDrop = Math.min(0.08, orbitAO * 0.032 + underNoseAO * 0.042);
        cr -= aoDrop; cg -= aoDrop * 1.08; cb -= aoDrop * 1.12;
      }
      // Submental jawline & neck-base ambient shadow
      const jawAO = bumpWindow(yHead, -headH * 0.46, headH * 0.11) * smoothstep(0.3, -0.05, z / headH);
      const earWarm = bumpWindow(yHead, -headH * 0.03, headH * 0.11) * bumpWindow(Math.abs(x), headH * 0.32, headH * 0.09);
      cr += 0.025 * earWarm - 0.007 * jawAO;
      cg -= 0.035 * earWarm + 0.009 * jawAO;
      cb -= 0.040 * earWarm + 0.010 * jawAO;
    } else if (y < shoulderY + span * 0.04 && y > hipY * 0.25) {
      // 2. Subtle anatomical subsurface warmth on clavicles, palms/knuckles, scapulae, knees & ankles
      const clavicle = bumpWindow(y, shoulderY - span * 0.02, span * 0.08) * bumpWindow(Math.abs(x), shoulderHalf * 0.45, shoulderHalf * 0.38) * Math.max(0, z / (chestR || 0.15));
      const sternalNotchAO = bumpWindow(y, shoulderY - span * 0.012, span * 0.032) * bumpWindow(x, 0, neckR * 0.95) * Math.max(0, z / (chestR || 0.15));
      const spineAO = bumpWindow(y, hipY + span * 0.52, span * 0.36) * bumpWindow(x, 0, chestR * 0.18) * Math.max(0, -z / (chestR || 0.15));
      const kneeWarm = bumpWindow(y, lm.kneeY, H * 0.055) * Math.max(0, z / (thighR || 0.1));
      const axillaAO = bumpWindow(y, shoulderY - span * 0.09, span * 0.055) * bumpWindow(Math.abs(x), chestR * 0.96, upperR * 0.7);
      const warmB = Math.min(1, clavicle * 0.42 + kneeWarm * 0.48);
      cr += 0.026 * warmB - 0.055 * axillaAO - 0.028 * sternalNotchAO - 0.020 * spineAO;
      cg -= 0.024 * warmB + 0.062 * axillaAO + 0.030 * sternalNotchAO + 0.022 * spineAO;
      cb -= 0.028 * warmB + 0.066 * axillaAO + 0.032 * sternalNotchAO + 0.024 * spineAO;
    }
    // 3. Hand palm & interdigital shadow depth
    const wristWorldY = lm.shoulderPivotY - lm.upperArmLen - lm.forearmLen;
    if (y < wristWorldY + 0.01 && Math.abs(x) > shoulderHalf * 0.65) {
      const handSpanY = H * (kid ? 0.108 : (female ? 0.104 : 0.107));
      const palmFlush = smoothstep(wristWorldY + 0.01, wristWorldY - handSpanY * 0.78, y);
      cr += 0.028 * palmFlush;
      cg -= 0.026 * palmFlush;
      cb -= 0.032 * palmFlush;
    }

    vColors[v * 3] = clamp(cr, 0.76, 1.07);
    vColors[v * 3 + 1] = clamp(cg, 0.72, 1.05);
    vColors[v * 3 + 2] = clamp(cb, 0.70, 1.05);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(vColors, 3));

  // Cylindrical-vertical UV mapping so textures/decals behave predictably if inspected
  const uvs = new Float32Array(vCount * 2);
  for (let v = 0; v < vCount; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    const u = (Math.atan2(x, z) / (2 * Math.PI)) + 0.5;
    uvs[v * 2] = u;
    uvs[v * 2 + 1] = clamp(y / (H || 1.7), 0, 1);
  }
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));

  const IndexArray = vCount > 65535 ? Uint32Array : Uint16Array;
  geo.setIndex(new THREE.BufferAttribute(new IndexArray(indices), 1));
  computeAngleWeightedNormals(THREE, geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  return geo;
}

/**
 * Attaches refined, flush facial details (almond eyes, iris/pupil/catchlight,
 * feathered brows, subtle satin lip glaze), customizable textured hairstyles,
 * and category-tailored 3D headwear (hijabs, ghutra/shemagh & iqal, shawls, hats)
 * directly onto the `head` bone, sampling exact triangle coordinates from
 * `bodyGeo` so features never get buried by skin or cause Z-fighting.
 */
function populateHeadFeatures(THREE, headBone, headH, category, customHairColor, bodyGeo = null, headCenterY = 0, lowPower = false, customSkinColor = null, hairStyle = null, styleOptions = {}) {
  const female = category === "women" || category === "girls";
  const kid = category === "girls" || category === "boys";
  const dims = styleOptions?.dims || null;
  const headWidthScale = styleOptions?.headWidthScale ?? (kid ? 0.82 : (female ? 0.78 : 0.81));
  const headDepthScale = styleOptions?.headDepthScale ?? 0.92;
  const hairTypeSpec = getHairTypeSpec(styleOptions?.hairType);
  const lengthSpec = getHairLengthSpec(styleOptions?.hairLength);
  const highlightSpec = getHairHighlightSpec(styleOptions?.hairHighlight);
  const headwearSpec = getHeadwearSpec(styleOptions?.headwear);
  const hasHeadwear = headwearSpec.id !== "none";
  const hidesHairUnderHeadwear = Boolean(hasHeadwear && headwearSpec.hidesHair);
  const crownCompression = hasHeadwear && headwearSpec.coversCrown && !hidesHairUnderHeadwear ? 0.28 : 1.0;
  const hwFabricSpec = getHeadwearFabricSpec(styleOptions?.headwearFabric || headwearSpec.defaultFabric);
  const hwLengthSpec = getHeadwearLengthSpec(styleOptions?.headwearLength || headwearSpec.defaultLength);
  const hasEyeScreen = Boolean(
    headwearSpec.isNiqab && (styleOptions?.niqabEyeScreen != null ? styleOptions.niqabEyeScreen : headwearSpec.defaultEyeScreen)
  );
  const undercapHex = hexToInt(
    styleOptions?.undercapColor ?? headwearSpec.defaultUndercapColor,
    0x18191e
  );

  // Anatomical torso landmarks in headBone-local coordinates (yLocal = yWorld - headCenterY)
  const yShoulder = (dims ? dims.shoulderY : headCenterY - headH * 0.90) - headCenterY;
  const yChest = (dims ? dims.hipY + dims.span * 0.715 : headCenterY - headH * 1.62) - headCenterY;
  const yUnderBust = (dims ? dims.hipY + dims.span * 0.54 : headCenterY - headH * 2.02) - headCenterY;
  const yWaist = (dims ? dims.hipY + dims.span * 0.34 : headCenterY - headH * 2.45) - headCenterY;
  const yHip = (dims ? dims.hipY + dims.span * 0.04 : headCenterY - headH * 3.12) - headCenterY;

  const baseSkin = new THREE.Color(customSkinColor != null ? customSkinColor : (HUMAN_SKIN_PALETTE[category] || 0xdca98e));
  const skinLuma = 0.2126 * baseSkin.r + 0.7152 * baseSkin.g + 0.0722 * baseSkin.b;
  const deepSkinBlend = clamp((0.42 - skinLuma) / 0.34, 0, 1);

  const defaultHairHex = deepSkinBlend > 0.45 ? 0x1b120e : (HUMAN_HAIR_PALETTE[category] || 0x241913);
  const hairColor = customHairColor != null ? customHairColor : defaultHairHex;

  const scleraTint = new THREE.Color(0xf2ede6).lerp(new THREE.Color(0xe0d6cc), deepSkinBlend * 0.60);
  const eyeWhiteMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: scleraTint, shininess: 56, specular: 0x444444 })
    : new THREE.MeshStandardMaterial({ color: scleraTint, roughness: 0.20 });
  const baseIrisHex = category === "women" ? 0x785032 : (category === "girls" ? 0x82593a : (category === "boys" ? 0x66462d : 0x5c3f28));
  const irisColor = new THREE.Color(baseIrisHex).lerp(new THREE.Color(0x2d1c12), deepSkinBlend * 0.55);
  const irisMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: irisColor, shininess: 70, specular: 0x555555 })
    : new THREE.MeshStandardMaterial({ color: irisColor, roughness: 0.14 });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x08080a });
  const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  // Natural mucosal lip tone blended harmoniously with the active skin tone across Porcelain -> Ebony
  const lightLipHex = category === "women" ? 0xc65b61 : (category === "girls" ? 0xcc6b6f : (category === "boys" ? 0xb86d64 : 0xae655c));
  const deepLipHex = female ? 0x5c272d : 0x4f2526;
  const targetLipPigment = new THREE.Color(lightLipHex).lerp(new THREE.Color(deepLipHex), deepSkinBlend);
  const lipDepthMult = Number.isFinite(styleOptions?.lipDepthScale) ? clamp(styleOptions.lipDepthScale, 0.5, 1.5) : 1.0;
  const lipColor = baseSkin.clone().lerp(targetLipPigment, clamp((female ? 0.78 : 0.64) * lipDepthMult, 0, 0.92));
  const lipMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: lipColor, shininess: 32, specular: 0x332222, side: THREE.DoubleSide })
    : new THREE.MeshPhysicalMaterial({
      color: lipColor,
      roughness: 0.43,
      clearcoat: 0.14,
      clearcoatRoughness: 0.46,
      sheen: 0.0,
      side: THREE.DoubleSide,
    });

  const browMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: hairColor, shininess: 10 })
    : new THREE.MeshStandardMaterial({ color: hairColor, roughness: 0.78 });
  const lashMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: 0x16100d, shininess: 16 })
    : new THREE.MeshStandardMaterial({ color: 0x16100d, roughness: 0.58 });
  const lidColor = baseSkin.clone().multiplyScalar(0.86);
  const lidMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: lidColor, shininess: 18 })
    : new THREE.MeshStandardMaterial({ color: lidColor, roughness: 0.54 });

  const hairMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: hairColor, shininess: 22, specular: 0x2b1e16, side: THREE.DoubleSide })
    : new THREE.MeshPhysicalMaterial({
      color: hairColor,
      roughness: 0.66,
      metalness: 0.02,
      sheen: 0.28,
      sheenRoughness: 0.56,
      sheenColor: new THREE.Color(0x6b4b37),
      side: THREE.DoubleSide,
    });

  // Extract head triangles, cranial vertices, cylindrical torso-clearance bins (headwear),
  // and exact axis-separated back/front/shoulder surface heightfields (hair) from `bodyGeo`
  const frontHeadTris = [];
  const cranialTris = [];
  const headVertsLocal = [];
  const TORSO_Y_BINS = 36;
  const TORSO_PHI_BINS = 36;
  const torsoEnvTopY = headH * 0.10;
  const torsoEnvBotY = Math.min(yHip - headH * 0.45, -headH * 3.4);
  const torsoBins = new Float32Array(TORSO_Y_BINS * TORSO_PHI_BINS);
  const fullBins = new Float32Array(TORSO_Y_BINS * TORSO_PHI_BINS);
  const torsoFallback = new Float32Array(TORSO_Y_BINS * TORSO_PHI_BINS);
  const fullFallback = new Float32Array(TORSO_Y_BINS * TORSO_PHI_BINS);
  const defChestR = dims ? dims.chestR : headH * 0.72;
  const defWaistR = dims ? dims.waistR : headH * 0.56;
  const defHipR = dims ? dims.hipR : headH * 0.76;
  const defNeckR = dims ? dims.neckR : headH * 0.25;
  const defShoulderHalf = dims ? dims.shoulderHalf : headH * 0.94;
  const zScaleEst = female ? 0.72 : 0.78;

  function estimateTorsoRadiiAtY(yLocal) {
    if (yLocal >= yShoulder) {
      const trapBlend = smoothstep(yShoulder + headH * 0.34, yShoulder, yLocal);
      return [
        lerp(defNeckR * 1.15, defShoulderHalf * 0.96, trapBlend),
        lerp(defNeckR * 1.12, defChestR * 0.92, trapBlend),
      ];
    }
    if (yLocal >= yChest) {
      const ft = clamp((yShoulder - yLocal) / Math.max(0.02, yShoulder - yChest), 0, 1);
      return [
        lerp(defShoulderHalf * 0.94, defChestR * 1.08, ft),
        lerp(defChestR * 0.94, defChestR * (female ? 1.24 : 1.12), ft),
      ];
    }
    if (yLocal >= yWaist) {
      const ft = clamp((yChest - yLocal) / Math.max(0.02, yChest - yWaist), 0, 1);
      return [
        lerp(defChestR * 1.06, defWaistR * 1.04, ft),
        lerp(defChestR * (female ? 1.20 : 1.08), defWaistR * 1.02, ft),
      ];
    }
    const ft = clamp((yWaist - yLocal) / Math.max(0.02, yWaist - yHip), 0, 1);
    return [
      lerp(defWaistR * 1.04, defHipR * 1.06, ft),
      lerp(defWaistR * 1.02, defHipR * 1.10, ft),
    ];
  }

  function estimateHairTorsoRadiiAtY(yLocal) {
    if (yLocal >= yShoulder) {
      const trapBlend = smoothstep(yShoulder + headH * 0.28, yShoulder, yLocal);
      return [
        lerp(defNeckR * 1.04, defShoulderHalf * 0.94, trapBlend),
        lerp(defNeckR * 1.02, defChestR * zScaleEst * 0.92, trapBlend),
      ];
    }
    if (yLocal >= yChest) {
      const ft = clamp((yShoulder - yLocal) / Math.max(0.02, yShoulder - yChest), 0, 1);
      return [
        lerp(defShoulderHalf * 0.94, defChestR * 1.02, ft),
        lerp(defChestR * zScaleEst * 0.92, defChestR * zScaleEst * (female ? 1.12 : 1.04), ft),
      ];
    }
    if (yLocal >= yWaist) {
      const ft = clamp((yChest - yLocal) / Math.max(0.02, yChest - yWaist), 0, 1);
      return [
        lerp(defChestR * 1.02, defWaistR * 1.02, ft),
        lerp(defChestR * zScaleEst * (female ? 1.12 : 1.04), defWaistR * zScaleEst * 1.02, ft),
      ];
    }
    const ft = clamp((yWaist - yLocal) / Math.max(0.02, yWaist - yHip), 0, 1);
    return [
      lerp(defWaistR * 1.02, defHipR * 1.03, ft),
      lerp(defWaistR * zScaleEst * 1.02, defHipR * zScaleEst * 1.06, ft),
    ];
  }

  for (let iy = 0; iy < TORSO_Y_BINS; iy++) {
    const f = iy / (TORSO_Y_BINS - 1);
    const y = lerp(torsoEnvTopY, torsoEnvBotY, f);
    const [rxEst, rzEst] = estimateTorsoRadiiAtY(y);
    const shBand = smoothstep(yShoulder + headH * 0.18, yShoulder - headH * 0.04, y)
      * smoothstep(yShoulder - headH * 0.58, yShoulder - headH * 0.20, y);
    for (let ip = 0; ip < TORSO_PHI_BINS; ip++) {
      const phi = -Math.PI + (ip / TORSO_PHI_BINS) * 2 * Math.PI;
      const rEst = Math.hypot(Math.sin(phi) * rxEst, Math.cos(phi) * rzEst);
      const cell = iy * TORSO_PHI_BINS + ip;
      torsoFallback[cell] = rEst;
      fullFallback[cell] = shBand > 0
        ? Math.max(rEst, Math.abs(Math.sin(phi)) * defShoulderHalf * 1.10 * shBand)
        : rEst;
    }
  }

  const HAIR_Y_BINS = 48;
  const HAIR_X_BINS = 33;
  const hairEnvTopY = headH * 0.12;
  const hairEnvBotY = Math.min(yHip - headH * 0.45, -headH * 3.6);
  const hairEnvMaxX = Math.max(defShoulderHalf * 1.16, defHipR * 1.15);
  const backZGrid = new Float32Array(HAIR_Y_BINS * HAIR_X_BINS);
  const frontZGrid = new Float32Array(HAIR_Y_BINS * HAIR_X_BINS);
  const shoulderTopYGrid = new Float32Array(HAIR_X_BINS);
  backZGrid.fill(999);
  frontZGrid.fill(-999);
  shoulderTopYGrid.fill(yShoulder - headH * 0.35);

  if (bodyGeo && bodyGeo.attributes && bodyGeo.attributes.position && bodyGeo.index) {
    const posAttr = bodyGeo.attributes.position;
    const idxAttr = bodyGeo.index;
    const minHeadY = -headH * 0.50;
    const armExcludeY = yShoulder - headH * 0.34;
    const armExcludeX = Math.max(defChestR, defHipR) * 1.09;

    torsoBins.set(torsoFallback);
    fullBins.set(fullFallback);
    for (let v = 0; v < posAttr.count; v++) {
      const px = posAttr.getX(v);
      const yl = posAttr.getY(v) - headCenterY;
      const pz = posAttr.getZ(v);
      if (yl >= minHeadY) {
        headVertsLocal.push([px, yl, pz]);
      }
      if (yl <= torsoEnvTopY && yl >= torsoEnvBotY) {
        const yFrac = clamp((torsoEnvTopY - yl) / (torsoEnvTopY - torsoEnvBotY), 0, 1);
        const iy = clamp(Math.round(yFrac * (TORSO_Y_BINS - 1)), 0, TORSO_Y_BINS - 1);
        const phi = Math.atan2(px, pz);
        const ip = ((Math.round(((phi + Math.PI) / (2 * Math.PI)) * TORSO_PHI_BINS) % TORSO_PHI_BINS) + TORSO_PHI_BINS) % TORSO_PHI_BINS;
        const rad = Math.hypot(px, pz);
        const cell = iy * TORSO_PHI_BINS + ip;
        if (rad > fullBins[cell]) fullBins[cell] = rad;
        const isLowerArm = yl < armExcludeY && Math.abs(px) > armExcludeX;
        if (!isLowerArm && rad > torsoBins[cell]) torsoBins[cell] = rad;
      }
      if (yl <= hairEnvTopY && yl >= hairEnvBotY && Math.abs(px) <= hairEnvMaxX) {
        const iyH = clamp(Math.round(((hairEnvTopY - yl) / (hairEnvTopY - hairEnvBotY)) * (HAIR_Y_BINS - 1)), 0, HAIR_Y_BINS - 1);
        const ixH = clamp(Math.round(((px + hairEnvMaxX) / (2 * hairEnvMaxX)) * (HAIR_X_BINS - 1)), 0, HAIR_X_BINS - 1);
        const [rxEstY] = estimateHairTorsoRadiiAtY(yl);
        const torsoCoreLim = yl < yShoulder - headH * 0.25 ? Math.max(rxEstY * 1.06, defChestR * 1.02) : hairEnvMaxX;
        const hCell = iyH * HAIR_X_BINS + ixH;
        if (Math.abs(px) <= torsoCoreLim) {
          if (pz < backZGrid[hCell]) backZGrid[hCell] = pz;
          if (pz > frontZGrid[hCell]) frontZGrid[hCell] = pz;
        }
        if (yl <= -headH * 0.42 && yl >= yShoulder - headH * 0.45 && yl > shoulderTopYGrid[ixH]) {
          shoulderTopYGrid[ixH] = yl;
        }
      }
    }

    // Smooth angular headwear bins (preserving bust/drape clearance)
    for (let pass = 0; pass < 2; pass++) {
      for (let iy = 0; iy < TORSO_Y_BINS; iy++) {
        const base = iy * TORSO_PHI_BINS;
        for (let ip = 0; ip < TORSO_PHI_BINS; ip++) {
          const prevIp = (ip + TORSO_PHI_BINS - 1) % TORSO_PHI_BINS;
          const nextIp = (ip + 1) % TORSO_PHI_BINS;
          torsoBins[base + ip] = Math.max(torsoBins[base + ip], 0.94 * Math.max(torsoBins[base + prevIp], torsoBins[base + nextIp]));
          fullBins[base + ip] = Math.max(fullBins[base + ip], 0.94 * Math.max(fullBins[base + prevIp], fullBins[base + nextIp]));
        }
      }
    }

    // Vertically interpolate slice gaps on hair heightfield grids & fill edges analytically
    for (let ix = 0; ix < HAIR_X_BINS; ix++) {
      const xLoc = -hairEnvMaxX + (ix / (HAIR_X_BINS - 1)) * 2 * hairEnvMaxX;
      for (const [grid, isBack] of [[backZGrid, true], [frontZGrid, false]]) {
        const isMiss = (v) => (isBack ? v > 500 : v < -500);
        let prevValid = -1;
        for (let iy = 0; iy < HAIR_Y_BINS; iy++) {
          const v = grid[iy * HAIR_X_BINS + ix];
          if (!isMiss(v)) {
            if (prevValid >= 0 && iy - prevValid > 1 && iy - prevValid <= 5) {
              const v0 = grid[prevValid * HAIR_X_BINS + ix];
              for (let k = prevValid + 1; k < iy; k++) {
                const f = (k - prevValid) / (iy - prevValid);
                grid[k * HAIR_X_BINS + ix] = lerp(v0, v, f);
              }
            }
            prevValid = iy;
          }
        }
        for (let iy = 0; iy < HAIR_Y_BINS; iy++) {
          const idx = iy * HAIR_X_BINS + ix;
          if (isMiss(grid[idx])) {
            const yLoc = lerp(hairEnvTopY, hairEnvBotY, iy / (HAIR_Y_BINS - 1));
            const [rxEstY, rzEstY] = estimateHairTorsoRadiiAtY(yLoc);
            const uSq = clamp((xLoc * xLoc) / (rxEstY * rxEstY || 1e-4), 0, 1);
            const estZ = rzEstY * Math.sqrt(Math.max(0.02, 1 - uSq));
            grid[idx] = isBack ? -estZ : estZ;
          }
        }
      }
    }
    // Two light [0.25, 0.5, 0.25] spatial smoothing passes on hair grids for C1 drape
    for (let pass = 0; pass < 2; pass++) {
      const bTmp = backZGrid.slice();
      const fTmp = frontZGrid.slice();
      for (let iy = 1; iy < HAIR_Y_BINS - 1; iy++) {
        for (let ix = 1; ix < HAIR_X_BINS - 1; ix++) {
          const c = iy * HAIR_X_BINS + ix;
          backZGrid[c] = Math.min(bTmp[c], 0.25 * bTmp[c - HAIR_X_BINS] + 0.50 * bTmp[c] + 0.25 * bTmp[c + HAIR_X_BINS]);
          frontZGrid[c] = Math.max(fTmp[c], 0.25 * fTmp[c - HAIR_X_BINS] + 0.50 * fTmp[c] + 0.25 * fTmp[c + HAIR_X_BINS]);
        }
      }
      const sTmp = shoulderTopYGrid.slice();
      for (let ix = 1; ix < HAIR_X_BINS - 1; ix++) {
        shoulderTopYGrid[ix] = Math.max(sTmp[ix], 0.25 * sTmp[ix - 1] + 0.50 * sTmp[ix] + 0.25 * sTmp[ix + 1]);
      }
    }

    for (let t = 0; t < idxAttr.count; t += 3) {
      const a = idxAttr.getX(t), b = idxAttr.getX(t + 1), c = idxAttr.getX(t + 2);
      const ay = posAttr.getY(a) - headCenterY;
      const by = posAttr.getY(b) - headCenterY;
      const cy = posAttr.getY(c) - headCenterY;
      if (ay < minHeadY && by < minHeadY && cy < minHeadY) continue;
      const ax = posAttr.getX(a), bx = posAttr.getX(b), cx = posAttr.getX(c);
      const az = posAttr.getZ(a), bz = posAttr.getZ(b), cz = posAttr.getZ(c);
      const mx = (ax + bx + cx) / 3;
      const my = (ay + by + cy) / 3;
      const mz = (az + bz + cz) / 3;
      const mLen = Math.hypot(mx, my, mz) || 1;
      cranialTris.push([ax, ay, az, bx, by, bz, cx, cy, cz, mx / mLen, my / mLen, mz / mLen]);
      if (az > -headH * 0.05 || bz > -headH * 0.05 || cz > -headH * 0.05) {
        frontHeadTris.push([
          ax, ay, az,
          bx, by, bz,
          cx, cy, cz,
        ]);
      }
    }
  } else {
    torsoBins.set(torsoFallback);
    fullBins.set(fullFallback);
    for (let iy = 0; iy < HAIR_Y_BINS; iy++) {
      const yLoc = lerp(hairEnvTopY, hairEnvBotY, iy / (HAIR_Y_BINS - 1));
      const [rxEstY, rzEstY] = estimateHairTorsoRadiiAtY(yLoc);
      for (let ix = 0; ix < HAIR_X_BINS; ix++) {
        const xLoc = -hairEnvMaxX + (ix / (HAIR_X_BINS - 1)) * 2 * hairEnvMaxX;
        const uSq = clamp((xLoc * xLoc) / (rxEstY * rxEstY || 1e-4), 0, 1);
        const estZ = rzEstY * Math.sqrt(Math.max(0.02, 1 - uSq));
        backZGrid[iy * HAIR_X_BINS + ix] = -estZ;
        frontZGrid[iy * HAIR_X_BINS + ix] = estZ;
      }
    }
    for (let ix = 0; ix < HAIR_X_BINS; ix++) {
      const xLoc = Math.abs(-hairEnvMaxX + (ix / (HAIR_X_BINS - 1)) * 2 * hairEnvMaxX);
      const tLat = clamp((xLoc - defNeckR) / Math.max(0.02, defShoulderHalf - defNeckR), 0, 1);
      shoulderTopYGrid[ix] = lerp(-headH * 0.44, yShoulder, tLat);
    }
  }

  function sampleTorsoClearance(yLocal, phi, includeArms = false) {
    const tbl = includeArms ? fullBins : torsoBins;
    const yFrac = clamp((torsoEnvTopY - yLocal) / (torsoEnvTopY - torsoEnvBotY), 0, 1);
    const yPos = yFrac * (TORSO_Y_BINS - 1);
    const iy0 = Math.floor(yPos);
    const iy1 = Math.min(TORSO_Y_BINS - 1, iy0 + 1);
    const fy = yPos - iy0;

    let normPhi = (phi + Math.PI) % (2 * Math.PI);
    if (normPhi < 0) normPhi += 2 * Math.PI;
    const pPos = (normPhi / (2 * Math.PI)) * TORSO_PHI_BINS;
    const ip0 = Math.floor(pPos) % TORSO_PHI_BINS;
    const ip1 = (ip0 + 1) % TORSO_PHI_BINS;
    const fp = pPos - Math.floor(pPos);

    const r00 = tbl[iy0 * TORSO_PHI_BINS + ip0];
    const r01 = tbl[iy0 * TORSO_PHI_BINS + ip1];
    const r10 = tbl[iy1 * TORSO_PHI_BINS + ip0];
    const r11 = tbl[iy1 * TORSO_PHI_BINS + ip1];
    return lerp(lerp(r00, r01, fp), lerp(r10, r11, fp), fy);
  }

  function sampleHairGrid(grid, yLocal, xLocal) {
    const yPos = clamp((hairEnvTopY - yLocal) / (hairEnvTopY - hairEnvBotY), 0, 1) * (HAIR_Y_BINS - 1);
    const xPos = clamp((xLocal + hairEnvMaxX) / (2 * hairEnvMaxX), 0, 1) * (HAIR_X_BINS - 1);
    const iy0 = Math.floor(yPos);
    const iy1 = Math.min(HAIR_Y_BINS - 1, iy0 + 1);
    const ix0 = Math.floor(xPos);
    const ix1 = Math.min(HAIR_X_BINS - 1, ix0 + 1);
    const fy = yPos - iy0;
    const fx = xPos - ix0;
    const z00 = grid[iy0 * HAIR_X_BINS + ix0];
    const z01 = grid[iy0 * HAIR_X_BINS + ix1];
    const z10 = grid[iy1 * HAIR_X_BINS + ix0];
    const z11 = grid[iy1 * HAIR_X_BINS + ix1];
    return lerp(lerp(z00, z01, fx), lerp(z10, z11, fx), fy);
  }

  const sampleBodyBackZ = (yLocal, xLocal) => sampleHairGrid(backZGrid, yLocal, xLocal);
  const sampleBodyFrontZ = (yLocal, xLocal) => sampleHairGrid(frontZGrid, yLocal, xLocal);
  const sampleShoulderTopY = (xLocal) => {
    const xPos = clamp((xLocal + hairEnvMaxX) / (2 * hairEnvMaxX), 0, 1) * (HAIR_X_BINS - 1);
    const ix0 = Math.floor(xPos);
    const ix1 = Math.min(HAIR_X_BINS - 1, ix0 + 1);
    return lerp(shoulderTopYGrid[ix0], shoulderTopYGrid[ix1], xPos - ix0);
  };

  function analyticFrontZ(yLocal, phi) {
    const rf = yLocal < -headH * 0.24 ? 0.37 : 0.405;
    return headH * (0.015 + rf * Math.cos(phi) * headDepthScale);
  }

  function sampleHeadFrontZ(xLocal, yLocal) {
    let bestZ = -Infinity;
    for (let i = 0; i < frontHeadTris.length; i++) {
      const T = frontHeadTris[i];
      const x0 = T[0], y0 = T[1], z0 = T[2];
      const x1 = T[3], y1 = T[4], z1 = T[5];
      const x2 = T[6], y2 = T[7], z2 = T[8];
      const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(denom) < 1e-10) continue;
      const u = ((y1 - y2) * (xLocal - x2) + (x2 - x1) * (yLocal - y2)) / denom;
      if (u < -0.02 || u > 1.02) continue;
      const v = ((y2 - y0) * (xLocal - x2) + (x0 - x2) * (yLocal - y2)) / denom;
      if (v < -0.02 || v > 1.02) continue;
      const w = 1 - u - v;
      if (w < -0.02 || w > 1.02) continue;
      const z = u * z0 + v * z1 + w * z2;
      if (z > bestZ) bestZ = z;
    }
    if (bestZ > -Infinity) return bestZ;
    const phi = Math.atan2(xLocal, headH * 0.36);
    return analyticFrontZ(yLocal, phi);
  }

  function projectGeoOntoFace(geo, minClearance, domeScaleZ = 1.0, refZ = 0) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const zSkin = sampleHeadFrontZ(vx, vy);
      const relZ = Math.max(0, (vz - refZ) * domeScaleZ);
      pos.setZ(i, zSkin + minClearance + relZ);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }

  function createConformedRibbonGeo(curvePts, widthAtU, radialColorFn, uSegs = 20, vSegs = 4, minOffset = 0.0008, domeOffset = 0.0012) {
    const curve = new THREE.CatmullRomCurve3(curvePts.map((p) => new THREE.Vector3(p[0], p[1], p[2] || 0)));
    const rPos = [];
    const rCol = [];
    const rIdx = [];
    const stride = uSegs + 1;
    for (let iv = 0; iv <= vSegs; iv++) {
      const vFrac = iv / vSegs; // 0 = bottom edge, 1 = top edge
      const vSigned = vFrac * 2 - 1; // [-1 .. +1]
      for (let iu = 0; iu <= uSegs; iu++) {
        const uFrac = iu / uSegs;
        const pt = curve.getPoint(uFrac);
        const tangent = curve.getTangent(uFrac);
        // Upward screen-plane normal perpendicular to tangent
        let nx = -tangent.y, ny = tangent.x;
        const nl = Math.hypot(nx, ny) || 1;
        nx /= nl; ny /= nl;
        if (ny < 0) { nx = -nx; ny = -ny; }
        const halfW = widthAtU(uFrac);
        const vx = pt.x + nx * vSigned * halfW;
        const vy = pt.y + ny * vSigned * halfW;
        const edgeArch = Math.cos((vSigned * Math.PI) * 0.5);
        const endTaper = Math.sin(Math.PI * uFrac);
        const zSkin = sampleHeadFrontZ(vx, vy);
        const vz = zSkin + minOffset * (0.15 + 0.85 * edgeArch) + domeOffset * edgeArch * (0.35 + 0.65 * endTaper);
        rPos.push(vx, vy, vz);
        const [r, g, b] = radialColorFn(uFrac, vFrac, vSigned);
        rCol.push(r, g, b);
      }
    }
    for (let iv = 0; iv < vSegs; iv++) {
      for (let iu = 0; iu < uSegs; iu++) {
        const a0 = iv * stride + iu, a1 = a0 + 1;
        const b0 = (iv + 1) * stride + iu, b1 = b0 + 1;
        rIdx.push(a0, a1, b1, a0, b1, b0);
      }
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
    rGeo.setAttribute("color", new THREE.Float32BufferAttribute(rCol, 3));
    rGeo.setIndex(rIdx);
    rGeo.computeVertexNormals();
    return rGeo;
  }

  // Classical human mid-head eye placement (5-eye facial width proportion & lifelike relaxed gaze)
  const skipFacialFeatures = Boolean(styleOptions?.skipFacialFeatures);
  const ey = Number.isFinite(styleOptions?.eyeYOverride) ? styleOptions.eyeYOverride : headH * (kid ? 0.014 : 0.036);
  const eyeXMult = Number.isFinite(styleOptions?.eyeXScale) ? styleOptions.eyeXScale : 1.0;
  const eyeWMult = Number.isFinite(styleOptions?.eyeWidthScale) ? styleOptions.eyeWidthScale : 1.0;
  const eyeHMult = Number.isFinite(styleOptions?.eyeHeightScale) ? styleOptions.eyeHeightScale : 1.0;
  const browThickMult = Number.isFinite(styleOptions?.browThicknessScale) ? styleOptions.browThicknessScale : 1.0;
  const ex = headH * (kid ? 0.132 : 0.136) * eyeXMult * clamp(headWidthScale / (female ? 0.78 : 0.81), 0.90, 1.10);
  const eyeHalfW = headH * (kid ? 0.060 : 0.058) * eyeWMult * clamp(headWidthScale / (female ? 0.78 : 0.81), 0.92, 1.08);
  const eyeHalfH = headH * (kid ? 0.0282 : 0.0262) * eyeHMult * clamp(headWidthScale / (female ? 0.78 : 0.81), 0.94, 1.08);

  const scleraVertMat = lowPower
    ? new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 48, specular: 0x3a3a3a })
    : new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.12, clearcoatRoughness: 0.24 });
  const irisVertMat = lowPower
    ? new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 72, specular: 0x555555 })
    : new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, clearcoat: 0.65, clearcoatRoughness: 0.10 });
  const browRibbonMat = lowPower
    ? new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 10, side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide });
  const lashRibbonMat = lowPower
    ? new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 16, side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.56, side: THREE.DoubleSide });
  const lipRibbonMat = lowPower
    ? new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 16, specular: 0x221818, side: THREE.DoubleSide })
    : new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.48, clearcoat: 0.06, clearcoatRoughness: 0.52, sheen: 0.0, side: THREE.DoubleSide });

  const caruncleCol = baseSkin.clone().lerp(new THREE.Color(0xc96f6b), 0.52);
  const caruncleMat = lowPower
    ? new THREE.MeshPhongMaterial({ color: caruncleCol, shininess: 36 })
    : new THREE.MeshStandardMaterial({ color: caruncleCol, roughness: 0.32 });
  const hairBaseC = new THREE.Color(hairColor);
  const browBaseC = hairBaseC.clone().lerp(baseSkin, 0.14).multiplyScalar(0.90);

  if (!skipFacialFeatures) {
    [-1, 1].forEach((s) => {
    const eyeCenterX = s * ex;
    // 1. Lifelike warm-ivory sclera (crisp medial/lateral corners with only subtle upper-lid shadow, never muddy brown circles)
    const scleraGeo = new THREE.SphereGeometry(eyeHalfW, 24, 16);
    scleraGeo.scale(1.0, (eyeHalfH * 0.74) / eyeHalfW, 0.10);
    scleraGeo.translate(eyeCenterX, ey - eyeHalfH * 0.04, 0);
    projectGeoOntoFace(scleraGeo, headH * 0.0022, 0.14, -headH * 0.002);
    const sp = scleraGeo.attributes.position;
    const sCols = new Float32Array(sp.count * 3);
    for (let i = 0; i < sp.count; i++) {
      const dxN = clamp((sp.getX(i) - eyeCenterX) / eyeHalfW, -1, 1);
      const dyN = clamp((sp.getY(i) - ey) / eyeHalfH, -1, 1);
      const upperShadow = 1 - 0.10 * smoothstep(0.24, 0.96, dyN);
      const cornerShade = 1 - 0.18 * (dxN * dxN);
      const rimBlend = smoothstep(0.68, 1.0, Math.hypot(dxN, dyN));
      sCols[i * 3] = lerp(scleraTint.r * upperShadow * cornerShade, lidColor.r, rimBlend * 0.52);
      sCols[i * 3 + 1] = lerp(scleraTint.g * upperShadow * cornerShade * 0.99, lidColor.g, rimBlend * 0.52);
      sCols[i * 3 + 2] = lerp(scleraTint.b * upperShadow * cornerShade * 0.98, lidColor.b, rimBlend * 0.52);
    }
    scleraGeo.setAttribute("color", new THREE.Float32BufferAttribute(sCols, 3));
    const sclera = new THREE.Mesh(scleraGeo, scleraVertMat);
    sclera.name = `eyeSclera_${s > 0 ? "L" : "R"}`;
    sclera.castShadow = false;
    headBone.add(sclera);

    // Subtle pink medial tear-duct caruncle
    const cxCar = eyeCenterX - s * eyeHalfW * 0.86;
    const cyCar = ey - eyeHalfH * 0.08;
    const caruncle = new THREE.Mesh(new THREE.SphereGeometry(headH * 0.0046, 8, 8), caruncleMat);
    caruncle.scale.set(1.15, 0.82, 0.45);
    caruncle.position.set(cxCar, cyCar, sampleHeadFrontZ(cxCar, cyCar) + headH * 0.0024);
    headBone.add(caruncle);

    // 2. Lifelike radially shaded Iris tucked softly under upper lid (calm, warm gaze — zero wide-eyed stare!)
    const irisR = headH * (kid ? 0.0315 : 0.0300) * clamp((eyeWMult + eyeHMult) * 0.5, 0.96, 1.14);
    const irisCx = eyeCenterX;
    const irisCy = ey + headH * 0.0004;
    const irisGeo = new THREE.SphereGeometry(irisR, 24, 16);
    irisGeo.scale(0.98, 0.94, 0.14);
    irisGeo.translate(irisCx, irisCy, 0);
    projectGeoOntoFace(irisGeo, headH * 0.0034, 0.16, -headH * 0.002);
    const ip = irisGeo.attributes.position;
    const iCols = new Float32Array(ip.count * 3);
    for (let i = 0; i < ip.count; i++) {
      const dx = ip.getX(i) - irisCx;
      const dy = ip.getY(i) - irisCy;
      const rad = clamp(Math.hypot(dx, dy) / irisR, 0, 1);
      const ang = Math.atan2(dy, dx);
      if (rad < 0.30) {
        iCols[i * 3] = 0.028; iCols[i * 3 + 1] = 0.026; iCols[i * 3 + 2] = 0.032;
      } else if (rad > 0.76) {
        const fLimb = smoothstep(0.76, 1.0, rad);
        const m = 1 - 0.58 * fLimb;
        iCols[i * 3] = irisColor.r * m;
        iCols[i * 3 + 1] = irisColor.g * m;
        iCols[i * 3 + 2] = irisColor.b * m;
      } else {
        const radialStriation = 0.94 + 0.16 * Math.sin(ang * 14 + rad * 5);
        const warmInner = 1 + 0.34 * (1 - smoothstep(0.30, 0.62, rad));
        iCols[i * 3] = clamp(irisColor.r * radialStriation * warmInner, 0, 1);
        iCols[i * 3 + 1] = clamp(irisColor.g * radialStriation * warmInner, 0, 1);
        iCols[i * 3 + 2] = clamp(irisColor.b * radialStriation, 0, 1);
      }
    }
    irisGeo.setAttribute("color", new THREE.Float32BufferAttribute(iCols, 3));
    const iris = new THREE.Mesh(irisGeo, irisVertMat);
    iris.name = `eyeIris_${s > 0 ? "L" : "R"}`;
    iris.castShadow = false;
    headBone.add(iris);

    // Explicit calm pupil disc in front of iris center
    const pupilR = irisR * 0.33;
    const pupilGeo = new THREE.CircleGeometry(pupilR, 20);
    pupilGeo.translate(irisCx, irisCy, 0);
    projectGeoOntoFace(pupilGeo, headH * 0.0048, 0.0, 0);
    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.name = `eyePupil_${s > 0 ? "L" : "R"}`;
    pupil.castShadow = false;
    headBone.add(pupil);

    // 3. Crisp cornea catchlights flush with anterior eye dome
    const gx = irisCx + headH * 0.0038;
    const gy = irisCy + headH * 0.0038;
    const glint = new THREE.Mesh(new THREE.SphereGeometry(headH * 0.0017, 8, 8), glintMat);
    glint.position.set(gx, gy, sampleHeadFrontZ(gx, gy) + headH * 0.0062);
    headBone.add(glint);
    const gx2 = irisCx - headH * 0.0030;
    const gy2 = irisCy - headH * 0.0028;
    const glint2 = new THREE.Mesh(new THREE.SphereGeometry(headH * 0.0009, 6, 6), glintMat);
    glint2.position.set(gx2, gy2, sampleHeadFrontZ(gx2, gy2) + headH * 0.0060);
    headBone.add(glint2);

    // 4. Anatomical upper eyelid skin hood (masks upper iris for warm human expression), lash line, and smiling lower lid
    const lid0x = s * (ex - eyeHalfW * 1.02), lid0y = ey - eyeHalfH * 0.04;
    const lid1x = s * (ex + eyeHalfW * 0.02), lid1y = ey + eyeHalfH * 0.72;
    const lid2x = s * (ex + eyeHalfW * 1.05), lid2y = ey + (female ? eyeHalfH * 0.14 : eyeHalfH * 0.06);
    const upperLidHoodGeo = createConformedRibbonGeo(
      [[lid0x, lid0y + eyeHalfH * 0.18, 0], [lid1x, lid1y + eyeHalfH * 0.14, 0], [lid2x, lid2y + eyeHalfH * 0.14, 0]],
      (u) => headH * 0.0052 * (0.45 + 0.55 * Math.sin(Math.PI * u)),
      (_u, _v, vSigned) => {
        const lidShade = lerp(0.95, 0.85, smoothstep(-1.0, 0.8, -vSigned));
        return [lidColor.r * lidShade, lidColor.g * lidShade, lidColor.b * lidShade];
      },
      20,
      3,
      headH * 0.0054,
      headH * 0.0018
    );
    const upperLidHood = new THREE.Mesh(upperLidHoodGeo, lashRibbonMat);
    upperLidHood.castShadow = false;
    headBone.add(upperLidHood);

    const lashRibbonGeo = createConformedRibbonGeo(
      [[lid0x, lid0y, 0], [lid1x, lid1y, 0], [lid2x, lid2y, 0]],
      (u) => headH * (female ? 0.0042 : 0.0032) * Math.pow(Math.sin(Math.PI * u), 0.72),
      (_u, v) => {
        const edgeFade = 1 - 0.18 * v;
        return [0.09 * edgeFade, 0.06 * edgeFade, 0.05 * edgeFade];
      },
      20,
      3,
      headH * 0.0058,
      headH * 0.0016
    );
    const lash = new THREE.Mesh(lashRibbonGeo, lashRibbonMat);
    lash.castShadow = false;
    headBone.add(lash);

    const lowerLidGeo = createConformedRibbonGeo(
      [[lid0x, lid0y, 0], [s * ex, ey - eyeHalfH * 0.66, 0], [lid2x, lid2y + eyeHalfH * 0.04, 0]],
      (u) => headH * 0.0028 * Math.sin(Math.PI * u),
      () => [baseSkin.r * 0.94, baseSkin.g * 0.92, baseSkin.b * 0.91],
      16,
      2,
      headH * 0.0042,
      headH * 0.0014
    );
    const lowerLid = new THREE.Mesh(lowerLidGeo, lashRibbonMat);
    lowerLid.castShadow = false;
    headBone.add(lowerLid);

    const creaseRibbonGeo = createConformedRibbonGeo(
      [[lid0x * 0.99, lid0y + eyeHalfH * 0.36, 0], [lid1x, lid1y + eyeHalfH * 0.36, 0], [lid2x * 0.99, lid2y + eyeHalfH * 0.28, 0]],
      (u) => headH * 0.0018 * Math.sin(Math.PI * u),
      () => [lidColor.r * 0.93, lidColor.g * 0.91, lidColor.b * 0.90],
      16,
      2,
      headH * 0.0040,
      headH * 0.0012
    );
    const crease = new THREE.Mesh(creaseRibbonGeo, lashRibbonMat);
    crease.castShadow = false;
    headBone.add(crease);

    // 5. Friendly tapered eyebrow ribbon conformed softly to supraorbital ridge
    const browY = ey + headH * (category === "men" ? 0.042 : 0.047);
    const b0x = s * (ex - eyeHalfW * 0.96), b0y = browY;
    const b1x = s * (ex + eyeHalfW * 0.22), b1y = browY + headH * (female ? 0.014 : 0.008);
    const b2x = s * (ex + eyeHalfW * 1.16), b2y = browY - headH * 0.005;
    const browMaxHalfW = headH * (category === "men" ? 0.0130 : (kid ? 0.0092 : 0.0100)) * browThickMult;
    const browGeo = createConformedRibbonGeo(
      [[b0x, b0y, 0], [b1x, b1y, 0], [b2x, b2y, 0]],
      (u) => {
        const taperHead = 0.65 + 0.35 * smoothstep(0.0, 0.22, u);
        const taperTail = 1.0 - 0.82 * smoothstep(0.48, 1.0, u);
        return browMaxHalfW * taperHead * taperTail;
      },
      (u, _v, vSigned) => {
        const featherV = 1 - 0.35 * Math.pow(Math.abs(vSigned), 1.4);
        const strandNoise = 0.92 + 0.10 * Math.sin(u * 42);
        const blend = 0.80 * featherV * (1 - 0.32 * smoothstep(0.72, 1.0, u));
        const rC = lerp(baseSkin.r, browBaseC.r * strandNoise, blend);
        const gC = lerp(baseSkin.g, browBaseC.g * strandNoise, blend);
        const bC = lerp(baseSkin.b, browBaseC.b * strandNoise, blend);
        return [rC, gC, bC];
      },
      22,
      4,
      headH * 0.0048,
      headH * 0.0020
    );
    const brow = new THREE.Mesh(browGeo, browRibbonMat);
    brow.castShadow = false;
    headBone.add(brow);
  });

  // 6. Sculpted surface-conformed smiling Cupid's-bow lips + warm upturned corner accents
  const mouthY = Number.isFinite(styleOptions?.mouthYOverride) ? styleOptions.mouthYOverride : -headH * 0.238;
  const mouthHalfW = headH * (kid ? 0.122 : (category === "men" ? 0.130 : 0.128));
  const lipHalfH = headH * (female ? 0.0225 : 0.0195);
  const cornerLift = headH * (category === "men" ? 0.0165 : 0.0205);
  const perioralSkin = baseSkin.clone().lerp(lipColor, 0.25).multiplyScalar(0.95);
  const lipCenterPts = [
    [-mouthHalfW, mouthY + cornerLift, 0],
    [-mouthHalfW * 0.62, mouthY + cornerLift * 0.42, 0],
    [-mouthHalfW * 0.28, mouthY + cornerLift * 0.05, 0],
    [0, mouthY - headH * 0.0032, 0],
    [mouthHalfW * 0.28, mouthY + cornerLift * 0.05, 0],
    [mouthHalfW * 0.62, mouthY + cornerLift * 0.42, 0],
    [mouthHalfW, mouthY + cornerLift, 0],
  ];
  const lipGeo = createConformedRibbonGeo(
    lipCenterPts,
    (u) => {
      const xRel = u * 2 - 1;
      const bow = 1 + 0.20 * bumpWindow(Math.abs(xRel), 0.30, 0.26);
      const cornerFullness = 1 - 0.16 * smoothstep(0.72, 1.0, Math.abs(xRel));
      return lipHalfH * Math.pow(Math.max(0, 1 - xRel * xRel), 0.60) * bow * cornerFullness;
    },
    (u, _v, vSigned) => {
      const xRel = u * 2 - 1;
      const absX = Math.abs(xRel);
      const borderBlend = 1 - Math.pow(Math.abs(vSigned), 1.85);
      const cornerTint = 1 - 0.22 * Math.exp(-Math.pow((absX - 0.90) / 0.10, 2)) * Math.exp(-Math.pow(vSigned / 0.45, 2));
      const rimaDark = (1 - 0.56 * Math.exp(-Math.pow((vSigned - 0.04) / 0.17, 2)) * (1 - 0.18 * absX)) * cornerTint;
      const pillowHighlight = 1 + 0.07 * Math.exp(-Math.pow((vSigned + 0.36) / 0.26, 2)) * (1 - smoothstep(0.45, 0.85, Math.abs(vSigned)));
      const cR = lerp(perioralSkin.r, lipColor.r * pillowHighlight, borderBlend) * rimaDark;
      const cG = lerp(perioralSkin.g, lipColor.g * pillowHighlight, borderBlend) * rimaDark;
      const cB = lerp(perioralSkin.b, lipColor.b * pillowHighlight, borderBlend) * rimaDark;
      return [clamp(cR, 0, 1), clamp(cG, 0, 1), clamp(cB, 0, 1)];
    },
    32,
    6,
    headH * (styleOptions?.lipClearanceFrac ?? 0.0008),
    headH * (styleOptions?.lipDomeFrac ?? 0.0026)
  );
    const lipMesh = new THREE.Mesh(lipGeo, lipRibbonMat);
    lipMesh.name = "lipMesh";
    lipMesh.castShadow = false;
    headBone.add(lipMesh);
  }
  void browMat; void lidMat; void lashMat; void eyeWhiteMat; void irisMat; void lipMat;

  // =========================================================================
  // Smooth Parametric Couture Hair Shell (rounded oval temple hairline, matte-satin finish)
  // =========================================================================
  function skullRadiusAlongDir(ux, uy, uz) {
    let maxProj = headH * 0.34;
    for (let j = 0; j < headVertsLocal.length; j++) {
      const hv = headVertsLocal[j];
      const hr = Math.hypot(hv[0], hv[1], hv[2]) || 1;
      const dot = (hv[0] * ux + hv[1] * uy + hv[2] * uz) / hr;
      if (dot > 0.87 && hr > maxProj) maxProj = hr;
    }
    for (let i = 0; i < cranialTris.length; i++) {
      const tri = cranialTris[i];
      if (tri[9] * ux + tri[10] * uy + tri[11] * uz < 0.52) continue;
      const ax = tri[0], ay = tri[1], az = tri[2];
      const e1x = tri[3] - ax, e1y = tri[4] - ay, e1z = tri[5] - az;
      const e2x = tri[6] - ax, e2y = tri[7] - ay, e2z = tri[8] - az;
      const px = uy * e2z - uz * e2y;
      const py = uz * e2x - ux * e2z;
      const pz = ux * e2y - uy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-8) continue;
      const invDet = 1 / det;
      const u = (-ax * px - ay * py - az * pz) * invDet;
      if (u < -0.03 || u > 1.03) continue;
      const qx = -ay * e1z + az * e1y;
      const qy = -az * e1x + ax * e1z;
      const qz = -ax * e1y + ay * e1x;
      const v = (ux * qx + uy * qy + uz * qz) * invDet;
      if (v < -0.03 || u + v > 1.03) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
      if (t > maxProj) maxProj = t;
    }
    return maxProj;
  }

  const createHairTextures = () => {
    if (typeof document === "undefined") return { map: null, bumpMap: null, normalMap: null };
    const size = 512;
    const albedoCanvas = document.createElement("canvas");
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const aCtx = albedoCanvas.getContext("2d");

    const bumpCanvas = document.createElement("canvas");
    bumpCanvas.width = size;
    bumpCanvas.height = size;
    const bCtx = bumpCanvas.getContext("2d");

    if (!aCtx || !bCtx) return { map: null, bumpMap: null, normalMap: null };

    aCtx.fillStyle = "#c8c8c8";
    aCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = "#7d7d7d";
    bCtx.fillRect(0, 0, size, size);

    const curlShift = hairTypeSpec.curlAmp * 320;
    const waveCycles = 2 + (hairTypeSpec.curlFreq || 2) * 0.35;
    const fiberCount = 640;
    for (let i = 0; i < fiberCount; i++) {
      const xBase = (i / fiberCount) * size + ((i * 37) % 7) * 0.25;
      const aTone = 148 + ((i * 53) % 88);
      const bTone = (i % 2 === 0 ? 158 : 68) + ((i * 29) % 72);
      const lw = 0.55 + ((i * 19) % 4) * 0.36;

      aCtx.strokeStyle = `rgb(${aTone},${aTone},${aTone})`;
      aCtx.lineWidth = lw;
      bCtx.strokeStyle = `rgb(${bTone},${bTone},${bTone})`;
      bCtx.lineWidth = lw * 1.1;

      const drawStrandPath = (ctx, ampMult = 1.0) => {
        ctx.beginPath();
        for (let step = 0; step <= 24; step++) {
          const t = step / 24;
          const y = t * size;
          const wave = Math.sin(t * Math.PI * waveCycles + i * 0.87) * (1.1 + curlShift) * ampMult;
          const x = xBase + wave;
          if (step === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawStrandPath(aCtx, 1.0);
      drawStrandPath(bCtx, 1.0);
    }

    // Subtle root occlusion without artificial white specular stripes
    const sheenGrad = aCtx.createLinearGradient(0, 0, 0, size);
    sheenGrad.addColorStop(0.0, "rgba(0,0,0,0.22)");
    sheenGrad.addColorStop(0.18, "rgba(0,0,0,0.04)");
    sheenGrad.addColorStop(0.55, "rgba(255,255,255,0.05)");
    sheenGrad.addColorStop(1.0, "rgba(0,0,0,0.09)");
    aCtx.fillStyle = sheenGrad;
    aCtx.fillRect(0, 0, size, size);

    // Derive tangent-space Sobel normalMap from bump heightfield for realistic silk-matte hair strands
    const normCanvas = document.createElement("canvas");
    normCanvas.width = size;
    normCanvas.height = size;
    const nCtx = normCanvas.getContext("2d");
    const bImgData = bCtx.getImageData(0, 0, size, size).data;
    const nImg = nCtx.createImageData(size, size);
    const strength = 2.6;
    for (let y = 0; y < size; y++) {
      const ym = ((y - 1 + size) % size) * size;
      const yp = ((y + 1) % size) * size;
      const y0 = y * size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (bImgData[(y0 + xp) * 4] - bImgData[(y0 + xm) * 4]) / 255;
        const dy = (bImgData[(yp + x) * 4] - bImgData[(ym + x) * 4]) / 255;
        let nx = -dx * strength, ny = -dy * strength, nz = 1.0;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        const i4 = (y0 + x) * 4;
        nImg.data[i4] = Math.round((nx * 0.5 + 0.5) * 255);
        nImg.data[i4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        nImg.data[i4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        nImg.data[i4 + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);

    const map = new THREE.CanvasTexture(albedoCanvas);
    if (THREE.SRGBColorSpace) map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    const bumpMap = new THREE.CanvasTexture(bumpCanvas);
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.ClampToEdgeWrapping;
    const normalMap = new THREE.CanvasTexture(normCanvas);
    normalMap.wrapS = THREE.RepeatWrapping;
    normalMap.wrapT = THREE.ClampToEdgeWrapping;
    return { map, bumpMap, normalMap };
  };

  const hairBaseCol = new THREE.Color(hairColor);
  const hairLuma = 0.2126 * hairBaseCol.r + 0.7152 * hairBaseCol.g + 0.0722 * hairBaseCol.b;
  const effHairSheen = (hairTypeSpec.sheen ?? 0.40) * (0.35 + 0.65 * Math.min(1, hairLuma * 3.5));
  const whiteLift = hairLuma < 0.12 ? 0.10 : 0.20;
  const hairHighlightCol = highlightSpec.hex ? new THREE.Color(highlightSpec.hex) : null;
  const hairHighlightStrength = highlightSpec.strength || 0;
  const hairSheenCol = hairHighlightCol
    ? hairBaseCol.clone().lerp(hairHighlightCol, 0.55).lerp(new THREE.Color(0xffffff), whiteLift)
    : hairBaseCol.clone().lerp(new THREE.Color(0xffffff), whiteLift);
  const { map: hairStrandTex, bumpMap: hairBumpTex, normalMap: hairNormalTex } = createHairTextures();

  const hairVertMat = lowPower
    ? new THREE.MeshPhongMaterial({
      color: 0xffffff,
      map: hairStrandTex || null,
      vertexColors: true,
      shininess: Math.min(20, hairTypeSpec.shininess || 18),
      specular: 0x261c15,
      side: THREE.DoubleSide,
    })
    : new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: hairStrandTex || null,
      normalMap: hairNormalTex || null,
      normalScale: new THREE.Vector2(0.55, 0.55),
      bumpMap: hairBumpTex || hairStrandTex || null,
      bumpScale: hairBumpTex ? headH * 0.011 : (hairStrandTex ? headH * 0.008 : 0),
      vertexColors: true,
      roughness: Math.max(0.56, hairTypeSpec.roughness ?? 0.58),
      metalness: 0.01,
      sheen: effHairSheen,
      sheenRoughness: Math.max(0.46, hairTypeSpec.sheenRoughness ?? 0.48),
      sheenColor: hairSheenCol,
      clearcoat: 0.02,
      clearcoatRoughness: 0.65,
      envMapIntensity: 0.42,
      side: THREE.DoubleSide,
    });

  function computeHairVertexRGB(uNorm, tipFrac, lockWave = 0, partDarken = 0) {
    const shade = clamp(
      0.84
      + 0.20 * smoothstep(0.12, 0.68, tipFrac)
      + 0.13 * clamp(lockWave, -1.2, 1.2)
      - partDarken,
      0.54,
      1.26
    );
    let r = hairBaseCol.r;
    let g = hairBaseCol.g;
    let b = hairBaseCol.b;
    if (hairHighlightCol && hairHighlightStrength > 0) {
      const ribbon = 0.5 + 0.5 * Math.sin(uNorm * Math.PI * 14 + tipFrac * 1.8);
      const hlBlend = clamp(ribbon * smoothstep(0.08, 0.72, tipFrac) * hairHighlightStrength, 0, 0.85);
      r = lerp(r, hairHighlightCol.r, hlBlend);
      g = lerp(g, hairHighlightCol.g, hlBlend);
      b = lerp(b, hairHighlightCol.b, hlBlend);
    }
    return [clamp(r * shade, 0, 1), clamp(g * shade, 0, 1), clamp(b * shade, 0, 1)];
  }

  function buildParametricHairShell({
    frontYFrac = 0.255,
    templeSweep = 0.085,
    napeYFrac = -0.28,
    crownLiftFrac = 0.052,
    sideLoftFrac = 0.036,
    backLoftFrac = 0.056,
    partPhi = 0.0,
    partDepth = 0.006,
    strandFreq = 26,
    strandDepthFrac = 0.0065,
  }) {
    const U_SEGS = 84;
    const V_SEGS = 26;
    const positions = [];
    const hCols = [];
    const uvs = [];
    const indices = [];

    const effStrandFreq = strandFreq * hairTypeSpec.strandFreqMult;
    const effStrandDepth = strandDepthFrac * hairTypeSpec.strandDepthMult;
    const typeLoftMult = hairTypeSpec.loftMult;
    const hairlineOffset = Number.isFinite(styleOptions?.hairlineOffsetFrac) ? styleOptions.hairlineOffsetFrac : 0;
    const skullLoftBoost = Number.isFinite(styleOptions?.skullLoftBoost) ? styleOptions.skullLoftBoost : 0;

    for (let iv = 0; iv <= V_SEGS; iv++) {
      const v = iv / V_SEGS; // 0 = continuous hairline edge, 1 = crown apex
      for (let iu = 0; iu <= U_SEGS; iu++) {
        const uNorm = iu / U_SEGS;
        const phi = -Math.PI + uNorm * 2 * Math.PI;
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);

        // Smooth rounded oval hairline with soft baby-hair taper across temples & sideburns
        const faceW = smoothstep(-0.28, 0.36, cosP);
        const templeCurve = templeSweep * Math.pow(clamp(Math.abs(phi) / 1.32, 0, 1), 1.62);
        const partPeak = partDepth > 0 ? 0.015 * bumpWindow(phi, partPhi, 0.22) : 0;
        const babyFeather = 0.005 * Math.sin(phi * 26) * faceW;
        const sideburnDip = bumpWindow(phi, 1.35, 0.16) + bumpWindow(phi, -1.35, 0.16);
        const earArch = bumpWindow(phi, 1.66, 0.22) + bumpWindow(phi, -1.66, 0.22);
        const frontEdgeY = headH * (frontYFrac + hairlineOffset + partPeak + babyFeather - templeCurve - 0.035 * sideburnDip);
        const backEdgeY = headH * napeYFrac;
        const yEdge = backEdgeY * (1 - faceW) + frontEdgeY * faceW + earArch * headH * 0.115;

        const thetaEdge = Math.asin(clamp(yEdge / (headH * 0.50), -0.92, 0.92));
        const theta = thetaEdge * (1 - v) + (Math.PI * 0.5) * v;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const dx = cosT * sinP * headWidthScale;
        const dy = sinT;
        const dz = cosT * cosP * headDepthScale - 0.025 * (1 - v);
        const dLen = Math.hypot(dx, dy, dz) || 1;
        const ux = dx / dLen, uy = dy / dLen, uz = dz / dLen;

        const rAnalytic = headH * 0.416 * Math.hypot(cosT * sinP * headWidthScale, sinT * 1.18, cosT * cosP * headDepthScale);
        const rSampled = skullRadiusAlongDir(ux, uy, uz);
        const rSkull = Math.max(rSampled, rAnalytic) + headH * skullLoftBoost * (0.25 + 0.75 * smoothstep(0.05, 0.75, v));
        const edgeFeather = smoothstep(0.0, 0.20, v);
        const partGroove = partDepth > 0 ? partDepth * bumpWindow(phi, partPhi, 0.10) * smoothstep(0.08, 0.72, v) * Math.max(0, cosP + 0.18) : 0;

        // Multi-frequency longitudinal hair strand locks + hair-type curl / braid modulation
        const sweepShift = Math.sin(v * Math.PI) * 0.38 * Math.sign(phi - partPhi);
        const lockWave = 0.55 * Math.sin((phi - partPhi) * effStrandFreq + sweepShift)
          + 0.35 * Math.sin((phi - partPhi) * (effStrandFreq * 1.9) - v * 2.5)
          + 0.10 * Math.cos(phi * 11 + v * 4.2);
        const isCurlyCap = hairTypeSpec.id === "curly" || hairTypeSpec.id === "coily" || hairStyle === "long_layered_curls";
        const curlMultCap = isCurlyCap ? 1.45 : 1.0;
        const sideCapMult = isCurlyCap ? 1.18 : 1.0;
        const rawCurlAmp = hairTypeSpec.curlFreq > 0 ? hairTypeSpec.curlAmp : (isCurlyCap ? 0.020 : 0);
        const rawCurlFreq = hairTypeSpec.curlFreq > 0 ? hairTypeSpec.curlFreq : (isCurlyCap ? 10.5 : 0);
        const curlDisp = rawCurlFreq > 0
          ? Math.sin(phi * rawCurlFreq + v * rawCurlFreq * 0.7) * Math.cos(v * rawCurlFreq * 0.65) * rawCurlAmp * curlMultCap
          : 0;
        const braidDisp = hairTypeSpec.braidBands > 0
          ? 0.011 * Math.cos((phi - partPhi) * hairTypeSpec.braidBands + Math.sin(v * 8.0) * 0.35)
          : 0;
        const crownCalm = 1 - smoothstep(0.68, 0.96, v);
        const strandRelief = (effStrandDepth * lockWave + curlDisp + braidDisp) * smoothstep(0.04, 0.30, v) * crownCalm;

        const hatSquash = lerp(1.0, crownCompression, smoothstep(0.24, 0.72, v));
        const loft = headH * (
          0.0045
          + edgeFeather * hatSquash * (
            crownLiftFrac * typeLoftMult * Math.max(0, uy)
            + sideLoftFrac * sideCapMult * typeLoftMult * Math.abs(ux)
            + backLoftFrac * typeLoftMult * Math.max(0, -uz)
            - partGroove * crownCalm
            + strandRelief
          )
        );

        const rFinal = rSkull + Math.max(headH * 0.0038, loft);
        // Converge crown apex ring cleanly to a shared top point to eliminate starburst pole creases
        const isPole = iv === V_SEGS;
        positions.push(isPole ? 0 : ux * rFinal, uy * rFinal, isPole ? -0.012 * headH : uz * rFinal);
        uvs.push(uNorm * 2.5, 1 - v);

        const textureContrast = (lockWave + curlDisp * 22 + braidDisp * 30) * crownCalm;
        const partShadow = 0.24 * (partGroove / (partDepth || 1)) * crownCalm;
        const rgb = computeHairVertexRGB(uNorm, clamp((1 - v) * 0.34, 0, 0.38), textureContrast, partShadow);
        hCols.push(rgb[0], rgb[1], rgb[2]);
      }
    }

    const stride = U_SEGS + 1;
    for (let iv = 0; iv < V_SEGS; iv++) {
      for (let iu = 0; iu < U_SEGS; iu++) {
        const a0 = iv * stride + iu;
        const a1 = a0 + 1;
        const b0 = (iv + 1) * stride + iu;
        const b1 = b0 + 1;
        indices.push(a0, a1, b1, a0, b1, b0);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(hCols, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, hairVertMat);
    mesh.castShadow = true;
    return mesh;
  }

  function addUniformHairColors(geo, mult = 0.94, tipStartY = 0.25, tipEndY = -1.6) {
    const cnt = geo.attributes.position.count;
    const arr = new Float32Array(cnt * 3);
    const uvArr = geo.attributes.uv ? null : new Float32Array(cnt * 2);
    const pos = geo.attributes.position;
    const ySpan = Math.max(0.05, headH * (tipStartY - tipEndY));
    for (let i = 0; i < cnt; i++) {
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const tipFrac = clamp((headH * tipStartY - py) / ySpan, 0, 1);
      const uNorm = ((Math.atan2(px, pz) + Math.PI) / (2 * Math.PI)) % 1;
      const wave = 0.45 * Math.sin(px * 125 + py * 95 + pz * 60);
      const rgb = computeHairVertexRGB(uNorm, tipFrac, wave, (1 - mult) * 0.4);
      arr[i * 3] = rgb[0];
      arr[i * 3 + 1] = rgb[1];
      arr[i * 3 + 2] = rgb[2];
      if (uvArr) {
        uvArr[i * 2] = uNorm * 2.0;
        uvArr[i * 2 + 1] = tipFrac;
      }
    }
    geo.setAttribute("color", new THREE.Float32BufferAttribute(arr, 3));
    if (uvArr) geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvArr, 2));
  }

  const activeHairStyle = hairStyle || (
    category === "women" ? "chignon" : (category === "men" ? "classic_men" : (category === "girls" ? "ponytails" : "boys_crop"))
  );

  const hairGroup = new THREE.Group();
  hairGroup.name = "hairGroup";
  headBone.add(hairGroup);

  const addHairMesh = (mesh) => {
    mesh.userData.part = "hair";
    mesh.castShadow = true;
    hairGroup.add(mesh);
    return mesh;
  };

  const addSculptedBun = (radius, scaleVec, posVec, freq = 7) => {
    if (hidesHairUnderHeadwear || crownCompression < 0.5) return null;
    const bunGeo = new THREE.SphereGeometry(headH * radius, 26, 18);
    const bp = bunGeo.attributes.position;
    const waveMult = hairTypeSpec.curlAmp > 0 ? 1.5 : 1.0;
    const effFreq = Math.round(freq * (hairTypeSpec.id === "braided" ? 1.4 : 1.0));
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i), y = bp.getY(i), z = bp.getZ(i);
      const ang = Math.atan2(y, x);
      const twist = 1 + 0.085 * waveMult * Math.sin(ang * effFreq + z * 75);
      bp.setXYZ(i, x * twist, y * twist, z);
    }
    bunGeo.computeVertexNormals();
    addUniformHairColors(bunGeo, 0.96, 0.45, -0.35);
    const mesh = new THREE.Mesh(bunGeo, hairVertMat);
    mesh.scale.set(scaleVec[0], scaleVec[1], scaleVec[2]);
    mesh.position.set(headH * posVec[0], headH * posVec[1], headH * posVec[2]);
    return addHairMesh(mesh);
  };

  const hashHair = (n) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  };

  const skullLoftBoost = Number.isFinite(styleOptions?.skullLoftBoost) ? styleOptions.skullLoftBoost : 0;
  const sampleSkullPoint = (phi, theta, loftFrac = 0.025) => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const dx = cosT * sinP * headWidthScale;
    const dy = sinT;
    const dz = cosT * cosP * headDepthScale - 0.020;
    const dLen = Math.hypot(dx, dy, dz) || 1;
    const ux = dx / dLen, uy = dy / dLen, uz = dz / dLen;
    const rAnalytic = headH * 0.416 * Math.hypot(cosT * sinP * headWidthScale, sinT * 1.18, cosT * cosP * headDepthScale);
    const rSkull = Math.max(skullRadiusAlongDir(ux, uy, uz), rAnalytic) + headH * (loftFrac + skullLoftBoost * Math.max(0, uy));
    return [ux * rSkull, uy * rSkull, uz * rSkull];
  };

  const projectHairPoint = (x, y, z, opts = {}) => {
    const side = opts.side || (z >= 0 ? "front" : "back");
    const clearFrac = opts.clearFrac ?? 0.105;
    const clearance = headH * clearFrac;
    const skullClear = headH * (opts.skullClearFrac ?? 0.016);
    const neckClear = headH * (opts.neckClearFrac ?? 0.075);
    const shClear = headH * (opts.shoulderClearFrac ?? 0.090);

    // 1. Cranial & facial cheekbone envelope (never bloated by torso/shoulder widths above jaw)
    if (y >= -headH * 0.34) {
      const r = Math.hypot(x, y, z) || 1e-4;
      const ux = x / r, uy = y / r, uz = z / r;
      const minR = skullRadiusAlongDir(ux, uy, uz) + skullClear;
      if (r < minR) {
        const s = minR / r;
        x *= s;
        y *= s;
        z *= s;
      }
    }

    // 2. Neck clearance zone bridging skull to shoulders smoothly
    if (y < -headH * 0.22 && y >= yShoulder - headH * 0.16) {
      const neckWeight = smoothstep(-headH * 0.20, -headH * 0.38, y) * smoothstep(yShoulder - headH * 0.16, yShoulder + headH * 0.14, y);
      if (neckWeight > 0.01) {
        const rXZ = Math.hypot(x, z) || 1e-4;
        const minNeckR = defNeckR + neckClear;
        if (rXZ < minNeckR) {
          const s = lerp(rXZ, minNeckR, neckWeight) / rXZ;
          x *= s;
          z *= s;
        }
      }
    }

    // 3. Torso back / front / trapezius heightfield projection below cranial base
    if (y < -headH * 0.40) {
      const overShoulderBand = smoothstep(defNeckR * 0.85, defNeckR * 1.50, Math.abs(x));
      if (overShoulderBand > 0.01 && y > yShoulder - headH * 0.28) {
        const shTopY = sampleShoulderTopY(x);
        const bZ = sampleBodyBackZ(y, x);
        const fZ = sampleBodyFrontZ(y, x);
        if (y < shTopY + shClear && z > bZ - clearance && z < fZ + clearance) {
          const liftY = shTopY + shClear;
          if (liftY - y < shClear * 1.45) {
            y = lerp(y, liftY, overShoulderBand * 0.78);
          } else if (side === "front") {
            z = fZ + clearance;
          } else {
            z = bZ - clearance;
          }
        }
      }

      if (y < yShoulder + headH * 0.14) {
        const torsoBlend = smoothstep(yShoulder + headH * 0.14, yShoulder - headH * 0.10, y);
        if (side === "back") {
          const rawBackZ = sampleBodyBackZ(y, x) - clearance;
          const targetZ = opts.gravityBackZ != null ? Math.min(rawBackZ, opts.gravityBackZ) : rawBackZ;
          z = lerp(z, Math.min(z, targetZ), torsoBlend);
        } else {
          const rawFrontZ = sampleBodyFrontZ(y, x) + clearance;
          z = lerp(z, Math.max(z, rawFrontZ), torsoBlend);
        }
      }
    }

    return [x, y, z];
  };

  const resolveHairDropFrac = (baseDropFrac) => {
    const minFloor = Math.min(yHip / headH - 0.14, -3.28);
    return clamp(baseDropFrac * lengthSpec.dropMult, minFloor, -0.45);
  };

  const createRibbonBatch = () => ({ pos: [], col: [], uvs: [], idx: [] });

  const finalizeRibbonBatch = (batch, name = "hairRibbons") => {
    if (!batch || batch.pos.length === 0 || batch.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(batch.pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(batch.uvs, 2));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(batch.col, 3));
    geo.setIndex(batch.idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, hairVertMat);
    mesh.name = name;
    return addHairMesh(mesh);
  };

  // Generates a volumetrically arched 3D crescent ribbon with longitudinal micro-strand flutes
  const appendSculptedRibbon = (batch, spinePts, opts = {}) => {
    const N = spinePts.length;
    if (N < 2) return;
    const W_SEGS = opts.widthSegs ?? 6;
    const stride = W_SEGS + 1;
    const baseVert = batch.pos.length / 3;
    const baseHalfW = headH * (opts.widthFrac ?? 0.045) * 0.5;
    const archDepth = headH * (opts.thicknessFrac ?? (opts.widthFrac ?? 0.045) * 0.34);
    const grooveCount = opts.grooves ?? 3;
    const grooveDepth = archDepth * (opts.grooveFrac ?? 0.24);
    const uvScaleU = opts.uvScaleU ?? 1.25;
    const uvScaleV = opts.uvScaleV ?? 2.2;
    const seed = opts.ribbonSeed ?? 0.35;
    const isBraid = Boolean(opts.isBraid);
    const braidFreq = opts.braidFreq ?? 30;
    const tipFeather = opts.tipFeather ?? 0.88;
    const normalsArr = opts.normals || null;

    const vT = new THREE.Vector3();
    const vN = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const prevN = new THREE.Vector3();
    let hasPrevN = false;

    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const pCur = spinePts[i];
      const pPrev = spinePts[Math.max(0, i - 1)];
      const pNext = spinePts[Math.min(N - 1, i + 1)];
      vT.subVectors(pNext, pPrev);
      if (vT.lengthSq() < 1e-10) vT.set(0, -1, 0);
      vT.normalize();

      if (normalsArr && normalsArr[i]) {
        vN.copy(normalsArr[i]);
      } else {
        vN.set(pCur.x, headH * 0.14 * (1 - t), pCur.z);
        if (vN.lengthSq() < 1e-6) vN.set(0, 0, -1);
      }
      vN.normalize();
      vN.addScaledVector(vT, -vN.dot(vT));
      if (vN.lengthSq() < 1e-5 && hasPrevN) {
        vN.copy(prevN).addScaledVector(vT, -prevN.dot(vT));
      }
      if (vN.lengthSq() < 1e-6) {
        vN.set(0, 0, -1).cross(vT);
        if (vN.lengthSq() < 1e-6) vN.set(1, 0, 0);
      }
      vN.normalize();
      if (hasPrevN && !normalsArr && vN.dot(prevN) < -0.2) vN.negate();
      prevN.copy(vN);
      hasPrevN = true;

      vB.crossVectors(vT, vN);
      if (vB.lengthSq() < 1e-6) vB.set(1, 0, 0);
      vB.normalize();

      const rootTaper = 0.42 + 0.58 * smoothstep(0.0, 0.08, t);
      const tipPow = Math.pow(smoothstep(0.64, 1.0, t), 1.25);
      const tipTaper = 1.0 - tipFeather * tipPow;
      const braidTaper = isBraid && t > 0.84 ? 0.36 + 0.20 * Math.sin(((t - 0.84) / 0.16) * Math.PI) : 1.0;
      const halfW = baseHalfW * rootTaper * (isBraid ? braidTaper : tipTaper);
      const depthScale = rootTaper * (isBraid ? braidTaper * 1.45 : (0.55 + 0.45 * tipTaper));

      for (let iu = 0; iu <= W_SEGS; iu++) {
        const uNorm = iu / W_SEGS;
        const u = -1 + 2 * uNorm;
        const crescent = Math.sqrt(Math.max(0, 1 - u * u)) - 0.18;
        const groove = Math.cos(u * Math.PI * grooveCount);
        const plaitRelief = isBraid && t < 0.85
          ? 0.34 * Math.sin(t * Math.PI * braidFreq + (u >= 0 ? 1.15 : -1.15))
          : 0;
        const offB = u * halfW * (1 + plaitRelief * 0.42);
        const offN = (archDepth * crescent * (1 + plaitRelief) + grooveDepth * groove) * depthScale;

        batch.pos.push(
          pCur.x + vB.x * offB + vN.x * offN,
          pCur.y + vB.y * offB + vN.y * offN,
          pCur.z + vB.z * offB + vN.z * offN
        );
        batch.uvs.push(uNorm * uvScaleU + seed * 0.37, t * uvScaleV);

        const edgeShade = 0.09 * Math.abs(u) + 0.05 * (1 - groove);
        const rootDarken = 0.15 * (1 - smoothstep(0.0, 0.18, t));
        const rgb = computeHairVertexRGB(
          fractMix(uNorm * 0.3 + seed),
          t,
          groove * 0.65 + plaitRelief * 0.9,
          edgeShade + rootDarken
        );
        batch.col.push(rgb[0], rgb[1], rgb[2]);
      }
    }

    for (let i = 0; i < N - 1; i++) {
      for (let iu = 0; iu < W_SEGS; iu++) {
        const a = baseVert + i * stride + iu;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        batch.idx.push(a, b, d, a, d, c);
      }
    }
  };

  function fractMix(v) {
    return v - Math.floor(v);
  }

  // Continuous crown/occiput-to-hem inner under-mass preventing bald gaps behind neck or torso
  const addScalpToTipUnderMass = ({
    dropYFrac = -1.78,
    widthScale = 1.0,
    waveBoost = 0,
    sideBias = 0,
    sCurveAmp = 0,
    hemPoint = 0.10,
    curlySpread = false,
    coilySpread = false,
  } = {}) => {
    const effDropFrac = resolveHairDropFrac(dropYFrac);
    const U = 44;
    const V = 28;
    const pos = [], col = [], uvs = [], idx = [];
    const volumeMult = coilySpread ? 1.24 : (curlySpread ? 1.15 : 1.0);
    const waveAmp = (curlySpread ? 0.024 : (hairTypeSpec.curlAmp > 0 ? hairTypeSpec.curlAmp * 0.90 : 0.005)) + waveBoost;
    const waveFreq = curlySpread ? (coilySpread ? 12.5 : 8.5) : (hairTypeSpec.curlFreq > 0 ? hairTypeSpec.curlFreq * 0.85 : 5.2);
    const baseBackClear = (curlySpread ? 0.148 : 0.138) * (coilySpread ? 1.10 : 1.0);

    // Track per-column monotonic gravity drape Z behind upper back
    const colRunBackZ = new Float32Array(U + 1);
    colRunBackZ.fill(999);

    for (let iv = 0; iv <= V; iv++) {
      const t = iv / V;
      const shoulderMask = smoothstep(0.18, 0.45, t);
      const flareOut = Math.sin(Math.min(1, shoulderMask * 1.15) * Math.PI * 0.65);
      const arcSpan = lerp(1.16, 0.94 * widthScale * (curlySpread ? 1.08 : 1.0), shoulderMask);
      const maxTorsoSpread = curlySpread
        ? Math.max(defShoulderHalf * 0.92, defChestR * 1.18, defHipR * 1.02) * widthScale * volumeMult
        : Math.max(defChestR, defHipR * 0.94) * 0.92 * widthScale;

      for (let iu = 0; iu <= U; iu++) {
        const uNorm = iu / U;
        const arcCoord = -arcSpan + uNorm * (2 * arcSpan);
        const aBack = Math.PI + arcCoord + sideBias * smoothstep(0.20, 0.92, t);
        const edgeFade = Math.cos((uNorm - 0.5) * Math.PI);
        const hemVDrop = -headH * hemPoint * Math.pow(Math.max(0, edgeFade), 1.4) * smoothstep(0.55, 1.0, t);

        let x, y, z;
        // t <= 0.24 traces smoothly from upper occiput/parietal scalp down past the nape inside the cranial shell
        const thetaCrown = lerp(0.58 - 0.24 * Math.abs(uNorm - 0.5), -0.34, clamp(t / 0.24, 0, 1));
        const [sx, sy, sz] = sampleSkullPoint(aBack, thetaCrown, 0.022 + 0.032 * (curlySpread ? 1.5 : 1.0) * (1 - 0.4 * Math.abs(uNorm - 0.5)));

        const drapeT = clamp((t - 0.16) / 0.84, 0, 1);
        const targetDropY = effDropFrac * headH + hemVDrop;
        const yDrape = lerp(sy, targetDropY, Math.pow(drapeT, 0.94));

        const radXDrape = Math.min(headH * (0.40 + (curlySpread ? 0.28 : 0.16) * flareOut) * widthScale * volumeMult, maxTorsoSpread + headH * 0.06 * flareOut);
        const lock = Math.sin(arcCoord * 16 * hairTypeSpec.strandFreqMult + t * waveFreq);
        const ripple = waveAmp * headH * Math.sin(t * waveFreq * 1.4 + arcCoord * 6) * smoothstep(0.18, 0.45, t);
        const glamS = sCurveAmp * headH * Math.sin(t * Math.PI * 3.0 + arcCoord * 1.5) * smoothstep(0.18, 0.9, t);
        const hemTaper = 1 - (curlySpread ? 0.05 : 0.16) * Math.pow(drapeT, 1.9) * (1 - Math.abs(uNorm - 0.5) * 1.2);

        const xDrape = (Math.sin(aBack) * radXDrape + ripple * 0.45 + glamS * 0.65) * hemTaper;
        const backCurveZ = sampleBodyBackZ(yDrape, xDrape) - headH * baseBackClear;
        const napeHangZ = Math.min(sz, -defNeckR * 0.96 - headH * 0.08 * (1 + 0.18 * (curlySpread ? 1 : 0)));
        const torsoEnvZ = yDrape >= yShoulder - headH * 0.04
          ? lerp(napeHangZ, backCurveZ, smoothstep(-headH * 0.18, yShoulder + headH * 0.08, yDrape))
          : backCurveZ;
        const zDrape = torsoEnvZ - Math.abs(lock) * headH * 0.008 - Math.abs(ripple) * 0.45 - Math.abs(glamS) * 0.35;

        const blendOffSkull = smoothstep(0.12, 0.30, t);
        x = lerp(sx, xDrape, blendOffSkull);
        y = yDrape;
        z = lerp(sz, zDrape, blendOffSkull);

        if (iv > 0 && y < yShoulder + headH * 0.12) {
          const prevBackZ = sampleBodyBackZ(y, x) - headH * baseBackClear;
          const prevRun = colRunBackZ[iu] > 500 ? prevBackZ : colRunBackZ[iu];
          const gravZ = Math.min(prevBackZ, prevRun + headH * 0.018);
          colRunBackZ[iu] = gravZ;
          [x, y, z] = projectHairPoint(x, y, z, { side: "back", clearFrac: baseBackClear, gravityBackZ: gravZ });
        } else {
          [x, y, z] = projectHairPoint(x, y, z, { side: "back", clearFrac: baseBackClear });
          if (y < yShoulder + headH * 0.14) colRunBackZ[iu] = Math.min(colRunBackZ[iu], z);
        }

        pos.push(x, y, z);
        uvs.push(uNorm * 2.8, t * 2.2);
        const rootShad = 0.16 * (1 - smoothstep(0.0, 0.16, t));
        const rgb = computeHairVertexRGB(uNorm, t, lock * 0.55, rootShad);
        col.push(rgb[0], rgb[1], rgb[2]);
      }
    }

    const stride = U + 1;
    for (let iv = 0; iv < V; iv++) {
      for (let iu = 0; iu < U; iu++) {
        const a = iv * stride + iu, b = a + 1, c = (iv + 1) * stride + iu, d = c + 1;
        idx.push(a, c, d, a, d, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, hairVertMat);
    mesh.name = "hairUnderMass";
    addHairMesh(mesh);
  };

  // Generates continuous scalp-to-tip ribbon splines for back/side straight, wavy, curly, coily & braided locks
  const buildBackRibbonSpine = ({
    phiCrown,
    thetaCrown,
    targetPhiBack,
    dropYFrac,
    widthScale = 1.0,
    clearFrac = 0.115,
    waveAmp = 0.012,
    waveCycles = 2.6,
    phase = 0,
    sideBias = 0,
    curlyHelixR = 0,
    helixTurns = 0,
    helixDir = 1,
    steps = 30,
  }) => {
    const effDropFrac = resolveHairDropFrac(dropYFrac);
    const pts = [];
    const normals = [];
    const spineClear = curlyHelixR > 0 ? clearFrac + curlyHelixR * 0.72 : clearFrac;
    const minLoopClear = clearFrac * 0.80;
    const maxTorsoX = curlyHelixR > 0
      ? Math.max(defShoulderHalf * 0.96, defChestR * 1.24, defHipR * 1.04) * widthScale
      : Math.max(defChestR, defHipR * 0.94) * 0.94 * widthScale;
    let gravBackZ = 999;

    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const skullMix = 1 - smoothstep(0.10, 0.30, t);
      const phiPath = lerp(phiCrown, targetPhiBack + sideBias * smoothstep(0.22, 0.92, t), smoothstep(0.0, 0.34, t));
      const thetaSkull = lerp(thetaCrown, -0.34, clamp(t / 0.25, 0, 1));
      const [sx, sy, sz] = sampleSkullPoint(phiPath, thetaSkull, 0.028 + (curlyHelixR > 0 ? 0.018 : 0));

      const drapeT = clamp((t - 0.14) / 0.86, 0, 1);
      const shoulderSpread = Math.sin(Math.min(1, smoothstep(0.18, 0.48, t) * 1.12) * Math.PI * 0.62);
      const xBaseFrac = curlyHelixR > 0 ? (0.46 + 0.26 * shoulderSpread) : (0.39 + 0.17 * shoulderSpread);
      const xAmp = Math.min(headH * xBaseFrac * widthScale, maxTorsoX + headH * 0.06 * shoulderSpread);
      const targetAngle = Math.PI + (targetPhiBack - Math.PI) * 0.88 + sideBias * smoothstep(0.22, 0.94, t);
      const taperX = 1 - (curlyHelixR > 0 ? 0.04 : 0.14) * Math.pow(drapeT, 1.8);
      const swayWave = waveAmp * headH * Math.sin(drapeT * Math.PI * waveCycles + phase) * smoothstep(0.16, 0.42, t);
      const depthWave = waveAmp * headH * 0.55 * Math.cos(drapeT * Math.PI * waveCycles + phase) * smoothstep(0.18, 0.45, t);

      let cx = lerp(sx, (Math.sin(targetAngle) * xAmp + swayWave) * taperX, 1 - skullMix);
      let cy = lerp(sy, effDropFrac * headH, Math.pow(drapeT, 0.95));
      const backCurveZ = sampleBodyBackZ(cy, cx) - headH * spineClear;
      const napeHangZ = Math.min(sz, -defNeckR * 0.98 - headH * 0.09);
      const targetZ = cy >= yShoulder - headH * 0.04
        ? lerp(napeHangZ, backCurveZ, smoothstep(-headH * 0.18, yShoulder + headH * 0.08, cy))
        : backCurveZ;
      let cz = lerp(sz, targetZ - Math.abs(depthWave), 1 - skullMix);

      if (cy < yShoulder + headH * 0.12) {
        const rawBZ = sampleBodyBackZ(cy, cx) - headH * spineClear;
        gravBackZ = Math.min(rawBZ, gravBackZ > 500 ? rawBZ : gravBackZ + headH * 0.015);
        [cx, cy, cz] = projectHairPoint(cx, cy, cz, { side: "back", clearFrac: spineClear, gravityBackZ: gravBackZ });
      } else {
        [cx, cy, cz] = projectHairPoint(cx, cy, cz, { side: "back", clearFrac: spineClear * 0.85, skullClearFrac: 0.014 });
      }

      if (curlyHelixR > 0) {
        const helixEnv = smoothstep(0.08, 0.25, t) * (1 - 0.36 * smoothstep(0.84, 1.0, t));
        const rH = headH * curlyHelixR * helixEnv;
        const ang = helixDir * (t * Math.PI * 2 * helixTurns + phase);
        let hx = cx + Math.cos(ang) * rH;
        let hz = cz + Math.sin(ang) * rH * 0.92 - rH * 0.18 * helixEnv;
        let hy = cy;
        [hx, hy, hz] = projectHairPoint(hx, hy, hz, {
          side: "back",
          clearFrac: minLoopClear,
          skullClearFrac: 0.018,
        });
        pts.push(new THREE.Vector3(hx, hy, hz));
        normals.push(new THREE.Vector3(
          Math.cos(ang) * 0.82 * helixEnv + Math.sin(phiPath) * 0.35 * (1 - 0.5 * helixEnv),
          0.14 * (1 - t),
          Math.sin(ang) * 0.82 * helixEnv - 0.65 * (1 - 0.4 * helixEnv)
        ).normalize());
      } else {
        pts.push(new THREE.Vector3(cx, cy, cz));
        normals.push(new THREE.Vector3(Math.sin(targetAngle) * 0.45, 0.12 * (1 - t), -0.88).normalize());
      }
    }
    return { pts, normals };
  };

  // Generates rooted temple/parting-to-collarbone front & face-framing ribbons
  const buildFrontShoulderRibbon = ({
    side = 1,
    partPhi = 0,
    strandIdx = 0,
    dropYFrac = -1.16,
    clearFrac = 0.112,
    waveAmp = 0.015,
    waveCycles = 2.2,
    curlyHelixR = 0,
    helixTurns = 0,
    steps = 28,
  }) => {
    const effDropFrac = resolveHairDropFrac(dropYFrac);
    const pts = [];
    const normals = [];
    const rootSpread = 0.48 + strandIdx * 0.28;
    const phiRoot = partPhi + side * rootSpread;
    const thetaRoot = 0.56 - strandIdx * 0.08;
    const chestCollarX = side * Math.min(defShoulderHalf * 0.66, defChestR * 0.92) * (0.96 - strandIdx * 0.12);
    const minLoopClear = clearFrac * 0.78;
    const helixDir = strandIdx % 2 === 0 ? side : -side;

    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const skullMix = 1 - smoothstep(0.14, 0.36, t);
      const phiCheek = lerp(phiRoot, side * (1.28 - strandIdx * 0.12), smoothstep(0.0, 0.30, t));
      const thetaCheek = lerp(thetaRoot, -0.32, clamp(t / 0.28, 0, 1));
      const [sx, sy, sz] = sampleSkullPoint(phiCheek, thetaCheek, 0.022 + strandIdx * 0.004);

      const cheekSweepX = side * Math.max(headH * 0.38, defNeckR * 1.18 + headH * 0.11) + waveAmp * headH * Math.sin(t * Math.PI * waveCycles + strandIdx * 1.3);
      const midX = lerp(cheekSweepX, chestCollarX, smoothstep(0.30, 0.68, t));
      const swayX = waveAmp * headH * Math.sin(t * Math.PI * waveCycles + strandIdx * 1.4) * smoothstep(0.20, 0.50, t);
      let x = lerp(sx, midX + swayX, 1 - skullMix);

      let y = lerp(sy, effDropFrac * headH, Math.pow(clamp((t - 0.10) / 0.90, 0, 1), 0.92));

      // Forward sweep past neck/trapezius onto anterior chest before reaching shoulder line
      const clavSweepZ = headH * (0.14 + 0.06 * strandIdx) + defChestR * 0.42 * smoothstep(0.32, 0.72, t);
      let z = lerp(sz, clavSweepZ, 1 - skullMix);

      const effClear = curlyHelixR > 0 ? clearFrac + curlyHelixR * 0.65 : clearFrac;
      [x, y, z] = projectHairPoint(x, y, z, {
        side: "front",
        clearFrac: effClear,
        skullClearFrac: 0.018,
        neckClearFrac: 0.072,
      });

      if (curlyHelixR > 0) {
        const helixEnv = smoothstep(0.08, 0.24, t) * (1 - 0.38 * smoothstep(0.84, 1.0, t));
        const rH = headH * curlyHelixR * helixEnv;
        const ang = helixDir * (t * Math.PI * 2 * helixTurns + strandIdx * 1.2);
        let hx = x + Math.cos(ang) * rH;
        let hz = z + Math.sin(ang) * rH * 0.85 + rH * 0.18 * helixEnv;
        let hy = y;
        [hx, hy, hz] = projectHairPoint(hx, hy, hz, {
          side: "front",
          clearFrac: minLoopClear,
          skullClearFrac: 0.018,
        });
        pts.push(new THREE.Vector3(hx, hy, hz));
        normals.push(new THREE.Vector3(
          Math.cos(ang) * 0.75 * helixEnv + side * 0.35 * (1 - 0.4 * helixEnv),
          0.16 * (1 - t),
          Math.sin(ang) * 0.75 * helixEnv + 0.65 * (1 - 0.4 * helixEnv)
        ).normalize());
      } else {
        pts.push(new THREE.Vector3(x, y, z));
        normals.push(new THREE.Vector3(side * 0.42, 0.14 * (1 - t), 0.88).normalize());
      }
    }
    return { pts, normals };
  };

  // Sculpted 3-strand herringbone braid rooted directly on parietal scalp and draped over shoulder/chest or down back
  const addSculptedBraid = ({ side = 1, dropYFrac = -1.65, radiusFrac = 0.048, isBack = false, tieHex = 0x2b2220 } = {}) => {
    const effDropFrac = resolveHairDropFrac(dropYFrac);
    const batch = createRibbonBatch();
    const steps = 42;
    const pts = [];
    const normals = [];
    const phiRoot = isBack ? Math.PI : side * 1.52;
    const thetaRoot = isBack ? 0.18 : 0.32;
    const targetChestX = side * Math.min(defShoulderHalf * 0.58, defChestR * 0.84);

    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const skullMix = 1 - smoothstep(0.12, 0.30, t);
      const thetaSkull = lerp(thetaRoot, -0.34, clamp(t / 0.24, 0, 1));
      const [sx, sy, sz] = sampleSkullPoint(phiRoot, thetaSkull, 0.020);
      let x, y, z;
      if (isBack) {
        x = sx * (1 - smoothstep(0.15, 0.35, t));
        y = lerp(sy, effDropFrac * headH, Math.pow(clamp((t - 0.10) / 0.90, 0, 1), 0.94));
        z = lerp(sz, -defNeckR * 1.25 - headH * 0.08, 1 - skullMix);
        [x, y, z] = projectHairPoint(x, y, z, { side: "back", clearFrac: 0.140, skullClearFrac: 0.015 });
        normals.push(new THREE.Vector3(0, 0.1 * (1 - t), -1).normalize());
      } else {
        const neckSweepX = side * (defNeckR * 1.24 + headH * 0.09);
        const targetX = lerp(neckSweepX, targetChestX, smoothstep(0.28, 0.62, t));
        x = lerp(sx, targetX, 1 - skullMix);
        y = lerp(sy, effDropFrac * headH, Math.pow(clamp((t - 0.10) / 0.90, 0, 1), 0.92));
        const sweepZ = lerp(-headH * 0.04, headH * 0.22 + defChestR * 0.35, smoothstep(0.16, 0.62, t));
        z = lerp(sz, sweepZ, 1 - skullMix);
        [x, y, z] = projectHairPoint(x, y, z, { side: "front", clearFrac: 0.134, skullClearFrac: 0.018, shoulderClearFrac: 0.095 });
        normals.push(new THREE.Vector3(side * 0.35, 0.15 * (1 - t), 0.92).normalize());
      }
      pts.push(new THREE.Vector3(x, y, z));
    }

    appendSculptedRibbon(batch, pts, {
      normals,
      widthFrac: radiusFrac * 1.95,
      thicknessFrac: radiusFrac * 1.05,
      grooves: 3,
      isBraid: true,
      braidFreq: 28,
      ribbonSeed: side * 0.25 + 0.5,
      uvScaleU: 1.6,
      uvScaleV: 3.4,
    });
    finalizeRibbonBatch(batch, isBack ? "hairBackBraid" : `hairBraid_${side > 0 ? "L" : "R"}`);

    const tieIdx = Math.round(steps * 0.85);
    const tiePt = pts[tieIdx];
    const tieMat = lowPower
      ? new THREE.MeshPhongMaterial({ color: tieHex, shininess: 26 })
      : new THREE.MeshStandardMaterial({ color: tieHex, roughness: 0.45 });
    const tieRing = new THREE.Mesh(new THREE.TorusGeometry(headH * radiusFrac * 0.62, headH * 0.011, 8, 16), tieMat);
    tieRing.position.copy(tiePt);
    tieRing.rotation.x = Math.PI * 0.48;
    addHairMesh(tieRing);
  };

  // Multi-ribbon layered cascading ponytail respecting hairType & hairLength
  const addHighFlowingPonytail = ({
    rootYFrac = 0.34,
    rootZFrac = -0.30,
    dropYFrac = -1.75,
    tieHex = 0x2a201d,
  } = {}) => {
    const effDropFrac = resolveHairDropFrac(dropYFrac);
    const tieMat = lowPower
      ? new THREE.MeshPhongMaterial({ color: tieHex, shininess: 28 })
      : new THREE.MeshStandardMaterial({ color: tieHex, roughness: 0.42 });
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.064, headH * 0.017, 10, 20), tieMat);
    cuff.position.set(0, headH * rootYFrac, headH * rootZFrac);
    cuff.rotation.x = Math.PI * 0.34;
    addHairMesh(cuff);

    const isCurly = hairTypeSpec.id === "curly" || hairTypeSpec.id === "coily";
    const isCoily = hairTypeSpec.id === "coily";
    const isBraided = hairTypeSpec.id === "braided";
    const strandCount = isBraided ? 7 : (isCurly ? 12 : 9);
    const batch = createRibbonBatch();

    for (let sIdx = 0; sIdx < strandCount; sIdx++) {
      const f = strandCount > 1 ? (sIdx / (strandCount - 1)) * 2 - 1 : 0;
      const lenJitter = 1 - 0.14 * Math.abs(f) - 0.08 * hashHair(sIdx + 41);
      const sDrop = lerp(rootYFrac, effDropFrac, lenJitter);
      const helixR = isCurly ? (isCoily ? 0.028 : 0.038) : 0;
      const turns = (isCoily ? 6.5 : 4.2) * Math.max(0.75, lengthSpec.dropMult);
      const steps = isCurly ? Math.max(32, Math.round(turns * 10)) : 28;
      const pts = [];
      const normals = [];
      let gravZ = 999;

      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const archOut = Math.sin(clamp(t * 2.4, 0, Math.PI)) * headH * 0.27;
        const spread = smoothstep(0.05, 0.55, t) * (isCurly ? 0.26 : 0.20) * headH;
        const wave = (isCurly ? 0 : (hairTypeSpec.curlAmp > 0 ? hairTypeSpec.curlAmp * 0.9 : 0.012)) * headH * Math.sin(t * 9 + sIdx * 1.1) * smoothstep(0.1, 0.4, t);
        let x = f * spread + wave;
        let y = lerp(rootYFrac, sDrop, Math.pow(t, 0.94)) * headH;
        let z = headH * rootZFrac - archOut - (1 - Math.abs(f) * 0.4) * headH * 0.06 * smoothstep(0.1, 0.6, t);

        if (y < yShoulder + headH * 0.14) {
          const bZ = sampleBodyBackZ(y, x) - headH * (0.138 + helixR * 0.55);
          gravZ = Math.min(bZ, gravZ > 500 ? bZ : gravZ + headH * 0.016);
          [x, y, z] = projectHairPoint(x, y, z, { side: "back", clearFrac: 0.138 + helixR * 0.55, gravityBackZ: gravZ });
        } else {
          [x, y, z] = projectHairPoint(x, y, z, { side: "back", clearFrac: 0.096 });
        }

        if (isCurly) {
          const env = smoothstep(0.08, 0.30, t) * (1 - 0.35 * smoothstep(0.84, 1.0, t));
          const rH = headH * helixR * env;
          const ang = (sIdx % 2 === 0 ? 1 : -1) * (t * Math.PI * 2 * turns + sIdx * 0.9);
          let hx = x + Math.cos(ang) * rH;
          let hz = z + Math.sin(ang) * rH - rH * 0.15 * env;
          [hx, y, hz] = projectHairPoint(hx, y, hz, { side: "back", clearFrac: 0.085 });
          pts.push(new THREE.Vector3(hx, y, hz));
          normals.push(new THREE.Vector3(Math.cos(ang) * 0.78, 0.12 * (1 - t), Math.sin(ang) * 0.78 - 0.5).normalize());
        } else {
          pts.push(new THREE.Vector3(x, y, z));
          normals.push(new THREE.Vector3(f * 0.45, 0.15 * (1 - t), -0.88).normalize());
        }
      }
      appendSculptedRibbon(batch, pts, {
        normals,
        widthFrac: isBraided ? 0.064 : (isCurly ? 0.044 : 0.092),
        thicknessFrac: isBraided ? 0.036 : (isCurly ? 0.016 : 0.026),
        isBraid: isBraided,
        ribbonSeed: sIdx * 0.19,
      });
    }
    finalizeRibbonBatch(batch, "hairPonytailCascade");
  };

  // Unified, texture-responsive 3D continuous long-hair cascade builder (straight / wavy / curly / coily / braided)
  const addLongHairCascade = ({
    dropYFrac = -1.78,
    widthScale = 1.0,
    waveBoost = 0,
    partPhi = 0,
    sideBias = 0,
    sCurveAmp = 0,
    hemPoint = 0.10,
    frontSides = [-1, 1],
    frontStrands = 2,
    frontDropRatio = 0.74,
    forceMode = null,
    skipUnderMass = false,
  } = {}) => {
    const texId = hairTypeSpec.id;
    let mode = texId;
    if (forceMode === "curly" && texId !== "coily" && texId !== "braided") mode = "curly";
    else if (forceMode === "wavy" && texId === "straight") mode = "wavy";

    const isCurly = mode === "curly" || mode === "coily";
    const isCoily = mode === "coily";
    const isBraided = mode === "braided";
    const isWavy = mode === "wavy";
    const isFlatCut = dropYFrac > -0.85;

    if (!skipUnderMass) {
      addScalpToTipUnderMass({
        dropYFrac: dropYFrac * 0.99,
        widthScale,
        waveBoost: isWavy ? Math.max(waveBoost, 0.014) : waveBoost,
        sideBias,
        sCurveAmp,
        hemPoint,
        curlySpread: isCurly,
        coilySpread: isCoily,
      });
    }

    const backBatch = createRibbonBatch();
    if (isCurly) {
      const curlCount = isFlatCut ? 24 : (isCoily ? 42 : 36);
      for (let idxC = 0; idxC < curlCount; idxC++) {
        const tier = idxC % 2;
        const fracU = (idxC + 0.5) / curlCount;
        const arcPhi = -1.30 + fracU * 2.60;
        const phiCrown = lerp(partPhi, Math.PI + arcPhi, 0.42 + 0.28 * tier);
        const thetaCrown = lerp(0.88, 0.24, Math.abs(arcPhi) / 1.38) - tier * 0.22;
        const jitter = hashHair(idxC + 17);
        const lockDrop = dropYFrac * lerp(tier === 0 ? 0.96 : 0.78, 1.03, jitter) * (1 - 0.12 * Math.abs(arcPhi) / 1.30);
        const helixR = (isCoily ? lerp(0.028, 0.042, jitter) : lerp(0.040, 0.058, jitter));
        const turns = (isCoily ? 6.8 : 4.2) * Math.max(0.74, lengthSpec.dropMult) * lerp(0.86, 1.16, jitter);
        const spine = buildBackRibbonSpine({
          phiCrown,
          thetaCrown,
          targetPhiBack: Math.PI + arcPhi,
          dropYFrac: lockDrop,
          widthScale: widthScale * (tier === 1 ? 1.14 : 1.06),
          clearFrac: tier === 1 ? 0.162 : 0.146,
          waveAmp: 0.016,
          phase: idxC * 0.95,
          sideBias,
          curlyHelixR: helixR,
          helixTurns: turns,
          helixDir: idxC % 2 === 0 ? 1 : -1,
          steps: Math.max(30, Math.round(turns * 10)),
        });
        appendSculptedRibbon(backBatch, spine.pts, {
          normals: spine.normals,
          widthFrac: isCoily ? 0.048 : 0.064,
          thicknessFrac: isCoily ? 0.020 : 0.025,
          grooves: 3,
          ribbonSeed: fracU + tier * 0.17,
          uvScaleU: 1.4,
          uvScaleV: 2.8,
        });
      }
    } else if (isBraided) {
      const braidCount = isFlatCut ? 14 : 20;
      for (let idxB = 0; idxB < braidCount; idxB++) {
        const fracU = (idxB + 0.5) / braidCount;
        const arcPhi = -1.20 + fracU * 2.40;
        const jitter = hashHair(idxB + 9);
        const spine = buildBackRibbonSpine({
          phiCrown: lerp(partPhi, Math.PI + arcPhi, 0.50),
          thetaCrown: lerp(0.84, 0.20, Math.abs(arcPhi) / 1.3),
          targetPhiBack: Math.PI + arcPhi,
          dropYFrac: dropYFrac * (0.94 + 0.08 * jitter),
          widthScale,
          clearFrac: 0.142,
          waveAmp: 0.008,
          phase: idxB * 0.7,
          sideBias,
          steps: 38,
        });
        appendSculptedRibbon(backBatch, spine.pts, {
          normals: spine.normals,
          widthFrac: 0.070,
          thicknessFrac: 0.036,
          grooves: 3,
          isBraid: true,
          braidFreq: 30,
          ribbonSeed: fracU,
        });
      }
    } else {
      // Sleek layered Straight / Wavy sculpted multi-tier ribbons
      const baseRibbons = isFlatCut ? 14 : 18;
      const topRibbons = isFlatCut ? 8 : 12;
      const effWave = (isWavy ? 0.022 : 0.005) + waveBoost + sCurveAmp * 0.55;
      const effCycles = isWavy ? 3.2 : 1.6;
      for (let idxR = 0; idxR < baseRibbons; idxR++) {
        const fracU = (idxR + 0.5) / baseRibbons;
        const arcPhi = -1.24 + fracU * 2.48;
        const jitter = hashHair(idxR + 3);
        const vCenterBoost = 1 + hemPoint * 0.55 * Math.cos((fracU - 0.5) * Math.PI);
        const lockDrop = dropYFrac * (0.94 + 0.06 * jitter) * vCenterBoost;
        const spine = buildBackRibbonSpine({
          phiCrown: lerp(partPhi, Math.PI + arcPhi, 0.52),
          thetaCrown: lerp(0.76, 0.18, Math.abs(arcPhi) / 1.3),
          targetPhiBack: Math.PI + arcPhi,
          dropYFrac: lockDrop,
          widthScale,
          clearFrac: 0.146,
          waveAmp: effWave,
          waveCycles: effCycles,
          phase: idxR * 0.65,
          sideBias,
          steps: 28,
        });
        appendSculptedRibbon(backBatch, spine.pts, {
          normals: spine.normals,
          widthFrac: isWavy ? 0.160 : 0.178,
          thicknessFrac: isWavy ? 0.034 : 0.030,
          tipFeather: 0.72,
          grooves: 4,
          ribbonSeed: fracU,
        });
      }
      for (let idxT = 0; idxT < topRibbons; idxT++) {
        const fracU = (idxT + 0.5) / topRibbons;
        const arcPhi = -1.10 + fracU * 2.20;
        const jitter = hashHair(idxT + 53);
        const lockDrop = dropYFrac * lerp(0.78, 0.94, jitter);
        const spine = buildBackRibbonSpine({
          phiCrown: lerp(partPhi, Math.PI + arcPhi, 0.36),
          thetaCrown: lerp(1.06, 0.42, Math.abs(arcPhi) / 1.2),
          targetPhiBack: Math.PI + arcPhi,
          dropYFrac: lockDrop,
          widthScale: widthScale * 1.03,
          clearFrac: 0.158,
          waveAmp: effWave * 1.18,
          waveCycles: effCycles + 0.6,
          phase: idxT * 1.05 + 0.8,
          sideBias,
          steps: 28,
        });
        appendSculptedRibbon(backBatch, spine.pts, {
          normals: spine.normals,
          widthFrac: isWavy ? 0.132 : 0.142,
          thicknessFrac: isWavy ? 0.030 : 0.025,
          tipFeather: 0.84,
          grooves: 3,
          ribbonSeed: fracU + 0.41,
        });
      }
    }
    finalizeRibbonBatch(backBatch, "hairBackRibbons");

    const effFrontStrands = (!isFlatCut && frontStrands >= 2 && (isCurly || !female))
      ? Math.max(frontStrands, 3)
      : ((!isFlatCut && frontStrands >= 2 && (category === "women" || category === "girls")) ? Math.max(frontStrands, 3) : frontStrands);
    if (effFrontStrands > 0 && frontSides.length > 0) {
      const frontBatch = createRibbonBatch();
      frontSides.forEach((s) => {
        for (let st = 0; st < effFrontStrands; st++) {
          const ratioDrop = frontDropRatio * (st === 0 ? 1.0 : (st === 1 ? 0.82 : 0.66));
          const fDrop = Math.min(-0.48, dropYFrac * ratioDrop);
          if (isCurly) {
            const subCurls = 2;
            for (let sc = 0; sc < subCurls; sc++) {
              const fHelixR = isCoily ? 0.028 : 0.036;
              const fTurns = (isCoily ? 5.8 : 3.8) * Math.max(0.75, lengthSpec.dropMult);
              const fSpine = buildFrontShoulderRibbon({
                side: s,
                partPhi,
                strandIdx: st + sc * 0.45,
                dropYFrac: fDrop * (sc === 0 ? 1.0 : 0.86),
                clearFrac: 0.134 + sc * 0.012,
                waveAmp: 0.012,
                curlyHelixR: fHelixR,
                helixTurns: fTurns,
                steps: Math.max(28, Math.round(fTurns * 10)),
              });
              appendSculptedRibbon(frontBatch, fSpine.pts, {
                normals: fSpine.normals,
                widthFrac: isCoily ? 0.044 : 0.056,
                thicknessFrac: 0.023,
                grooves: 2,
                ribbonSeed: 0.2 + st * 0.3 + sc * 0.15,
              });
            }
          } else {
            const fSpine = buildFrontShoulderRibbon({
              side: s,
              partPhi,
              strandIdx: st,
              dropYFrac: fDrop,
              clearFrac: 0.132 + st * 0.008,
              waveAmp: (isWavy ? 0.020 : 0.006) + waveBoost * 0.8,
              waveCycles: isWavy ? 2.8 : 1.5,
              steps: isBraided ? 34 : 26,
            });
            appendSculptedRibbon(frontBatch, fSpine.pts, {
              normals: fSpine.normals,
              widthFrac: isBraided ? 0.056 : (0.112 - st * 0.012),
              thicknessFrac: isBraided ? 0.028 : 0.024,
              tipFeather: 0.78,
              grooves: 3,
              isBraid: isBraided,
              ribbonSeed: 0.15 + st * 0.27,
            });
          }
        }
      });
      finalizeRibbonBatch(frontBatch, "hairFrontLocks");
    }
  };

  if (hidesHairUnderHeadwear || activeHairStyle === "bald") {
    // Clean shaved or fully covered under hijab / niqab / ghutra / shemagh / shawl
  } else if (category === "women") {
    if (activeHairStyle === "long_straight" || activeHairStyle === "long_wavy") {
      const isWavyCut = activeHairStyle === "long_wavy";
      const part = isWavyCut ? 0.18 : 0.0;
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.122,
        napeYFrac: -0.34,
        crownLiftFrac: isWavyCut ? 0.072 : 0.060,
        sideLoftFrac: isWavyCut ? 0.064 : 0.048,
        backLoftFrac: isWavyCut ? 0.086 : 0.068,
        partPhi: part,
        partDepth: 0.010,
        strandFreq: isWavyCut ? 22 : 30,
        strandDepthFrac: isWavyCut ? 0.011 : 0.007,
      }));
      addLongHairCascade({
        dropYFrac: isWavyCut ? -1.82 : -1.78,
        widthScale: 1.04,
        waveBoost: isWavyCut ? 0.018 : 0.0,
        partPhi: part,
        sCurveAmp: isWavyCut ? 0.014 : 0.0,
        frontStrands: 2,
        frontDropRatio: 0.68,
        forceMode: isWavyCut ? "wavy" : null,
      });
    } else if (activeHairStyle === "long_waist_straight") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.126,
        napeYFrac: -0.35,
        crownLiftFrac: 0.060,
        sideLoftFrac: 0.050,
        backLoftFrac: 0.072,
        partPhi: 0.0,
        partDepth: 0.011,
        strandFreq: 34,
        strandDepthFrac: 0.0075,
      }));
      addLongHairCascade({
        dropYFrac: -2.06,
        widthScale: 1.06,
        waveBoost: 0.002,
        partPhi: 0.0,
        hemPoint: 0.14,
        frontStrands: 2,
        frontDropRatio: 0.72,
      });
    } else if (activeHairStyle === "long_hollywood_waves") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.244,
        templeSweep: 0.128,
        napeYFrac: -0.36,
        crownLiftFrac: 0.082,
        sideLoftFrac: 0.074,
        backLoftFrac: 0.094,
        partPhi: 0.36,
        partDepth: 0.012,
        strandFreq: 20,
        strandDepthFrac: 0.012,
      }));
      addLongHairCascade({
        dropYFrac: -1.94,
        widthScale: 1.08,
        waveBoost: 0.024,
        partPhi: 0.36,
        sideBias: 0.14,
        sCurveAmp: 0.028,
        hemPoint: 0.10,
        frontSides: [1, -1],
        frontStrands: 2,
        frontDropRatio: 0.76,
        forceMode: "wavy",
      });
    } else if (activeHairStyle === "long_layered_curls") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.240,
        templeSweep: 0.120,
        napeYFrac: -0.36,
        crownLiftFrac: 0.094,
        sideLoftFrac: 0.086,
        backLoftFrac: 0.104,
        partPhi: 0.12,
        partDepth: 0.005,
        strandFreq: 24,
        strandDepthFrac: 0.014,
      }));
      addLongHairCascade({
        dropYFrac: -1.88,
        widthScale: 1.08,
        partPhi: 0.12,
        hemPoint: 0.12,
        frontStrands: 2,
        frontDropRatio: 0.70,
        forceMode: "curly",
      });
    } else if (activeHairStyle === "long_half_up") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.252,
        templeSweep: 0.114,
        napeYFrac: -0.35,
        crownLiftFrac: 0.068,
        sideLoftFrac: 0.054,
        backLoftFrac: 0.078,
        partPhi: 0.0,
        partDepth: 0.008,
        strandFreq: 28,
        strandDepthFrac: 0.008,
      }));
      addSculptedBun(0.135, [1.08, 0.90, 1.02], [0, 0.38, -0.26], 8);
      addLongHairCascade({
        dropYFrac: -1.82,
        widthScale: 1.02,
        waveBoost: 0.014,
        partPhi: 0.0,
        sCurveAmp: 0.014,
        frontStrands: 2,
        frontDropRatio: 0.66,
      });
    } else if (activeHairStyle === "long_high_ponytail") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.260,
        templeSweep: 0.096,
        napeYFrac: -0.28,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.030,
        backLoftFrac: 0.048,
        partPhi: 0.0,
        partDepth: 0.004,
        strandFreq: 34,
        strandDepthFrac: 0.007,
      }));
      addHighFlowingPonytail({ rootYFrac: 0.36, rootZFrac: -0.28, dropYFrac: -1.86, tieHex: 0x2f2521 });
    } else if (activeHairStyle === "long_side_sweep") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.122,
        napeYFrac: -0.34,
        crownLiftFrac: 0.072,
        sideLoftFrac: 0.062,
        backLoftFrac: 0.078,
        partPhi: -0.42,
        partDepth: 0.011,
        strandFreq: 24,
        strandDepthFrac: 0.0095,
      }));
      addLongHairCascade({
        dropYFrac: -1.80,
        widthScale: 0.98,
        waveBoost: 0.014,
        partPhi: -0.42,
        sideBias: 0.38,
        sCurveAmp: 0.018,
        frontSides: [1],
        frontStrands: 3,
        frontDropRatio: 0.84,
      });
    } else if (activeHairStyle === "long_twin_braids") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.250,
        templeSweep: 0.114,
        napeYFrac: -0.34,
        crownLiftFrac: 0.056,
        sideLoftFrac: 0.044,
        backLoftFrac: 0.066,
        partPhi: 0.0,
        partDepth: 0.012,
        strandFreq: 26,
        strandDepthFrac: 0.0085,
      }));
      addSculptedBraid({ side: -1, dropYFrac: -1.68, radiusFrac: 0.050 });
      addSculptedBraid({ side: 1, dropYFrac: -1.68, radiusFrac: 0.050 });
    } else if (activeHairStyle === "curly_afro") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.236,
        templeSweep: 0.118,
        napeYFrac: -0.36,
        crownLiftFrac: 0.142,
        sideLoftFrac: 0.122,
        backLoftFrac: 0.132,
        partPhi: 0.0,
        partDepth: 0.001,
        strandFreq: 38,
        strandDepthFrac: 0.016,
      }));
      for (const [cx, cy, cz, cr] of [
        [0, 0.44, -0.06, 0.18], [-0.28, 0.24, -0.06, 0.17], [0.28, 0.24, -0.06, 0.17],
        [-0.24, -0.04, -0.24, 0.18], [0.24, -0.04, -0.24, 0.18], [0, -0.10, -0.36, 0.19],
      ]) {
        addSculptedBun(cr, [1.05, 1.0, 1.05], [cx, cy, cz], 11);
      }
    } else if (activeHairStyle === "pixie_crop") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.236,
        templeSweep: 0.088,
        napeYFrac: -0.22,
        crownLiftFrac: 0.052,
        sideLoftFrac: 0.026,
        backLoftFrac: 0.036,
        partPhi: 0.28,
        partDepth: 0.006,
        strandFreq: 32,
        strandDepthFrac: 0.007,
      }));
    } else if (activeHairStyle === "high_bun") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.258,
        templeSweep: 0.098,
        napeYFrac: -0.28,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.032,
        backLoftFrac: 0.048,
        partPhi: 0.0,
        partDepth: 0.006,
        strandFreq: 30,
        strandDepthFrac: 0.007,
      }));
      addSculptedBun(0.155, [1.05, 0.92, 1.02], [0, 0.49, -0.14], 8);
    } else if (activeHairStyle === "bob") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.244,
        templeSweep: 0.128,
        napeYFrac: -0.44,
        crownLiftFrac: 0.056,
        sideLoftFrac: 0.058,
        backLoftFrac: 0.088,
        partPhi: -0.20,
        partDepth: 0.009,
        strandFreq: 26,
        strandDepthFrac: 0.006,
      }));
      addLongHairCascade({
        dropYFrac: -0.62,
        widthScale: 0.94,
        partPhi: -0.20,
        hemPoint: 0.02,
        frontStrands: 2,
        frontDropRatio: 0.82,
      });
    } else if (activeHairStyle === "waves") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.120,
        napeYFrac: -0.40,
        crownLiftFrac: 0.064,
        sideLoftFrac: 0.064,
        backLoftFrac: 0.082,
        partPhi: 0.24,
        partDepth: 0.010,
        strandFreq: 20,
        strandDepthFrac: 0.011,
      }));
      addLongHairCascade({
        dropYFrac: -0.96,
        widthScale: 1.02,
        waveBoost: 0.016,
        partPhi: 0.24,
        sCurveAmp: 0.016,
        frontStrands: 2,
        frontDropRatio: 0.78,
        forceMode: "wavy",
      });
    } else if (activeHairStyle === "side_chignon") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.250,
        templeSweep: 0.110,
        napeYFrac: -0.35,
        crownLiftFrac: 0.054,
        sideLoftFrac: 0.044,
        backLoftFrac: 0.066,
        partPhi: 0.36,
        partDepth: 0.009,
        strandFreq: 28,
        strandDepthFrac: 0.008,
      }));
      addSculptedBun(0.168, [1.06, 0.92, 0.88], [0.16, -0.18, -0.39], 7);
    } else if (activeHairStyle === "voluminous_updo") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.254,
        templeSweep: 0.106,
        napeYFrac: -0.32,
        crownLiftFrac: 0.088,
        sideLoftFrac: 0.056,
        backLoftFrac: 0.088,
        partPhi: 0.0,
        partDepth: 0.004,
        strandFreq: 26,
        strandDepthFrac: 0.0085,
      }));
      addSculptedBun(0.185, [0.92, 1.32, 0.84], [0, 0.02, -0.435], 7);
    } else if (activeHairStyle === "crown_braid") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.250,
        templeSweep: 0.104,
        napeYFrac: -0.33,
        crownLiftFrac: 0.054,
        sideLoftFrac: 0.042,
        backLoftFrac: 0.062,
        partPhi: 0.0,
        partDepth: 0.005,
        strandFreq: 24,
        strandDepthFrac: 0.008,
      }));
      if (crownCompression >= 0.5) {
        const braidGeo = new THREE.TorusGeometry(headH * 0.405, headH * 0.044, 12, 36);
        const brPos = braidGeo.attributes.position;
        for (let i = 0; i < brPos.count; i++) {
          const bx = brPos.getX(i), by = brPos.getY(i), bz = brPos.getZ(i);
          const w = 1 + 0.08 * Math.sin(Math.atan2(by, bx) * 18);
          brPos.setXYZ(i, bx * w, by * w, bz);
        }
        braidGeo.computeVertexNormals();
        addUniformHairColors(braidGeo, 0.96);
        const crown = new THREE.Mesh(braidGeo, hairVertMat);
        crown.position.set(0, headH * 0.20, -headH * 0.02);
        crown.rotation.x = Math.PI * 0.44;
        addHairMesh(crown);
      }
    } else if (activeHairStyle === "low_ponytail") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.250,
        templeSweep: 0.108,
        napeYFrac: -0.34,
        crownLiftFrac: 0.050,
        sideLoftFrac: 0.040,
        backLoftFrac: 0.058,
        partPhi: 0.0,
        partDepth: 0.006,
        strandFreq: 28,
        strandDepthFrac: 0.0075,
      }));
      addHighFlowingPonytail({ rootYFrac: -0.18, rootZFrac: -0.41, dropYFrac: -1.10, tieHex: 0x2f2521 });
    } else if (activeHairStyle === "french_twist") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.252,
        templeSweep: 0.106,
        napeYFrac: -0.34,
        crownLiftFrac: 0.068,
        sideLoftFrac: 0.044,
        backLoftFrac: 0.066,
        partPhi: -0.14,
        partDepth: 0.005,
        strandFreq: 28,
        strandDepthFrac: 0.0075,
      }));
      addSculptedBun(0.155, [0.76, 1.55, 0.72], [0, -0.02, -0.435], 9);
    } else if (activeHairStyle === "glam_bun") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.254,
        templeSweep: 0.102,
        napeYFrac: -0.30,
        crownLiftFrac: 0.082,
        sideLoftFrac: 0.048,
        backLoftFrac: 0.072,
        partPhi: 0.0,
        partDepth: 0.004,
        strandFreq: 26,
        strandDepthFrac: 0.008,
      }));
      addSculptedBun(0.195, [1.14, 1.02, 0.94], [0, 0.34, -0.34], 8);
    } else {
      // "chignon" — Classic M baseline
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.252,
        templeSweep: 0.112,
        napeYFrac: -0.36,
        crownLiftFrac: 0.056,
        sideLoftFrac: 0.044,
        backLoftFrac: 0.072,
        partPhi: 0.18,
        partDepth: 0.009,
        strandFreq: 28,
        strandDepthFrac: 0.008,
      }));
      addSculptedBun(0.178, [1.18, 0.88, 0.84], [0, -0.17, -0.435], 7);
    }
  } else if (category === "men") {
    if (activeHairStyle === "curly_fade") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.244,
        templeSweep: 0.060,
        napeYFrac: -0.22,
        crownLiftFrac: 0.095,
        sideLoftFrac: 0.015,
        backLoftFrac: 0.022,
        partPhi: 0.0,
        partDepth: 0.001,
        strandFreq: 28,
        strandDepthFrac: 0.015,
      }));
      addSculptedBun(0.165, [1.45, 0.56, 1.52], [0, 0.39, 0.02], 12);
    } else if (activeHairStyle === "long_men") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.252,
        templeSweep: 0.096,
        napeYFrac: -0.44,
        crownLiftFrac: 0.064,
        sideLoftFrac: 0.050,
        backLoftFrac: 0.078,
        partPhi: 0.0,
        partDepth: 0.007,
        strandFreq: 24,
        strandDepthFrac: 0.0095,
      }));
      addLongHairCascade({ dropYFrac: -0.92, widthScale: 0.94, waveBoost: 0.009, frontStrands: 1, frontDropRatio: 0.72 });
    } else if (activeHairStyle === "long_men_waves") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.104,
        napeYFrac: -0.44,
        crownLiftFrac: 0.072,
        sideLoftFrac: 0.056,
        backLoftFrac: 0.086,
        partPhi: 0.16,
        partDepth: 0.008,
        strandFreq: 20,
        strandDepthFrac: 0.0115,
      }));
      addLongHairCascade({
        dropYFrac: -1.36,
        widthScale: 0.98,
        waveBoost: 0.018,
        partPhi: 0.16,
        sCurveAmp: 0.016,
        frontStrands: 1,
        frontDropRatio: 0.66,
        forceMode: "wavy",
      });
    } else if (activeHairStyle === "long_men_straight") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.250,
        templeSweep: 0.102,
        napeYFrac: -0.44,
        crownLiftFrac: 0.058,
        sideLoftFrac: 0.046,
        backLoftFrac: 0.074,
        partPhi: 0.0,
        partDepth: 0.009,
        strandFreq: 30,
        strandDepthFrac: 0.0075,
      }));
      addLongHairCascade({ dropYFrac: -1.42, widthScale: 0.96, waveBoost: 0.003, hemPoint: 0.08, frontStrands: 1, frontDropRatio: 0.62 });
    } else if (activeHairStyle === "long_men_half_up") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.264,
        templeSweep: 0.078,
        napeYFrac: -0.34,
        crownLiftFrac: 0.050,
        sideLoftFrac: 0.030,
        backLoftFrac: 0.056,
        partPhi: 0.0,
        partDepth: 0.003,
        strandFreq: 32,
        strandDepthFrac: 0.007,
      }));
      const mbTieMat = lowPower
        ? new THREE.MeshPhongMaterial({ color: 0x1b1918, shininess: 20 })
        : new THREE.MeshStandardMaterial({ color: 0x1b1918, roughness: 0.6 });
      const mbTie = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.050, headH * 0.013, 10, 18), mbTieMat);
      mbTie.position.set(0, headH * 0.24, -headH * 0.35);
      mbTie.rotation.x = Math.PI * 0.34;
      addHairMesh(mbTie);
      addSculptedBun(0.125, [0.95, 0.88, 0.96], [0, 0.26, -0.40], 7);
      addLongHairCascade({ dropYFrac: -1.28, widthScale: 0.94, waveBoost: 0.012, frontStrands: 1, frontDropRatio: 0.60 });
    } else if (activeHairStyle === "man_bun") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.266,
        templeSweep: 0.068,
        napeYFrac: -0.26,
        crownLiftFrac: 0.044,
        sideLoftFrac: 0.020,
        backLoftFrac: 0.036,
        partPhi: 0.0,
        partDepth: 0.002,
        strandFreq: 34,
        strandDepthFrac: 0.006,
      }));
      const mbTieMat = lowPower
        ? new THREE.MeshPhongMaterial({ color: 0x1b1918, shininess: 20 })
        : new THREE.MeshStandardMaterial({ color: 0x1b1918, roughness: 0.6 });
      const mbTie = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.052, headH * 0.013, 10, 18), mbTieMat);
      mbTie.position.set(0, headH * 0.22, -headH * 0.36);
      mbTie.rotation.x = Math.PI * 0.34;
      addHairMesh(mbTie);
      addSculptedBun(0.135, [0.95, 0.90, 0.98], [0, 0.24, -0.41], 7);
    } else if (activeHairStyle === "textured_crop") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.064,
        napeYFrac: -0.22,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.020,
        backLoftFrac: 0.030,
        partPhi: 0.0,
        partDepth: 0.002,
        strandFreq: 30,
        strandDepthFrac: 0.011,
      }));
    } else if (activeHairStyle === "buzz_fade") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.270,
        templeSweep: 0.050,
        napeYFrac: -0.19,
        crownLiftFrac: 0.022,
        sideLoftFrac: 0.012,
        backLoftFrac: 0.018,
        partPhi: 0.0,
        partDepth: 0.0,
        strandFreq: 42,
        strandDepthFrac: 0.003,
      }));
    } else if (activeHairStyle === "parted_pomp") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.264,
        templeSweep: 0.074,
        napeYFrac: -0.25,
        crownLiftFrac: 0.072,
        sideLoftFrac: 0.022,
        backLoftFrac: 0.036,
        partPhi: -0.34,
        partDepth: 0.009,
        strandFreq: 28,
        strandDepthFrac: 0.0085,
      }));
      addSculptedBun(0.132, [1.18, 0.48, 1.38], [0.05, 0.40, 0.10], 7);
    } else if (activeHairStyle === "executive_comb") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.258,
        templeSweep: 0.074,
        napeYFrac: -0.25,
        crownLiftFrac: 0.058,
        sideLoftFrac: 0.028,
        backLoftFrac: 0.038,
        partPhi: 0.38,
        partDepth: 0.010,
        strandFreq: 30,
        strandDepthFrac: 0.0085,
      }));
    } else if (activeHairStyle === "classic_crown") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.250,
        templeSweep: 0.078,
        napeYFrac: -0.30,
        crownLiftFrac: 0.068,
        sideLoftFrac: 0.036,
        backLoftFrac: 0.052,
        partPhi: -0.18,
        partDepth: 0.007,
        strandFreq: 20,
        strandDepthFrac: 0.011,
      }));
    } else if (activeHairStyle === "side_crop") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.264,
        templeSweep: 0.068,
        napeYFrac: -0.24,
        crownLiftFrac: 0.044,
        sideLoftFrac: 0.020,
        backLoftFrac: 0.032,
        partPhi: 0.34,
        partDepth: 0.008,
        strandFreq: 34,
        strandDepthFrac: 0.0065,
      }));
    } else if (activeHairStyle === "quiff") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.258,
        templeSweep: 0.076,
        napeYFrac: -0.26,
        crownLiftFrac: 0.074,
        sideLoftFrac: 0.022,
        backLoftFrac: 0.038,
        partPhi: -0.20,
        partDepth: 0.004,
        strandFreq: 28,
        strandDepthFrac: 0.009,
      }));
      addSculptedBun(0.145, [1.22, 0.56, 1.35], [0.02, 0.38, 0.08], 6);
    } else if (activeHairStyle === "swept_back") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.272,
        templeSweep: 0.062,
        napeYFrac: -0.30,
        crownLiftFrac: 0.066,
        sideLoftFrac: 0.034,
        backLoftFrac: 0.052,
        partPhi: 0.0,
        partDepth: 0.002,
        strandFreq: 24,
        strandDepthFrac: 0.009,
      }));
    } else if (activeHairStyle === "short_taper") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.268,
        templeSweep: 0.058,
        napeYFrac: -0.22,
        crownLiftFrac: 0.032,
        sideLoftFrac: 0.016,
        backLoftFrac: 0.024,
        partPhi: -0.30,
        partDepth: 0.004,
        strandFreq: 36,
        strandDepthFrac: 0.005,
      }));
    } else if (activeHairStyle === "classic_wave") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.254,
        templeSweep: 0.082,
        napeYFrac: -0.29,
        crownLiftFrac: 0.062,
        sideLoftFrac: 0.032,
        backLoftFrac: 0.048,
        partPhi: 0.22,
        partDepth: 0.008,
        strandFreq: 22,
        strandDepthFrac: 0.010,
      }));
    } else {
      // "classic_men" — Classic M baseline
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.262,
        templeSweep: 0.070,
        napeYFrac: -0.26,
        crownLiftFrac: 0.050,
        sideLoftFrac: 0.024,
        backLoftFrac: 0.036,
        partPhi: -0.28,
        partDepth: 0.007,
        strandFreq: 32,
        strandDepthFrac: 0.007,
      }));
    }
  } else if (category === "girls") {
    const tieMat = lowPower
      ? new THREE.MeshPhongMaterial({ color: 0xe0568c, shininess: 35 })
      : new THREE.MeshStandardMaterial({ color: 0xe0568c, roughness: 0.38 });

    if (activeHairStyle === "long_straight" || activeHairStyle === "long_wavy") {
      const isWavy = activeHairStyle === "long_wavy";
      const part = isWavy ? 0.14 : 0.0;
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.244,
        templeSweep: 0.114,
        napeYFrac: -0.32,
        crownLiftFrac: isWavy ? 0.066 : 0.056,
        sideLoftFrac: isWavy ? 0.058 : 0.044,
        backLoftFrac: isWavy ? 0.078 : 0.062,
        partPhi: part,
        partDepth: 0.009,
        strandFreq: isWavy ? 22 : 30,
        strandDepthFrac: isWavy ? 0.010 : 0.0065,
      }));
      addLongHairCascade({
        dropYFrac: isWavy ? -1.66 : -1.62,
        widthScale: 0.98,
        waveBoost: isWavy ? 0.016 : 0.0,
        partPhi: part,
        frontStrands: 2,
        frontDropRatio: 0.68,
        forceMode: isWavy ? "wavy" : null,
      });
    } else if (activeHairStyle === "long_waist_straight") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.118,
        napeYFrac: -0.34,
        crownLiftFrac: 0.056,
        sideLoftFrac: 0.046,
        backLoftFrac: 0.066,
        partPhi: 0.0,
        partDepth: 0.010,
        strandFreq: 32,
        strandDepthFrac: 0.007,
      }));
      addLongHairCascade({
        dropYFrac: -1.96,
        widthScale: 1.0,
        waveBoost: 0.002,
        partPhi: 0.0,
        hemPoint: 0.12,
        frontStrands: 2,
        frontDropRatio: 0.70,
      });
    } else if (activeHairStyle === "long_hollywood_waves") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.244,
        templeSweep: 0.120,
        napeYFrac: -0.34,
        crownLiftFrac: 0.072,
        sideLoftFrac: 0.064,
        backLoftFrac: 0.084,
        partPhi: 0.28,
        partDepth: 0.010,
        strandFreq: 20,
        strandDepthFrac: 0.011,
      }));
      addLongHairCascade({
        dropYFrac: -1.78,
        widthScale: 1.02,
        waveBoost: 0.022,
        partPhi: 0.28,
        sCurveAmp: 0.024,
        frontStrands: 2,
        frontDropRatio: 0.72,
        forceMode: "wavy",
      });
    } else if (activeHairStyle === "long_layered_curls") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.240,
        templeSweep: 0.114,
        napeYFrac: -0.34,
        crownLiftFrac: 0.086,
        sideLoftFrac: 0.078,
        backLoftFrac: 0.094,
        partPhi: 0.0,
        partDepth: 0.004,
        strandFreq: 24,
        strandDepthFrac: 0.013,
      }));
      addLongHairCascade({
        dropYFrac: -1.70,
        widthScale: 1.02,
        partPhi: 0.0,
        frontStrands: 2,
        frontDropRatio: 0.68,
        forceMode: "curly",
      });
    } else if (activeHairStyle === "long_twin_braids") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.108,
        napeYFrac: -0.32,
        crownLiftFrac: 0.052,
        sideLoftFrac: 0.040,
        backLoftFrac: 0.060,
        partPhi: 0.0,
        partDepth: 0.011,
        strandFreq: 26,
        strandDepthFrac: 0.008,
      }));
      addSculptedBraid({ side: -1, dropYFrac: -1.52, radiusFrac: 0.044, tieHex: 0xe0568c });
      addSculptedBraid({ side: 1, dropYFrac: -1.52, radiusFrac: 0.044, tieHex: 0xe0568c });
    } else if (activeHairStyle === "long_high_ponytail") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.254,
        templeSweep: 0.096,
        napeYFrac: -0.28,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.032,
        backLoftFrac: 0.048,
        partPhi: 0.0,
        partDepth: 0.004,
        strandFreq: 32,
        strandDepthFrac: 0.007,
      }));
      addHighFlowingPonytail({ rootYFrac: 0.34, rootZFrac: -0.28, dropYFrac: -1.66, tieHex: 0xe0568c });
    } else if (activeHairStyle === "curly_afro") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.236,
        templeSweep: 0.112,
        napeYFrac: -0.34,
        crownLiftFrac: 0.132,
        sideLoftFrac: 0.115,
        backLoftFrac: 0.122,
        partPhi: 0.0,
        partDepth: 0.001,
        strandFreq: 38,
        strandDepthFrac: 0.015,
      }));
      for (const [cx, cy, cz, cr] of [
        [0, 0.42, -0.06, 0.165], [-0.26, 0.22, -0.06, 0.155], [0.26, 0.22, -0.06, 0.155],
      ]) {
        addSculptedBun(cr, [1.05, 1.0, 1.05], [cx, cy, cz], 10);
      }
    } else if (activeHairStyle === "toddler_puffs") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.242,
        templeSweep: 0.094,
        napeYFrac: -0.26,
        crownLiftFrac: 0.044,
        sideLoftFrac: 0.030,
        backLoftFrac: 0.042,
        partPhi: 0.0,
        partDepth: 0.007,
        strandFreq: 26,
        strandDepthFrac: 0.008,
      }));
      [-1, 1].forEach((s) => {
        const pTie = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.056, headH * 0.015, 10, 18), tieMat);
        pTie.position.set(s * headH * 0.28, headH * 0.34, -headH * 0.04);
        pTie.rotation.set(Math.PI * 0.38, 0, s * -0.45);
        addHairMesh(pTie);
        addSculptedBun(0.132, [1.02, 0.96, 1.0], [s * 0.30, 0.40, -0.04], 5);
      });
    } else if (activeHairStyle === "ribbon_ponytail") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.102,
        napeYFrac: -0.29,
        crownLiftFrac: 0.050,
        sideLoftFrac: 0.036,
        backLoftFrac: 0.048,
        partPhi: 0.16,
        partDepth: 0.006,
        strandFreq: 28,
        strandDepthFrac: 0.007,
      }));
      addHighFlowingPonytail({ rootYFrac: 0.08, rootZFrac: -0.41, dropYFrac: -0.58, tieHex: 0xe0568c });
    } else if (activeHairStyle === "side_braid_bun") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.106,
        napeYFrac: -0.32,
        crownLiftFrac: 0.050,
        sideLoftFrac: 0.036,
        backLoftFrac: 0.054,
        partPhi: -0.28,
        partDepth: 0.008,
        strandFreq: 28,
        strandDepthFrac: 0.0075,
      }));
      const sTie = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.052, headH * 0.015, 10, 18), tieMat);
      sTie.position.set(-headH * 0.23, -headH * 0.12, -headH * 0.36);
      addHairMesh(sTie);
      addSculptedBun(0.145, [1.05, 0.94, 0.92], [-0.24, -0.12, -0.38], 10);
    } else if (activeHairStyle === "high_pony_wave") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.252,
        templeSweep: 0.100,
        napeYFrac: -0.27,
        crownLiftFrac: 0.056,
        sideLoftFrac: 0.034,
        backLoftFrac: 0.048,
        partPhi: 0.0,
        partDepth: 0.004,
        strandFreq: 26,
        strandDepthFrac: 0.0075,
      }));
      addHighFlowingPonytail({ rootYFrac: 0.28, rootZFrac: -0.34, dropYFrac: -0.78, tieHex: 0xe0568c });
    } else if (activeHairStyle === "double_braid_buns") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.104,
        napeYFrac: -0.30,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.036,
        backLoftFrac: 0.050,
        partPhi: 0.0,
        partDepth: 0.008,
        strandFreq: 26,
        strandDepthFrac: 0.0075,
      }));
      [-1, 1].forEach((s) => {
        const dTie = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.046, headH * 0.013, 10, 18), tieMat);
        dTie.position.set(s * headH * 0.27, -headH * 0.12, -headH * 0.32);
        dTie.rotation.y = s * 0.50;
        addHairMesh(dTie);
        addSculptedBun(0.130, [0.98, 0.95, 0.92], [s * 0.28, -0.12, -0.34], 9);
      });
    } else if (activeHairStyle === "twin_buns") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.098,
        napeYFrac: -0.28,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.034,
        backLoftFrac: 0.046,
        partPhi: 0.0,
        partDepth: 0.008,
        strandFreq: 28,
        strandDepthFrac: 0.007,
      }));
      [-1, 1].forEach((s) => {
        const tie = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.052, headH * 0.014, 10, 18), tieMat);
        tie.position.set(s * headH * 0.26, headH * 0.37, -headH * 0.05);
        tie.rotation.set(Math.PI * 0.38, 0, s * -0.45);
        addHairMesh(tie);
        addSculptedBun(0.118, [1.0, 0.92, 1.0], [s * 0.28, 0.43, -0.06], 6);
      });
    } else if (activeHairStyle === "headband_bob") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.240,
        templeSweep: 0.120,
        napeYFrac: -0.40,
        crownLiftFrac: 0.052,
        sideLoftFrac: 0.052,
        backLoftFrac: 0.072,
        partPhi: 0.0,
        partDepth: 0.006,
        strandFreq: 26,
        strandDepthFrac: 0.0065,
      }));
      addLongHairCascade({
        dropYFrac: -0.56,
        widthScale: 0.92,
        partPhi: 0.0,
        hemPoint: 0.02,
        frontStrands: 2,
        frontDropRatio: 0.80,
      });
      if (crownCompression >= 0.5) {
        const bandMat = lowPower
          ? new THREE.MeshPhongMaterial({ color: 0xec4899, shininess: 42 })
          : new THREE.MeshStandardMaterial({ color: 0xec4899, roughness: 0.34 });
        const bandGeo = new THREE.TorusGeometry(headH * 0.372, headH * 0.018, 12, 42, Math.PI * 1.06);
        const band = new THREE.Mesh(bandGeo, bandMat);
        band.position.set(0, headH * 0.155, headH * 0.035);
        band.rotation.x = 0.24;
        band.rotation.z = -0.095;
        addHairMesh(band);
      }
    } else if (activeHairStyle === "single_ponytail") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.100,
        napeYFrac: -0.28,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.034,
        backLoftFrac: 0.048,
        partPhi: 0.0,
        partDepth: 0.005,
        strandFreq: 28,
        strandDepthFrac: 0.007,
      }));
      addHighFlowingPonytail({ rootYFrac: 0.06, rootZFrac: -0.42, dropYFrac: -0.62, tieHex: 0xe0568c });
    } else if (activeHairStyle === "half_up") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.244,
        templeSweep: 0.114,
        napeYFrac: -0.42,
        crownLiftFrac: 0.054,
        sideLoftFrac: 0.048,
        backLoftFrac: 0.078,
        partPhi: 0.14,
        partDepth: 0.008,
        strandFreq: 24,
        strandDepthFrac: 0.0085,
      }));
      addSculptedBun(0.125, [1.04, 0.88, 1.0], [0, 0.34, -0.28], 7);
      addLongHairCascade({ dropYFrac: -1.16, widthScale: 0.96, waveBoost: 0.010, partPhi: 0.14, frontStrands: 1, frontDropRatio: 0.72 });
    } else if (activeHairStyle === "teen_bun") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.250,
        templeSweep: 0.106,
        napeYFrac: -0.32,
        crownLiftFrac: 0.052,
        sideLoftFrac: 0.038,
        backLoftFrac: 0.056,
        partPhi: 0.0,
        partDepth: 0.007,
        strandFreq: 30,
        strandDepthFrac: 0.0075,
      }));
      addSculptedBun(0.162, [1.10, 0.92, 0.92], [0, 0.08, -0.42], 8);
    } else {
      // "ponytails" — Classic M baseline
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.104,
        napeYFrac: -0.30,
        crownLiftFrac: 0.050,
        sideLoftFrac: 0.036,
        backLoftFrac: 0.050,
        partPhi: 0.0,
        partDepth: 0.007,
        strandFreq: 26,
        strandDepthFrac: 0.007,
      }));

      [-1, 1].forEach((s) => {
        const tie = new THREE.Mesh(new THREE.TorusGeometry(headH * 0.044, headH * 0.013, 10, 18), tieMat);
        tie.position.set(s * headH * 0.27, headH * 0.05, -headH * 0.24);
        tie.rotation.y = s * 0.42;
        addHairMesh(tie);

        const tailCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(s * headH * 0.27, headH * 0.05, -headH * 0.24),
          new THREE.Vector3(s * headH * 0.31, -headH * 0.14, -headH * 0.30),
          new THREE.Vector3(s * headH * 0.29, -headH * 0.38, -headH * 0.29),
        ]);
        const tailGeo = new THREE.TubeGeometry(tailCurve, 18, headH * 0.062, 12, false);
        const tp = tailGeo.attributes.position;
        for (let i = 0; i < tp.count; i++) {
          const vx = tp.getX(i), vy = tp.getY(i), vz = tp.getZ(i);
          const f = smoothstep(headH * 0.03, -headH * 0.42, vy);
          const shrink = (1 - 0.68 * f) * (1 + 0.08 * Math.sin(Math.atan2(vz, vx) * 6 + f * 6));
          const cPt = tailCurve.getPoint(clamp(f, 0, 1));
          tp.setXYZ(i, cPt.x + (vx - cPt.x) * shrink, vy, cPt.z + (vz - cPt.z) * shrink);
        }
        tp.needsUpdate = true;
        tailGeo.computeVertexNormals();
        addUniformHairColors(tailGeo, 0.96);
        addHairMesh(new THREE.Mesh(tailGeo, hairVertMat));
      });
    }
  } else {
    if (activeHairStyle === "curly_fade") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.240,
        templeSweep: 0.060,
        napeYFrac: -0.22,
        crownLiftFrac: 0.090,
        sideLoftFrac: 0.014,
        backLoftFrac: 0.022,
        partPhi: 0.0,
        partDepth: 0.001,
        strandFreq: 28,
        strandDepthFrac: 0.015,
      }));
      addSculptedBun(0.158, [1.42, 0.54, 1.48], [0, 0.39, 0.02], 12);
    } else if (activeHairStyle === "long_men") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.092,
        napeYFrac: -0.40,
        crownLiftFrac: 0.060,
        sideLoftFrac: 0.044,
        backLoftFrac: 0.068,
        partPhi: 0.0,
        partDepth: 0.006,
        strandFreq: 24,
        strandDepthFrac: 0.009,
      }));
      addLongHairCascade({ dropYFrac: -0.84, widthScale: 0.94, waveBoost: 0.008, frontStrands: 1, frontDropRatio: 0.70 });
    } else if (activeHairStyle === "long_men_waves") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.242,
        templeSweep: 0.098,
        napeYFrac: -0.42,
        crownLiftFrac: 0.068,
        sideLoftFrac: 0.052,
        backLoftFrac: 0.078,
        partPhi: 0.18,
        partDepth: 0.007,
        strandFreq: 20,
        strandDepthFrac: 0.011,
      }));
      addLongHairCascade({
        dropYFrac: -1.24,
        widthScale: 0.96,
        waveBoost: 0.016,
        partPhi: 0.18,
        sCurveAmp: 0.014,
        frontStrands: 1,
        frontDropRatio: 0.65,
        forceMode: "wavy",
      });
    } else if (activeHairStyle === "long_men_straight") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.246,
        templeSweep: 0.096,
        napeYFrac: -0.42,
        crownLiftFrac: 0.054,
        sideLoftFrac: 0.044,
        backLoftFrac: 0.070,
        partPhi: 0.0,
        partDepth: 0.008,
        strandFreq: 30,
        strandDepthFrac: 0.007,
      }));
      addLongHairCascade({ dropYFrac: -1.28, widthScale: 0.94, waveBoost: 0.003, hemPoint: 0.06, frontStrands: 1, frontDropRatio: 0.62 });
    } else if (activeHairStyle === "toddler_curls") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.222,
        templeSweep: 0.082,
        napeYFrac: -0.30,
        crownLiftFrac: 0.064,
        sideLoftFrac: 0.042,
        backLoftFrac: 0.054,
        partPhi: 0.0,
        partDepth: 0.002,
        strandFreq: 18,
        strandDepthFrac: 0.013,
      }));
    } else if (activeHairStyle === "varsity_crop") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.258,
        templeSweep: 0.068,
        napeYFrac: -0.24,
        crownLiftFrac: 0.058,
        sideLoftFrac: 0.022,
        backLoftFrac: 0.032,
        partPhi: -0.26,
        partDepth: 0.008,
        strandFreq: 30,
        strandDepthFrac: 0.008,
      }));
    } else if (activeHairStyle === "side_sweep_jr") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.236,
        templeSweep: 0.080,
        napeYFrac: -0.28,
        crownLiftFrac: 0.054,
        sideLoftFrac: 0.030,
        backLoftFrac: 0.042,
        partPhi: 0.32,
        partDepth: 0.007,
        strandFreq: 24,
        strandDepthFrac: 0.009,
      }));
    } else if (activeHairStyle === "taper_quiff_jr") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.256,
        templeSweep: 0.068,
        napeYFrac: -0.24,
        crownLiftFrac: 0.066,
        sideLoftFrac: 0.020,
        backLoftFrac: 0.032,
        partPhi: -0.22,
        partDepth: 0.005,
        strandFreq: 30,
        strandDepthFrac: 0.008,
      }));
      addSculptedBun(0.118, [1.14, 0.46, 1.24], [0.02, 0.37, 0.09], 6);
    } else if (activeHairStyle === "classic_jr_wave") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.082,
        napeYFrac: -0.29,
        crownLiftFrac: 0.062,
        sideLoftFrac: 0.034,
        backLoftFrac: 0.048,
        partPhi: 0.16,
        partDepth: 0.006,
        strandFreq: 20,
        strandDepthFrac: 0.011,
      }));
    } else if (activeHairStyle === "soft_fringe") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.228,
        templeSweep: 0.068,
        napeYFrac: -0.28,
        crownLiftFrac: 0.048,
        sideLoftFrac: 0.030,
        backLoftFrac: 0.042,
        partPhi: 0.0,
        partDepth: 0.002,
        strandFreq: 28,
        strandDepthFrac: 0.006,
      }));
    } else if (activeHairStyle === "sport_crop") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.256,
        templeSweep: 0.068,
        napeYFrac: -0.24,
        crownLiftFrac: 0.056,
        sideLoftFrac: 0.020,
        backLoftFrac: 0.032,
        partPhi: -0.18,
        partDepth: 0.004,
        strandFreq: 34,
        strandDepthFrac: 0.0095,
      }));
    } else if (activeHairStyle === "youth_fade") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.258,
        templeSweep: 0.062,
        napeYFrac: -0.23,
        crownLiftFrac: 0.064,
        sideLoftFrac: 0.017,
        backLoftFrac: 0.026,
        partPhi: 0.26,
        partDepth: 0.007,
        strandFreq: 32,
        strandDepthFrac: 0.008,
      }));
    } else if (activeHairStyle === "teen_wave") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.242,
        templeSweep: 0.084,
        napeYFrac: -0.28,
        crownLiftFrac: 0.058,
        sideLoftFrac: 0.032,
        backLoftFrac: 0.046,
        partPhi: 0.22,
        partDepth: 0.007,
        strandFreq: 22,
        strandDepthFrac: 0.0095,
      }));
    } else if (activeHairStyle === "athletic_cut") {
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.254,
        templeSweep: 0.072,
        napeYFrac: -0.25,
        crownLiftFrac: 0.050,
        sideLoftFrac: 0.022,
        backLoftFrac: 0.034,
        partPhi: -0.32,
        partDepth: 0.006,
        strandFreq: 34,
        strandDepthFrac: 0.007,
      }));
    } else {
      // "boys_crop" — Classic M baseline
      addHairMesh(buildParametricHairShell({
        frontYFrac: 0.248,
        templeSweep: 0.072,
        napeYFrac: -0.26,
        crownLiftFrac: 0.046,
        sideLoftFrac: 0.025,
        backLoftFrac: 0.038,
        partPhi: -0.24,
        partDepth: 0.006,
        strandFreq: 30,
        strandDepthFrac: 0.0068,
      }));
    }
  }

  // =========================================================================
  // SCULPTED 3D HEADWEAR ENGINE (Women's/Girls' Hijabs & Men's/Boys' Hats,
  // Ghutra/Shemagh & Iqal, Shawls, Fedora, Baseball Cap, Beanie, Beret)
  // =========================================================================
  if (hasHeadwear) {
    const hwGroup = new THREE.Group();
    hwGroup.name = "headwearGroup";
    headBone.add(hwGroup);

    const hwHex = hexToInt(
      styleOptions?.headwearColor != null ? styleOptions.headwearColor : headwearSpec.defaultColor,
      0xf3ece4
    );
    const hwColor = new THREE.Color(hwHex);

    const createHeadwearFabricTexture = (fabricSpec) => {
      if (typeof document === "undefined") return null;
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#e2e2e2";
      ctx.fillRect(0, 0, 128, 128);

      if (fabricSpec.id === "silk") {
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        for (let i = -128; i < 256; i += 4) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + 64, 128);
          ctx.stroke();
        }
      } else if (fabricSpec.id === "chiffon") {
        ctx.strokeStyle = "rgba(180,180,180,0.34)";
        ctx.lineWidth = 0.75;
        for (let p = 0; p < 128; p += 3) {
          ctx.beginPath();
          ctx.moveTo(p, 0);
          ctx.lineTo(p, 128);
          ctx.moveTo(0, p);
          ctx.lineTo(128, p);
          ctx.stroke();
        }
      } else if (fabricSpec.id === "jersey") {
        ctx.strokeStyle = "rgba(170,170,170,0.35)";
        ctx.lineWidth = 1.1;
        for (let x = 0; x < 128; x += 3) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, 128);
          ctx.stroke();
        }
      } else {
        // Matte crepe pebbly grain
        for (let y = 0; y < 128; y += 2) {
          for (let x = 0; x < 128; x += 2) {
            const n = ((x * 73 + y * 139 + (x * y)) % 29) / 29;
            const g = Math.round(198 + n * 44);
            ctx.fillStyle = `rgb(${g},${g},${g})`;
            ctx.fillRect(x, y, 2, 2);
          }
        }
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3, 3);
      return tex;
    };

    const clothFabricTex = headwearSpec.isHijab ? createHeadwearFabricTexture(hwFabricSpec) : null;

    const makeClothMat = (colHex, optsMat = {}) => {
      const col = new THREE.Color(colHex);
      const useFab = optsMat.applyFabric !== false && headwearSpec.isHijab;
      const bumpMap = optsMat.bumpMap !== undefined ? optsMat.bumpMap : (useFab ? clothFabricTex : null);
      const roughness = optsMat.roughness ?? (useFab ? hwFabricSpec.roughness : 0.72);
      const sheen = optsMat.sheen ?? (useFab ? hwFabricSpec.sheen : 0.45);
      const sheenRoughness = optsMat.sheenRoughness ?? (useFab ? hwFabricSpec.sheenRoughness : 0.62);
      const shininess = optsMat.shininess ?? (useFab ? hwFabricSpec.shininess : 18);
      if (lowPower) {
        return new THREE.MeshPhongMaterial({
          color: optsMat.vertexColors ? 0xffffff : col,
          map: optsMat.map || null,
          vertexColors: Boolean(optsMat.vertexColors),
          shininess,
          transparent: Boolean(optsMat.transparent),
          opacity: optsMat.opacity ?? 1.0,
          depthWrite: optsMat.depthWrite ?? true,
          side: THREE.DoubleSide,
        });
      }
      const luma = 0.299 * col.r + 0.587 * col.g + 0.114 * col.b;
      const sheenLift = 0.08 + 0.14 * luma;
      return new THREE.MeshPhysicalMaterial({
        color: optsMat.vertexColors ? 0xffffff : col,
        map: optsMat.map || null,
        bumpMap: bumpMap || null,
        bumpScale: bumpMap ? (optsMat.bumpScale ?? headH * 0.0045 * hwFabricSpec.weaveStrength) : 0,
        vertexColors: Boolean(optsMat.vertexColors),
        roughness,
        metalness: optsMat.metalness ?? 0.0,
        sheen,
        sheenRoughness,
        sheenColor: col.clone().lerp(new THREE.Color(0xffffff), sheenLift),
        transparent: Boolean(optsMat.transparent),
        opacity: optsMat.opacity ?? 1.0,
        depthWrite: optsMat.depthWrite ?? true,
        side: THREE.DoubleSide,
      });
    };

    const addHwMesh = (mesh) => {
      mesh.userData.part = "headwear";
      mesh.castShadow = !mesh.material?.transparent;
      mesh.receiveShadow = true;
      hwGroup.add(mesh);
      return mesh;
    };

    const skullSurfPoint = (ux, uy, uz, clearanceFrac = 0.022) => {
      const len = Math.hypot(ux, uy, uz) || 1;
      const nx = ux / len, ny = uy / len, nz = uz / len;
      const rAna = headH * 0.416 * Math.hypot(nx * headWidthScale, ny * 1.18, nz * headDepthScale);
      const rSample = skullRadiusAlongDir(nx, ny, nz);
      const r = Math.max(rSample, rAna) + headH * clearanceFrac;
      return [nx * r, ny * r, nz * r];
    };

    // Contoured hijab / scarf cranial hood that wraps the skull cleanly and frames the face oval
    const buildHijabHood = ({
      frontYFrac = 0.215,
      cheekDrop = 0.32,
      napeYFrac = -0.52,
      archLift = 0.018,
      crownLoft = 0.036,
      sideLoft = 0.044,
      backLoft = 0.068,
      backBunBoost = 0.14,
      pleatAmp = 0.010,
      baseClearanceFrac = 0.024,
      mat = null,
    }) => {
      const U_SEGS = 76, V_SEGS = 24;
      const pos = [], uvs = [], idx = [];
      const pleatScale = headwearSpec.isHijab ? hwFabricSpec.pleatScale : 1.0;
      for (let iv = 0; iv <= V_SEGS; iv++) {
        const v = iv / V_SEGS;
        for (let iu = 0; iu <= U_SEGS; iu++) {
          const phi = -Math.PI + (iu / U_SEGS) * 2 * Math.PI;
          const sinP = Math.sin(phi), cosP = Math.cos(phi);
          const faceW = smoothstep(-0.34, 0.38, cosP);
          // Cheek framing wraps neatly inward at temples & lateral jawline while leaving eyes/nose/mouth clear
          const templeWrap = cheekDrop * Math.pow(clamp(Math.abs(phi) / 1.18, 0, 1), 1.55);
          const frontY = headH * (frontYFrac + archLift * Math.max(0, cosP) * Math.exp(-phi * phi * 1.8) - templeWrap);
          const backY = headH * napeYFrac;
          const yEdge = backY * (1 - faceW) + frontY * faceW;

          const thetaEdge = Math.asin(clamp(yEdge / (headH * 0.56), -0.94, 0.94));
          const theta = thetaEdge * (1 - v) + (Math.PI * 0.5) * v;
          const cosT = Math.cos(theta), sinT = Math.sin(theta);
          const dx = cosT * sinP * headWidthScale;
          const dy = sinT;
          const dz = cosT * cosP * headDepthScale - 0.018 * (1 - v);
          const dLen = Math.hypot(dx, dy, dz) || 1;
          const ux = dx / dLen, uy = dy / dLen, uz = dz / dLen;
          const rAna = headH * 0.416 * Math.hypot(cosT * sinP * headWidthScale, sinT * 1.18, cosT * cosP * headDepthScale);
          const rBase = Math.max(skullRadiusAlongDir(ux, uy, uz), rAna);

          const fold = pleatAmp * pleatScale * Math.sin(phi * 11 + v * 3.5) * smoothstep(0.06, 0.4, v);
          const bunBump = backBunBoost * Math.max(0, -uz) * smoothstep(-0.25, 0.20, uy) * (1 - smoothstep(0.42, 0.85, uy)) * Math.exp(-sinP * sinP * 2.2);
          const arch = archLift * Math.max(0, cosP) * (1 - smoothstep(0.0, 0.45, v)) * Math.exp(-phi * phi * 2.4);
          const loft = headH * (
            baseClearanceFrac
            + smoothstep(0.0, 0.25, v) * (crownLoft * Math.max(0, uy) + sideLoft * Math.abs(ux) + backLoft * Math.max(0, -uz) + bunBump)
            + arch
            + fold
          );
          const rFin = rBase + loft;
          pos.push(ux * rFin, uy * rFin, uz * rFin);
          uvs.push((iu / U_SEGS) * 2.0, v * 2.0);
        }
      }
      const stride = U_SEGS + 1;
      for (let iv = 0; iv < V_SEGS; iv++) {
        for (let iu = 0; iu < U_SEGS; iu++) {
          const a = iv * stride + iu, b = a + 1, c = (iv + 1) * stride + iu, d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return addHwMesh(new THREE.Mesh(g, mat));
    };

    const getHijabDrapeTargets = ({
      stdFront = yChest + headH * 0.14,
      longFront = yUnderBust - headH * 0.14,
      extraFront = yWaist - headH * 0.22,
      stdBack = yChest + headH * 0.08,
      longBack = yUnderBust - headH * 0.22,
      extraBack = lerp(yWaist, yHip, 0.42),
    } = {}) => {
      if (hwLengthSpec.id === "extra_long") return { frontY: extraFront, backY: extraBack };
      if (hwLengthSpec.id === "long") return { frontY: longFront, backY: longBack };
      return { frontY: stdFront, backY: stdBack };
    };

    const buildContouredUndercap = (underMat, optsCap = {}) => buildHijabHood({
      frontYFrac: optsCap.frontYFrac ?? 0.270,
      cheekDrop: Math.min(0.02, optsCap.cheekDrop ?? 0.015),
      napeYFrac: optsCap.napeYFrac ?? -0.16,
      archLift: 0.004,
      crownLoft: 0.008,
      sideLoft: 0.004,
      backLoft: 0.014,
      backBunBoost: optsCap.backBunBoost ?? 0.06,
      pleatAmp: 0.001,
      baseClearanceFrac: 0.005,
      mat: underMat,
    });

    // Torso- and shoulder-clearing modest cape/drape builder supporting standard, long, and extra-long Islamic silhouettes
    const buildLongIslamicCapeDrape = ({
      topFrontYFrac = -0.47,
      topSideYFrac = -0.34,
      topBackYFrac = -0.38,
      targetFrontY = null,
      targetBackY = null,
      topRxFrac = 0.26,
      topRzFrac = 0.26,
      flareXFrac = 1.02,
      flareZFrontFrac = 0.56,
      flareZBackFrac = 0.52,
      pleatAmpFrac = 0.014,
      shoulderEaseFrac = 0.040,
      bustEaseFrac = 0.075,
      hemScoopFrac = 0.12,
      sideHemLiftFrac = 0.0,
      isFullCape = false,
      phiStart = -Math.PI,
      phiEnd = Math.PI,
      mat = null,
    }) => {
      const autoTargets = getHijabDrapeTargets();
      const finFrontY = targetFrontY != null ? targetFrontY : autoTargets.frontY;
      const finBackY = targetBackY != null ? targetBackY : autoTargets.backY;
      const isFullRing = Math.abs((phiEnd - phiStart) - Math.PI * 2) < 0.02;
      const U = isFullRing ? 72 : 40;
      const V = 28;
      const pos = [], uvs = [], idx = [];
      const pleatAmp = pleatAmpFrac * hwFabricSpec.pleatScale;
      const maxRadByU = new Float32Array(U + 1);
      for (let iv = 0; iv <= V; iv++) {
        const v = iv / V;
        const fEase = Math.pow(v, 0.92);
        for (let iu = 0; iu <= U; iu++) {
          const u = iu / U;
          const phi = lerp(phiStart, phiEnd, u);
          const sinP = Math.sin(phi), cosP = Math.cos(phi);
          const frontW = smoothstep(-0.38, 0.58, cosP);
          const sideW = Math.abs(sinP);
          const yTop = headH * (lerp(topBackYFrac, topFrontYFrac, frontW) + sideW * (topSideYFrac - topBackYFrac) * 0.45);
          const archHem = -headH * hemScoopFrac * (cosP * cosP);
          const sideLift = headH * sideHemLiftFrac * (sideW * sideW);
          const yBot = lerp(finBackY, finFrontY, frontW) + archHem + sideLift;
          let y = lerp(yTop, yBot, v);

          const rxBase = headH * lerp(topRxFrac, flareXFrac, fEase);
          const rzBase = headH * lerp(topRzFrac, cosP >= 0 ? flareZFrontFrac : flareZBackFrac, fEase);
          let ex = sinP * rxBase;
          let ez = cosP * rzBase - headH * lerp(0.015, -0.020 * frontW, v);

          // Gentle shoulder-top clearance so cape glides naturally over trapezius without jutting horizontally past deltoids
          if (Math.abs(ex) > defNeckR * 1.15 && y > yShoulder - headH * 0.10 && v < 0.75) {
            const shTop = sampleShoulderTopY(ex) + headH * 0.025;
            const shBlend = smoothstep(0.12, 0.42, v) * (1 - smoothstep(0.45, 0.75, v));
            y = Math.max(y, lerp(y, shTop, shBlend));
          }

          const baseRad = Math.hypot(ex, ez) || 1e-4;
          const phiBody = Math.atan2(ex, ez);
          const torsoR = sampleTorsoClearance(y, phiBody, false);
          const fullR = sampleTorsoClearance(y, phiBody, true);
          let minR;
          if (isFullCape) {
            const armBandW = smoothstep(0.28, 0.82, sideW)
              * smoothstep(yShoulder + headH * 0.28, yShoulder - headH * 0.02, y);
            const bodyClearR = lerp(torsoR, fullR, armBandW);
            const ease = headH * (0.048 + lerp(shoulderEaseFrac, bustEaseFrac, smoothstep(0.08, 0.75, v)));
            minR = bodyClearR + ease;
          } else {
            const armBandW = smoothstep(0.45, 0.92, sideW)
              * smoothstep(yShoulder + headH * 0.24, yShoulder - headH * 0.02, y)
              * (1 - smoothstep(yShoulder - headH * 0.16, yShoulder - headH * 0.46, y));
            const bodyClearR = lerp(torsoR, fullR, armBandW * 0.58);
            const ease = headH * (0.024 + lerp(shoulderEaseFrac, bustEaseFrac, smoothstep(0.10, 0.78, v)));
            minR = bodyClearR + ease;
          }
          if (baseRad < minR) {
            const s = minR / baseRad;
            ex *= s;
            ez *= s;
          }
          if (isFullCape && v >= 0.14) {
            const curOutR = Math.hypot(ex, ez) || 1e-4;
            const targetMonoR = Math.max(curOutR, maxRadByU[iu] * (1 + 0.015 / V));
            if (targetMonoR > curOutR) {
              const sm = targetMonoR / curOutR;
              ex *= sm;
              ez *= sm;
            }
            maxRadByU[iu] = Math.max(maxRadByU[iu], targetMonoR);
          } else if (isFullCape) {
            maxRadByU[iu] = Math.max(maxRadByU[iu], Math.hypot(ex, ez));
          }
          if (sideHemLiftFrac > 0 && Math.abs(ex) > defShoulderHalf * 1.08) {
            const capX = Math.sign(ex) * lerp(Math.abs(ex), defShoulderHalf * 1.08, 0.72);
            ex = capX;
          }

          const fold = pleatAmp * headH * (
            Math.sin(phi * 11 + v * 2.2) + 0.35 * Math.cos(phi * 21 - v * 3.1)
          ) * smoothstep(0.12, 0.90, v);
          const outRad = Math.hypot(ex, ez) || 1e-4;
          const x = ex + (ex / outRad) * fold;
          const z = ez + (ez / outRad) * fold;
          pos.push(x, y, z);
          uvs.push(u * 3.0, v * 3.0);
        }
      }
      const stride = U + 1;
      for (let iv = 0; iv < V; iv++) {
        for (let iu = 0; iu < U; iu++) {
          const a = iv * stride + iu, b = a + 1, c = (iv + 1) * stride + iu, d = c + 1;
          idx.push(a, c, d, a, d, b);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const capeMesh = new THREE.Mesh(g, mat);
      capeMesh.userData.isCapeDrape = true;
      capeMesh.userData.isFullCape = Boolean(isFullCape);
      capeMesh.userData.capeGrid = { U, V };
      g.userData.baseCapePos = new Float32Array(pos);
      return addHwMesh(capeMesh);
    };

    // Contoured neck-wrap + draped cape helper (preserving short/sport proportions while upgrading long hijabs & khimars)
    const buildNeckAndShoulderDrape = ({
      topFrontYFrac = -0.47,
      topSideYFrac = -0.34,
      topBackYFrac = -0.38,
      bottomFrontYFrac = -1.28,
      bottomBackYFrac = -1.20,
      topRxFrac = 0.25,
      topRzFrac = 0.26,
      flareXFrac = 0.88,
      flareZFrontFrac = 0.48,
      flareZBackFrac = 0.44,
      pleatAmpFrac = 0.013,
      sideHemLiftFrac = 0.24,
      hemScoopFrac = 0.18,
      mat = null,
    }) => {
      const targetFrontY = headH * bottomFrontYFrac * hwLengthSpec.dropScale;
      const targetBackY = headH * bottomBackYFrac * hwLengthSpec.dropScale;
      return buildLongIslamicCapeDrape({
        topFrontYFrac,
        topSideYFrac,
        topBackYFrac,
        targetFrontY: Math.min(headH * bottomFrontYFrac, targetFrontY),
        targetBackY: Math.min(headH * bottomBackYFrac, targetBackY),
        topRxFrac,
        topRzFrac,
        flareXFrac,
        flareZFrontFrac,
        flareZBackFrac,
        pleatAmpFrac,
        shoulderEaseFrac: 0.036,
        bustEaseFrac: 0.064,
        hemScoopFrac,
        sideHemLiftFrac,
        mat,
      });
    };

    const addCrossedShoulderScarf = (mat, asymSide = 1, bottomYFrac = -1.24) => {
      const scaledBottomY = headH * bottomYFrac * Math.max(0.92, hwLengthSpec.dropScale);
      const pts = [
        new THREE.Vector3(-asymSide * headH * 0.22, -headH * 0.58, headH * 0.28),
        new THREE.Vector3(0, -headH * 0.88, headH * 0.46),
        new THREE.Vector3(asymSide * headH * 0.34, -headH * 0.96, headH * 0.34),
        new THREE.Vector3(asymSide * headH * 0.44, lerp(-headH * 0.96, scaledBottomY, 0.48), -headH * 0.18),
        new THREE.Vector3(asymSide * headH * 0.28, scaledBottomY, -headH * 0.45),
      ];
      const curve = new THREE.CatmullRomCurve3(pts);
      const U = 36, W = 7;
      const pos = [], uvs = [], idx = [];
      const upRef = new THREE.Vector3(0, 1, 0);

      for (let iu = 0; iu <= U; iu++) {
        const u = iu / U;
        const cPt = curve.getPoint(u);
        const tangent = curve.getTangent(u).normalize();
        let sideDir = new THREE.Vector3().crossVectors(tangent, upRef);
        if (sideDir.lengthSq() < 1e-4) sideDir.set(0, 0, 1);
        sideDir.normalize();
        const normOut = new THREE.Vector3(cPt.x, 0, cPt.z);
        if (normOut.lengthSq() < 1e-4) normOut.set(0, 0, 1);
        normOut.normalize();
        // Blend ribbon width orientation smoothly from vertical bib over front chest to flat over shoulder top
        const widthDir = sideDir.clone().lerp(upRef, 0.52 * (1 - Math.abs(tangent.y))).normalize();
        const halfWidth = headH * (0.095 + 0.025 * Math.sin(Math.PI * u));

        for (let iw = 0; iw <= W; iw++) {
          const w = (iw / W) * 2 - 1; // -1..+1 across strap width
          const pleatArch = headH * 0.011 * (1 - w * w) + headH * 0.004 * Math.sin(w * Math.PI * 2 + u * 5.0);
          let vx = cPt.x + widthDir.x * w * halfWidth + normOut.x * pleatArch;
          let vy = cPt.y + widthDir.y * w * halfWidth + normOut.y * pleatArch;
          let vz = cPt.z + widthDir.z * w * halfWidth + normOut.z * pleatArch;
          // Keep ribbon cleanly below chin/mouth and inside outer shoulder boundary
          vy = Math.min(vy, -headH * 0.48);
          if (Math.abs(vx) > defShoulderHalf * 1.02) {
            vx = Math.sign(vx) * defShoulderHalf * 1.02;
          }
          const rad = Math.hypot(vx, vz) || 1e-4;
          const minR = sampleTorsoClearance(vy, Math.atan2(vx, vz), false) + headH * 0.098;
          if (rad < minR) {
            const s = minR / rad;
            vx *= s;
            vz *= s;
          }
          if (Math.abs(vx) > defShoulderHalf * 1.04) {
            vx = Math.sign(vx) * defShoulderHalf * 1.04;
            const needZ = Math.sqrt(Math.max(0, minR * minR - vx * vx));
            if (Math.abs(vz) < needZ) vz = (vz >= 0 ? 1 : -1) * needZ;
          }
          pos.push(vx, vy, vz);
          uvs.push(u * 2.5, iw / W);
        }
      }
      const stride = W + 1;
      for (let iu = 0; iu < U; iu++) {
        for (let iw = 0; iw < W; iw++) {
          const a = iu * stride + iw, b = a + 1, c = (iu + 1) * stride + iw, d = c + 1;
          idx.push(a, c, d, a, d, b);
        }
      }
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      rGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      rGeo.setIndex(idx);
      rGeo.computeVertexNormals();
      return addHwMesh(new THREE.Mesh(rGeo, mat));
    };

    const buildContouredBrowBand = (bandMat, { topYFrac = 0.228, botYFrac = 0.118, addRearTies = true } = {}) => {
      const U = 52, V = 6;
      const pos = [], uvs = [], idx = [];
      for (let iv = 0; iv <= V; iv++) {
        const v = iv / V;
        for (let iu = 0; iu <= U; iu++) {
          const u = iu / U;
          const phi = -Math.PI + u * 2 * Math.PI;
          const sinP = Math.sin(phi), cosP = Math.cos(phi);
          const faceW = smoothstep(-0.2, 0.65, cosP);
          const bandBot = lerp(0.02, botYFrac, faceW) * headH;
          const bandTop = lerp(0.10, topYFrac, faceW) * headH;
          const y = lerp(bandBot, bandTop, v);
          const theta = Math.asin(clamp(y / (headH * 0.56), -0.88, 0.88));
          const cosT = Math.cos(theta), sinT = Math.sin(theta);
          const pt = skullSurfPoint(cosT * sinP * headWidthScale, sinT, cosT * cosP * headDepthScale, 0.044);
          pos.push(pt[0], pt[1], pt[2]);
          uvs.push(u * 3.0, v * 0.6);
        }
      }
      const stride = U + 1;
      for (let iv = 0; iv < V; iv++) {
        for (let iu = 0; iu < U; iu++) {
          const a = iv * stride + iu, b = a + 1, c = (iv + 1) * stride + iu, d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      addHwMesh(new THREE.Mesh(g, bandMat));

      if (addRearTies) {
        // Neat rear tie knot + flowing back ribbons
        const knot = new THREE.Mesh(new THREE.SphereGeometry(headH * 0.042, 12, 10), bandMat);
        knot.scale.set(1.25, 0.85, 0.72);
        knot.position.set(0, headH * 0.055, -headH * 0.475);
        addHwMesh(knot);
        [-1, 1].forEach((s) => {
          const ribCurve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(s * headH * 0.025, headH * 0.05, -headH * 0.48),
            new THREE.Vector3(s * headH * 0.06, -headH * 0.28, -headH * 0.54),
            new THREE.Vector3(s * headH * 0.08, -headH * 0.64, -headH * 0.52),
          ]);
          const ribGeo = new THREE.TubeGeometry(ribCurve, 14, headH * 0.022, 8, false);
          ribGeo.scale(1.4, 1.0, 0.35);
          addHwMesh(new THREE.Mesh(ribGeo, bandMat));
        });
      }
    };

    const buildNiqabAssembly = ({
      mat,
      underMat,
      veilBottomTargetY = null,
      capeFrontY = null,
      capeBackY = null,
      backLayers = 1,
      eyeScreen = false,
      isHalfNiqab = false,
    }) => {
      const targets = getHijabDrapeTargets({
        stdFront: yChest - headH * 0.06,
        longFront: yUnderBust - headH * 0.18,
        extraFront: yWaist - headH * 0.24,
        stdBack: yChest - headH * 0.14,
        longBack: yUnderBust - headH * 0.26,
        extraBack: lerp(yWaist, yHip, 0.48),
      });
      const finCapeFrontY = capeFrontY != null ? capeFrontY : targets.frontY;
      const finCapeBackY = capeBackY != null ? capeBackY : targets.backY;
      const finVeilY = veilBottomTargetY != null
        ? veilBottomTargetY
        : lerp(yChest + headH * 0.08, finCapeFrontY + headH * 0.06, 0.82);

      // 1. Snug inner undercap + outer contoured hijab/khimar hood
      buildContouredUndercap(underMat, { frontYFrac: 0.242, cheekDrop: 0.14 });
      buildHijabHood({
        frontYFrac: isHalfNiqab ? 0.195 : 0.198,
        cheekDrop: 0.50,
        napeYFrac: -0.66,
        archLift: 0.015,
        crownLoft: 0.040,
        sideLoft: 0.056,
        backLoft: 0.082,
        backBunBoost: 0.13,
        pleatAmp: 0.010,
        mat,
      });

      // 2. Full torso-clearing Islamic cape drape
      buildLongIslamicCapeDrape({
        topFrontYFrac: -0.34,
        topSideYFrac: -0.18,
        topBackYFrac: -0.28,
        targetFrontY: finCapeFrontY,
        targetBackY: finCapeBackY,
        topRxFrac: 0.38,
        topRzFrac: 0.39,
        flareXFrac: isHalfNiqab ? 1.24 : 1.18,
        flareZFrontFrac: 0.72,
        flareZBackFrac: 0.68,
        pleatAmpFrac: 0.016,
        shoulderEaseFrac: 0.085,
        bustEaseFrac: 0.165,
        hemScoopFrac: isHalfNiqab ? 0.14 : 0.11,
        isFullCape: true,
        mat,
      });

      // 3. Optional cascading second back veil layer (2-Layer Gulf Niqab)
      if (backLayers >= 2) {
        const backTierMat = makeClothMat(hwColor, {
          roughness: Math.min(0.90, (hwFabricSpec.roughness ?? 0.78) + 0.04),
          sheen: Math.max(0.18, (hwFabricSpec.sheen ?? 0.28) * 0.9),
        });
        buildLongIslamicCapeDrape({
          topFrontYFrac: -0.26,
          topSideYFrac: -0.16,
          topBackYFrac: -0.22,
          targetFrontY: finCapeBackY * 0.72,
          targetBackY: lerp(-headH * 0.55, finCapeBackY, 0.74),
          topRxFrac: 0.40,
          topRzFrac: 0.41,
          flareXFrac: 1.16,
          flareZBackFrac: 0.72,
          pleatAmpFrac: 0.020,
          shoulderEaseFrac: 0.115,
          bustEaseFrac: 0.180,
          hemScoopFrac: 0.15,
          isFullCape: true,
          phiStart: Math.PI * 0.42,
          phiEnd: Math.PI * 1.58,
          mat: backTierMat,
        });
      }

      // 4. Forehead brow tie-band framing crisp eye aperture (skipped for khimar + half-niqab)
      const eyAnchor = headH * (kid ? 0.014 : 0.036);
      if (!isHalfNiqab) {
        buildContouredBrowBand(mat, {
          topYFrac: 0.222,
          botYFrac: kid ? 0.088 : 0.108,
          addRearTies: true,
        });
      }

      // 5. Anatomical infraorbital nasal-bridge & long chest facial veil wrapping into side cheekbones
      const U = 44, V = 28;
      const pos = [], uvs = [], idx = [];
      const topCenterY = eyAnchor - headH * (kid ? 0.034 : 0.030);
      const veilMaxRByU = new Float32Array(U + 1);
      for (let iv = 0; iv <= V; iv++) {
        const v = iv / V;
        for (let iu = 0; iu <= U; iu++) {
          const u = iu / U;
          const phi = -1.42 + u * 2.84;
          const cosP = Math.cos(phi), sinP = Math.sin(phi);
          const sideWrap = smoothstep(0.60, 1.42, Math.abs(phi));
          const cheekLift = headH * (0.016 * Math.pow(Math.abs(phi) / 1.42, 1.4) + 0.030 * sideWrap);
          const yTop = topCenterY + cheekLift;
          const localBotY = lerp(finVeilY, Math.max(finVeilY, yShoulder - headH * 0.18), sideWrap * 0.75);
          const hemDrop = -headH * 0.075 * Math.pow(Math.max(0, cosP), 1.5) * smoothstep(0.55, 1.0, v);
          const y = lerp(yTop, localBotY, v) + hemDrop;

          // Contoured nose-bridge & cheek wrap -> monotonic chest veil below chin
          const noseArc = v < 0.34 ? (1 - v / 0.34) * headH * 0.016 * Math.exp(-phi * phi * 5.0) : 0;
          const radHead = headH * (lerp(0.395, 0.465, smoothstep(0.0, 0.38, v)) + 0.018 * Math.max(0, cosP));
          const widthScale = lerp(0.96, 1.08, smoothstep(0.25, 1.0, v));
          let x = sinP * radHead * widthScale;
          let z = cosP * radHead + headH * lerp(0.018, 0.055, smoothstep(0.0, 0.42, v)) * Math.max(0, cosP) + noseArc;

          if (v > 0.22) {
            const bodyClear = sampleTorsoClearance(y, Math.atan2(x, z), false);
            const apronEase = headH * (0.095 + 0.095 * smoothstep(0.24, 0.88, v));
            const minR = bodyClear + apronEase;
            const curR = Math.hypot(x, z) || 1e-4;
            if (curR < minR) {
              const s = minR / curR;
              x *= s;
              z *= s;
            }
          }
          if (v >= 0.25) {
            const curR = Math.hypot(x, z) || 1e-4;
            const monoR = Math.max(curR, veilMaxRByU[iu]);
            if (monoR > curR) {
              const sm = monoR / curR;
              x *= sm;
              z *= sm;
            }
            veilMaxRByU[iu] = monoR;
          } else {
            veilMaxRByU[iu] = Math.max(veilMaxRByU[iu], Math.hypot(x, z));
          }
          const veilPleat = headH * 0.010 * hwFabricSpec.pleatScale * Math.sin(phi * 9 + v * 1.6) * smoothstep(0.25, 0.92, v);
          z += veilPleat * Math.max(0.2, cosP);
          pos.push(x, y, z);
          uvs.push(u * 2.0, v * 2.5);
        }
      }
      const stride = U + 1;
      for (let iv = 0; iv < V; iv++) {
        for (let iu = 0; iu < U; iu++) {
          const a = iv * stride + iu, b = a + 1, c = (iv + 1) * stride + iu, d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
      const veilGeo = new THREE.BufferGeometry();
      veilGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      veilGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      veilGeo.setIndex(idx);
      veilGeo.computeVertexNormals();
      const veilMesh = new THREE.Mesh(veilGeo, mat);
      veilMesh.userData.isCapeDrape = true;
      veilMesh.userData.isNiqabVeil = true;
      veilMesh.userData.isFullCape = true;
      veilMesh.userData.capeGrid = { U, V };
      veilGeo.userData.baseCapePos = new Float32Array(pos);
      addHwMesh(veilMesh);

      // 6. Optional Semi-Sheer Upper Eye Screen / Ghashwa overlay
      if (eyeScreen) {
        const ghashwaMat = makeClothMat(hwHex, {
          roughness: 0.56,
          sheen: 0.42,
          transparent: true,
          opacity: 0.44,
          depthWrite: false,
        });
        const gU = 28, gV = 12;
        const gPos = [], gUv = [], gIdx = [];
        for (let iv = 0; iv <= gV; iv++) {
          const v = iv / gV;
          const y = lerp(headH * 0.165, headH * -0.34, v);
          for (let iu = 0; iu <= gU; iu++) {
            const u = iu / gU;
            const phi = -0.84 + u * 1.68;
            const rad = headH * lerp(0.415, 0.475, v);
            const pleat = headH * 0.006 * Math.sin(phi * 14 + v * 2.0) * smoothstep(0.15, 0.9, v);
            gPos.push(
              Math.sin(phi) * rad * 0.90,
              y - headH * 0.025 * Math.cos(phi * 1.2) * v,
              Math.cos(phi) * rad + headH * (0.058 + 0.030 * v) + pleat
            );
            gUv.push(u * 2.0, v * 1.2);
          }
        }
        const gStride = gU + 1;
        for (let iv = 0; iv < gV; iv++) {
          for (let iu = 0; iu < gU; iu++) {
            const a = iv * gStride + iu, b = a + 1, c = (iv + 1) * gStride + iu, d = c + 1;
            gIdx.push(a, b, d, a, d, c);
          }
        }
        const gGeo = new THREE.BufferGeometry();
        gGeo.setAttribute("position", new THREE.Float32BufferAttribute(gPos, 3));
        gGeo.setAttribute("uv", new THREE.Float32BufferAttribute(gUv, 2));
        gGeo.setIndex(gIdx);
        gGeo.computeVertexNormals();
        const gMesh = new THREE.Mesh(gGeo, ghashwaMat);
        gMesh.name = "niqabEyeScreenMesh";
        gMesh.renderOrder = 2;
        addHwMesh(gMesh);
      }
    };

    const createShemaghPatternTexture = (accentHexInt, isDarkMode = false) => {
      if (typeof document === "undefined") return null;
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const accentCol = new THREE.Color(accentHexInt);
      const accentCss = "#" + accentCol.getHexString();
      const baseBg = isDarkMode ? "#e8eaee" : "#faf8f4";
      ctx.fillStyle = baseBg;
      ctx.fillRect(0, 0, 256, 256);

      // Authentic woven houndstooth / check geometric grid
      const step = 16;
      ctx.fillStyle = accentCss;
      for (let y = 0; y < 256; y += step) {
        for (let x = 0; x < 256; x += step) {
          if (((x / step) + (y / step)) % 2 === 0) {
            ctx.fillRect(x, y, step * 0.68, step * 0.28);
            ctx.fillRect(x, y, step * 0.28, step * 0.68);
            ctx.fillRect(x + step * 0.45, y + step * 0.45, step * 0.42, step * 0.42);
          } else {
            ctx.fillRect(x + 4, y + 4, step * 0.25, step * 0.25);
          }
        }
      }
      // Subtle woven border band along edges
      ctx.fillStyle = accentCss;
      ctx.fillRect(0, 232, 256, 12);
      ctx.fillRect(0, 248, 256, 4);

      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3, 3);
      if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const buildGulfHeadcloth = (mat, { patternColors = false, accentCol = null, dropBack = -0.96, widthFlare = 1.0 } = {}) => {
      const U = 64, V = 24;
      const pos = [], uvs = [], cols = [], idx = [];
      const baseWhite = new THREE.Color(0xfaf8f3);
      const patCol = accentCol ? new THREE.Color(accentCol) : hwColor;

      for (let iv = 0; iv <= V; iv++) {
        const v = iv / V; // 0 = crown top apex -> 1 = shoulder/back drape hem
        for (let iu = 0; iu <= U; iu++) {
          const u = iu / U;
          const phi = -Math.PI + u * 2 * Math.PI;
          const sinP = Math.sin(phi), cosP = Math.cos(phi);
          const isFrontFace = smoothstep(0.15, 0.72, cosP);

          if (v <= 0.48) {
            // Snug crown & brow peak curving backward over temples
            const vt = v / 0.48;
            const browPeakY = headH * 0.265;
            const backBaseY = -headH * 0.06;
            const rimY = lerp(backBaseY, browPeakY, smoothstep(-0.25, 0.55, cosP));
            const theta = lerp(Math.PI * 0.5, Math.asin(clamp(rimY / (headH * 0.52), -0.85, 0.85)), vt);
            const dx = Math.cos(theta) * sinP * headWidthScale;
            const dy = Math.sin(theta);
            const dz = Math.cos(theta) * cosP * headDepthScale;
            const pt = skullSurfPoint(dx, dy, dz, 0.022 + 0.018 * vt * Math.max(0, 0.3 - cosP));
            const frontBill = isFrontFace * smoothstep(0.65, 1.0, vt) * headH * 0.022;
            pos.push(pt[0], pt[1], pt[2] + frontBill);
          } else {
            // Draping cascade open over the face (|cosP| front split) and flowing over temples/shoulders/back
            const vd = (v - 0.48) / 0.52;
            const foldAngle = Math.sin(phi * 9 + vd * 1.4) * headH * 0.015 * smoothstep(0.1, 0.8, vd);
            // Push front-facing vertices cleanly outward behind cheekbones so face stays 100% open & unoccluded
            const safeSin = sinP === 0 ? 0.01 : sinP;
            const openXPush = isFrontFace * Math.sign(safeSin) * headH * lerp(0.14, 0.22, vd);
            const baseSpreadX = headH * lerp(0.41, 0.74 * widthFlare, Math.pow(vd, 0.9));
            const x = sinP * baseSpreadX + openXPush + foldAngle;
            const frontRimDrop = lerp(headH * 0.16, headH * (dropBack * 0.76), vd);
            const backHemDrop = lerp(-headH * 0.05, headH * dropBack, vd);
            const y = lerp(backHemDrop, frontRimDrop, smoothstep(0.1, 0.75, cosP));
            const zTop = lerp(-headH * 0.34, headH * 0.26, smoothstep(-0.4, 0.8, cosP));
            const zBot = cosP > 0 ? lerp(headH * 0.14, -headH * 0.06, vd) : -headH * (0.44 + 0.10 * vd);
            const z = lerp(zTop, zBot, vd) - foldAngle * 0.6;
            pos.push(x, y, z);
          }

          uvs.push(u * 2.0, v * 2.0);
          if (patternColors) {
            const checker = ((Math.floor(u * 24) + Math.floor(v * 20)) % 2 === 0);
            const c = checker ? patCol : baseWhite;
            cols.push(c.r, c.g, c.b);
          }
        }
      }
      const stride = U + 1;
      for (let iv = 0; iv < V; iv++) {
        for (let iu = 0; iu < U; iu++) {
          const a = iv * stride + iu, b = a + 1, c = (iv + 1) * stride + iu, d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      if (patternColors) g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return addHwMesh(new THREE.Mesh(g, mat));
    };

    const addIqalCoil = () => {
      const iqalMat = lowPower
        ? new THREE.MeshPhongMaterial({ color: 0x111216, shininess: 22 })
        : new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.72, metalness: 0.05 });
      const cordMat = lowPower
        ? new THREE.MeshPhongMaterial({ color: 0x1b1d22, shininess: 28 })
        : new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.55, metalness: 0.18 });

      [
        { y: headH * 0.305, r: headH * 0.402, tube: headH * 0.032 },
        { y: headH * 0.365, r: headH * 0.388, tube: headH * 0.030 },
      ].forEach((ringSpec) => {
        const ringGeo = new THREE.TorusGeometry(ringSpec.r, ringSpec.tube, 14, 48);
        const rp = ringGeo.attributes.position;
        for (let i = 0; i < rp.count; i++) {
          const vx = rp.getX(i), vy = rp.getY(i), vz = rp.getZ(i);
          const ang = Math.atan2(vy, vx);
          const braidWave = 1 + 0.045 * Math.sin(ang * 28);
          rp.setXYZ(i, vx * headWidthScale * 1.15 * braidWave, vy * headDepthScale * 1.08 * braidWave, vz);
        }
        ringGeo.computeVertexNormals();
        const mesh = new THREE.Mesh(ringGeo, iqalMat);
        mesh.position.set(0, ringSpec.y, -headH * 0.012);
        mesh.rotation.x = Math.PI * 0.485;
        addHwMesh(mesh);
      });

      // Twin trailing Iqal back cords
      [-1, 1].forEach((s) => {
        const cordCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(s * headH * 0.03, headH * 0.32, -headH * 0.39),
          new THREE.Vector3(s * headH * 0.05, headH * 0.05, -headH * 0.44),
          new THREE.Vector3(s * headH * 0.06, -headH * 0.34, -headH * 0.43),
        ]);
        const cordGeo = new THREE.TubeGeometry(cordCurve, 14, headH * 0.010, 8, false);
        addHwMesh(new THREE.Mesh(cordGeo, cordMat));
      });
    };

    const addInnerTaqiyahCap = (capHex = 0xf8f7f3) => {
      const capMat = makeClothMat(capHex, { roughness: 0.78, sheen: 0.15, applyFabric: false });
      buildHijabHood({
        frontYFrac: 0.255,
        cheekDrop: 0.06,
        napeYFrac: -0.14,
        archLift: 0.004,
        crownLoft: 0.015,
        sideLoft: 0.014,
        backLoft: 0.016,
        backBunBoost: 0.0,
        pleatAmp: 0.002,
        mat: capMat,
      });
    };

    // ---- Dispatch Headwear Builder ----
    if (headwearSpec.id === "hijab_classic") {
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.18, applyFabric: false });
      const hijabMat = makeClothMat(hwHex);
      buildContouredUndercap(underMat, { frontYFrac: 0.256, cheekDrop: 0.08, backBunBoost: 0.06 });
      buildHijabHood({ frontYFrac: 0.218, cheekDrop: 0.34, napeYFrac: -0.54, archLift: 0.020, crownLoft: 0.036, sideLoft: 0.044, backLoft: 0.065, backBunBoost: 0.15, pleatAmp: 0.010, mat: hijabMat });
      buildNeckAndShoulderDrape({ bottomFrontYFrac: -1.46, bottomBackYFrac: -1.28, flareXFrac: 0.92, flareZFrontFrac: 0.50, flareZBackFrac: 0.46, hemScoopFrac: 0.22, sideHemLiftFrac: 0.34, mat: hijabMat });
      addCrossedShoulderScarf(hijabMat, 1, -1.28);
    } else if (headwearSpec.id === "hijab_turkish") {
      const silkMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.78, sheen: 0.18, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.256, cheekDrop: 0.08, backBunBoost: 0.05 });
      buildHijabHood({ frontYFrac: 0.222, cheekDrop: 0.35, napeYFrac: -0.50, archLift: 0.044, crownLoft: 0.038, sideLoft: 0.042, backLoft: 0.062, backBunBoost: 0.16, pleatAmp: 0.007, mat: silkMat });
      buildNeckAndShoulderDrape({ topFrontYFrac: -0.46, bottomFrontYFrac: -1.32, bottomBackYFrac: -1.16, flareXFrac: 0.86, flareZFrontFrac: 0.48, flareZBackFrac: 0.44, sideHemLiftFrac: 0.22, mat: silkMat });
    } else if (headwearSpec.id === "hijab_turban") {
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.18, applyFabric: false });
      const turbanMat = makeClothMat(hwHex);
      buildContouredUndercap(underMat, { frontYFrac: 0.250, cheekDrop: 0.07, napeYFrac: -0.20, backBunBoost: 0.08 });
      buildHijabHood({ frontYFrac: 0.215, cheekDrop: 0.11, napeYFrac: -0.24, archLift: 0.014, crownLoft: 0.048, sideLoft: 0.046, backLoft: 0.072, backBunBoost: 0.18, pleatAmp: 0.016, mat: turbanMat });
      [-1, 1].forEach((s) => {
        const pleatGeo = new THREE.TorusGeometry(headH * 0.385, headH * 0.044, 12, 36, Math.PI * 1.12);
        const pleat = new THREE.Mesh(pleatGeo, turbanMat);
        pleat.position.set(s * headH * 0.025, headH * 0.19, headH * 0.025);
        pleat.rotation.set(Math.PI * 0.42, s * 0.28, s * 0.20);
        addHwMesh(pleat);
      });
    } else if (headwearSpec.id === "hijab_shayla") {
      const shaylaMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.256, cheekDrop: 0.08, backBunBoost: 0.05 });
      buildHijabHood({ frontYFrac: 0.220, cheekDrop: 0.24, napeYFrac: -0.62, archLift: 0.016, crownLoft: 0.036, sideLoft: 0.056, backLoft: 0.088, backBunBoost: 0.12, pleatAmp: 0.014, mat: shaylaMat });
      buildNeckAndShoulderDrape({ bottomFrontYFrac: -1.40, bottomBackYFrac: -1.34, flareXFrac: 0.95, flareZFrontFrac: 0.50, flareZBackFrac: 0.50, pleatAmpFrac: 0.016, sideHemLiftFrac: 0.22, mat: shaylaMat });
      addCrossedShoulderScarf(shaylaMat, -1, -1.36);
    } else if (headwearSpec.id === "hijab_khimar") {
      const khimarMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.236, cheekDrop: 0.12, backBunBoost: 0.06 });
      buildHijabHood({ frontYFrac: 0.205, cheekDrop: 0.35, napeYFrac: -0.58, archLift: 0.018, crownLoft: 0.038, sideLoft: 0.050, backLoft: 0.075, backBunBoost: 0.14, pleatAmp: 0.011, mat: khimarMat });
      const targets = getHijabDrapeTargets({
        stdFront: yChest,
        longFront: yUnderBust - headH * 0.12,
        extraFront: yWaist - headH * 0.16,
        stdBack: yChest - headH * 0.10,
        longBack: yUnderBust - headH * 0.22,
        extraBack: lerp(yWaist, yHip, 0.36),
      });
      buildLongIslamicCapeDrape({
        topFrontYFrac: -0.38,
        topSideYFrac: -0.22,
        topBackYFrac: -0.32,
        targetFrontY: targets.frontY,
        targetBackY: targets.backY,
        topRxFrac: 0.35,
        topRzFrac: 0.36,
        flareXFrac: 1.18,
        flareZFrontFrac: 0.68,
        flareZBackFrac: 0.64,
        pleatAmpFrac: 0.016,
        shoulderEaseFrac: 0.075,
        bustEaseFrac: 0.145,
        hemScoopFrac: 0.12,
        isFullCape: true,
        mat: khimarMat,
      });
    } else if (headwearSpec.id === "hijab_long_draped") {
      const hijabMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.16, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.244, cheekDrop: 0.14, backBunBoost: 0.07 });
      buildHijabHood({ frontYFrac: 0.214, cheekDrop: 0.34, napeYFrac: -0.60, archLift: 0.022, crownLoft: 0.040, sideLoft: 0.052, backLoft: 0.078, backBunBoost: 0.15, pleatAmp: 0.013, mat: hijabMat });
      buildLongIslamicCapeDrape({
        flareXFrac: 1.04,
        flareZFrontFrac: 0.64,
        flareZBackFrac: 0.60,
        pleatAmpFrac: 0.017,
        shoulderEaseFrac: 0.062,
        bustEaseFrac: 0.12,
        hemScoopFrac: 0.13,
        mat: hijabMat,
      });
      addCrossedShoulderScarf(hijabMat, 1, -1.52);
    } else if (headwearSpec.id === "hijab_long_khimar") {
      const khimarMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.236, cheekDrop: 0.13, backBunBoost: 0.06 });
      buildHijabHood({ frontYFrac: 0.200, cheekDrop: 0.36, napeYFrac: -0.62, archLift: 0.016, crownLoft: 0.040, sideLoft: 0.056, backLoft: 0.084, backBunBoost: 0.15, pleatAmp: 0.013, mat: khimarMat });
      const targets = getHijabDrapeTargets({
        stdFront: yUnderBust + headH * 0.06,
        longFront: yUnderBust - headH * 0.22,
        extraFront: yWaist - headH * 0.28,
        stdBack: yUnderBust - headH * 0.04,
        longBack: yWaist - headH * 0.06,
        extraBack: lerp(yWaist, yHip, 0.56),
      });
      buildLongIslamicCapeDrape({
        topFrontYFrac: -0.36,
        topSideYFrac: -0.20,
        topBackYFrac: -0.30,
        targetFrontY: targets.frontY,
        targetBackY: targets.backY,
        topRxFrac: 0.36,
        topRzFrac: 0.38,
        flareXFrac: 1.24,
        flareZFrontFrac: 0.74,
        flareZBackFrac: 0.70,
        pleatAmpFrac: 0.019,
        shoulderEaseFrac: 0.085,
        bustEaseFrac: 0.165,
        hemScoopFrac: 0.16,
        isFullCape: true,
        mat: khimarMat,
      });
    } else if (headwearSpec.id === "hijab_french_jilbab") {
      const jilbabMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.78, sheen: 0.18, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.240, cheekDrop: 0.12, backBunBoost: 0.05 });
      buildHijabHood({ frontYFrac: 0.208, cheekDrop: 0.35, napeYFrac: -0.64, archLift: 0.008, crownLoft: 0.038, sideLoft: 0.060, backLoft: 0.088, backBunBoost: 0.14, pleatAmp: 0.014, mat: jilbabMat });
      buildContouredBrowBand(jilbabMat, { topYFrac: 0.225, botYFrac: 0.145, addRearTies: true });
      const targets = getHijabDrapeTargets({
        stdFront: yUnderBust,
        longFront: yWaist - headH * 0.08,
        extraFront: lerp(yWaist, yHip, 0.35),
        stdBack: yUnderBust - headH * 0.08,
        longBack: yWaist - headH * 0.14,
        extraBack: lerp(yWaist, yHip, 0.58),
      });
      buildLongIslamicCapeDrape({
        topFrontYFrac: -0.34,
        topSideYFrac: -0.18,
        topBackYFrac: -0.28,
        targetFrontY: targets.frontY,
        targetBackY: targets.backY,
        topRxFrac: 0.38,
        topRzFrac: 0.39,
        flareXFrac: 1.28,
        flareZFrontFrac: 0.75,
        flareZBackFrac: 0.72,
        pleatAmpFrac: 0.020,
        shoulderEaseFrac: 0.090,
        bustEaseFrac: 0.175,
        hemScoopFrac: 0.15,
        isFullCape: true,
        mat: jilbabMat,
      });
    } else if (headwearSpec.id === "hijab_long_shayla") {
      const shaylaMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.246, cheekDrop: 0.11, backBunBoost: 0.06 });
      buildHijabHood({ frontYFrac: 0.218, cheekDrop: 0.26, napeYFrac: -0.64, archLift: 0.018, crownLoft: 0.040, sideLoft: 0.062, backLoft: 0.094, backBunBoost: 0.14, pleatAmp: 0.016, mat: shaylaMat });
      buildLongIslamicCapeDrape({
        topFrontYFrac: -0.38,
        topSideYFrac: -0.22,
        topBackYFrac: -0.32,
        topRxFrac: 0.34,
        topRzFrac: 0.36,
        flareXFrac: 1.16,
        flareZFrontFrac: 0.66,
        flareZBackFrac: 0.68,
        pleatAmpFrac: 0.021,
        shoulderEaseFrac: 0.075,
        bustEaseFrac: 0.145,
        hemScoopFrac: 0.13,
        isFullCape: true,
        mat: shaylaMat,
      });
      addCrossedShoulderScarf(shaylaMat, -1, -1.62);
      addCrossedShoulderScarf(shaylaMat, 1, -1.36);
    } else if (headwearSpec.id === "hijab_niqab") {
      const niqabMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      buildNiqabAssembly({
        mat: niqabMat,
        underMat,
        backLayers: 1,
        eyeScreen: hasEyeScreen,
      });
    } else if (headwearSpec.id === "niqab_long_saudi") {
      const niqabMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      const targets = getHijabDrapeTargets({
        stdFront: yUnderBust + headH * 0.06,
        longFront: yUnderBust - headH * 0.20,
        extraFront: yWaist - headH * 0.28,
        stdBack: yUnderBust - headH * 0.02,
        longBack: yWaist - headH * 0.08,
        extraBack: lerp(yWaist, yHip, 0.56),
      });
      buildNiqabAssembly({
        mat: niqabMat,
        underMat,
        capeFrontY: targets.frontY,
        capeBackY: targets.backY,
        veilBottomTargetY: targets.frontY + headH * 0.08,
        backLayers: 1,
        eyeScreen: hasEyeScreen,
      });
    } else if (headwearSpec.id === "niqab_long_layered") {
      const niqabMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      const targets = getHijabDrapeTargets({
        stdFront: yUnderBust,
        longFront: yWaist - headH * 0.06,
        extraFront: lerp(yWaist, yHip, 0.34),
        stdBack: yUnderBust - headH * 0.10,
        longBack: yWaist - headH * 0.14,
        extraBack: lerp(yWaist, yHip, 0.62),
      });
      buildNiqabAssembly({
        mat: niqabMat,
        underMat,
        capeFrontY: targets.frontY,
        capeBackY: targets.backY,
        veilBottomTargetY: targets.frontY + headH * 0.06,
        backLayers: 2,
        eyeScreen: hasEyeScreen,
      });
    } else if (headwearSpec.id === "niqab_khimar_long") {
      const niqabMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      const targets = getHijabDrapeTargets({
        stdFront: yUnderBust + headH * 0.04,
        longFront: yUnderBust - headH * 0.22,
        extraFront: yWaist - headH * 0.28,
        stdBack: yUnderBust - headH * 0.04,
        longBack: yWaist - headH * 0.10,
        extraBack: lerp(yWaist, yHip, 0.58),
      });
      buildNiqabAssembly({
        mat: niqabMat,
        underMat,
        capeFrontY: targets.frontY,
        capeBackY: targets.backY,
        veilBottomTargetY: lerp(yChest, targets.frontY, 0.62),
        backLayers: 1,
        eyeScreen: hasEyeScreen,
        isHalfNiqab: true,
      });
    } else if (headwearSpec.id === "niqab_eye_screen") {
      const niqabMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.80, sheen: 0.15, applyFabric: false });
      const targets = getHijabDrapeTargets({
        stdFront: yUnderBust,
        longFront: yWaist - headH * 0.08,
        extraFront: lerp(yWaist, yHip, 0.34),
        stdBack: yUnderBust - headH * 0.08,
        longBack: yWaist - headH * 0.14,
        extraBack: lerp(yWaist, yHip, 0.60),
      });
      buildNiqabAssembly({
        mat: niqabMat,
        underMat,
        capeFrontY: targets.frontY,
        capeBackY: targets.backY,
        veilBottomTargetY: targets.frontY + headH * 0.06,
        backLayers: 2,
        eyeScreen: hasEyeScreen,
      });
    } else if (headwearSpec.id === "hijab_sport") {
      const sportMat = makeClothMat(hwHex);
      const underMat = makeClothMat(undercapHex, { roughness: 0.65, sheen: 0.25, applyFabric: false });
      const pipingMat = makeClothMat(undercapHex, { roughness: 0.45, sheen: 0.4, applyFabric: false });
      buildContouredUndercap(underMat, { frontYFrac: 0.252, cheekDrop: 0.08, backBunBoost: 0.04 });
      buildHijabHood({ frontYFrac: 0.215, cheekDrop: 0.33, napeYFrac: -0.46, archLift: 0.008, crownLoft: 0.022, sideLoft: 0.024, backLoft: 0.034, backBunBoost: 0.08, pleatAmp: 0.002, mat: sportMat });
      buildNeckAndShoulderDrape({ topFrontYFrac: -0.46, bottomFrontYFrac: -1.04, bottomBackYFrac: -0.96, flareXFrac: 0.72, flareZFrontFrac: 0.42, flareZBackFrac: 0.38, pleatAmpFrac: 0.004, sideHemLiftFrac: 0.12, mat: sportMat });
      const pipeGeo = new THREE.TorusGeometry(headH * 0.355, headH * 0.010, 8, 36, Math.PI * 1.15);
      const pipe = new THREE.Mesh(pipeGeo, pipingMat);
      pipe.position.set(0, headH * 0.05, headH * 0.14);
      pipe.rotation.z = -0.075 * Math.PI;
      addHwMesh(pipe);
    } else if (headwearSpec.id === "ghutra_iqal") {
      addInnerTaqiyahCap(0xfbfaf6);
      const ghutraMat = makeClothMat(hwHex, { roughness: 0.62, sheen: 0.46 });
      buildGulfHeadcloth(ghutraMat, { patternColors: false, dropBack: -1.00, widthFlare: 1.0 });
      addIqalCoil();
    } else if (headwearSpec.id === "shemagh_iqal" || headwearSpec.id === "shemagh_black_iqal") {
      addInnerTaqiyahCap(0xf8f7f3);
      const isDark = headwearSpec.id === "shemagh_black_iqal";
      const shemaghTex = createShemaghPatternTexture(hwHex, isDark);
      const shemaghMat = shemaghTex
        ? makeClothMat(0xffffff, { map: shemaghTex, roughness: 0.72, sheen: 0.32 })
        : makeClothMat(0xffffff, { vertexColors: true, roughness: 0.72, sheen: 0.32 });
      buildGulfHeadcloth(shemaghMat, { patternColors: !shemaghTex, accentCol: hwHex, dropBack: -1.02, widthFlare: 1.04 });
      addIqalCoil();
    } else if (headwearSpec.id === "ghutra_hamdaniyah") {
      const hamdMat = makeClothMat(hwHex, { roughness: 0.60, sheen: 0.48 });
      buildHijabHood({ frontYFrac: 0.245, cheekDrop: 0.22, napeYFrac: -0.44, archLift: 0.012, crownLoft: 0.032, sideLoft: 0.044, backLoft: 0.058, backBunBoost: 0.04, pleatAmp: 0.013, mat: hamdMat });
      // Hamdaniyah layered brow-wrap bands + shoulder drape corner
      [-1, 1].forEach((s) => {
        const wrapGeo = new THREE.TorusGeometry(headH * 0.405, headH * 0.042, 12, 40, Math.PI * 1.25);
        const wrap = new THREE.Mesh(wrapGeo, hamdMat);
        wrap.position.set(0, headH * 0.24, -headH * 0.01);
        wrap.rotation.set(Math.PI * 0.45, s * 0.20, s * 0.16);
        addHwMesh(wrap);
      });
      addCrossedShoulderScarf(hamdMat, 1, -0.82);
    } else if (headwearSpec.id === "taqiyah") {
      const taqMat = makeClothMat(hwHex, { roughness: 0.68, sheen: 0.28 });
      buildHijabHood({
        frontYFrac: 0.235,
        cheekDrop: 0.04,
        napeYFrac: -0.05,
        archLift: 0.005,
        crownLoft: 0.022,
        sideLoft: 0.020,
        backLoft: 0.022,
        backBunBoost: 0.0,
        pleatAmp: 0.003,
        mat: taqMat,
      });
      const trimCol = hwColor.clone().lerp(new THREE.Color(0xc69a47), 0.55);
      const trimMat = makeClothMat(trimCol, { roughness: 0.45, sheen: 0.45 });
      const rimGeo = new THREE.TorusGeometry(headH * 0.390, headH * 0.014, 10, 44);
      const rp = rimGeo.attributes.position;
      for (let i = 0; i < rp.count; i++) {
        rp.setX(i, rp.getX(i) * headWidthScale * 1.12);
        rp.setY(i, rp.getY(i) * headDepthScale * 1.05);
      }
      rimGeo.computeVertexNormals();
      const rim = new THREE.Mesh(rimGeo, trimMat);
      rim.position.set(0, headH * 0.185, -headH * 0.012);
      rim.rotation.x = Math.PI * 0.485;
      addHwMesh(rim);
    } else if (headwearSpec.id === "shawl_wrap") {
      const shawlMat = makeClothMat(hwHex, { roughness: 0.78, sheen: 0.36 });
      const accentCol = hwColor.clone().multiplyScalar(0.76);
      const accentMat = makeClothMat(accentCol, { roughness: 0.80, sheen: 0.30 });
      buildHijabHood({ frontYFrac: 0.235, cheekDrop: 0.06, napeYFrac: -0.22, archLift: 0.012, crownLoft: 0.036, sideLoft: 0.040, backLoft: 0.048, backBunBoost: 0.0, pleatAmp: 0.014, mat: shawlMat });
      // Three layered coiled turban/shawl folds around the upper crown
      for (let k = 0; k < 3; k++) {
        const foldGeo = new THREE.TorusGeometry(headH * (0.415 + k * 0.006), headH * 0.044, 12, 42);
        const fp = foldGeo.attributes.position;
        for (let i = 0; i < fp.count; i++) {
          fp.setX(i, fp.getX(i) * headWidthScale * 1.18);
          fp.setY(i, fp.getY(i) * headDepthScale * 1.09);
        }
        foldGeo.computeVertexNormals();
        const fold = new THREE.Mesh(foldGeo, k === 1 ? accentMat : shawlMat);
        fold.position.set(0, headH * (0.21 + k * 0.065), -headH * 0.01);
        fold.rotation.set(Math.PI * 0.47, (k - 1) * 0.08, (k % 2 === 0 ? 1 : -1) * 0.06);
        addHwMesh(fold);
      }
      // Draped fringed shawl tail over shoulder & chest
      addCrossedShoulderScarf(shawlMat, 1, -1.06);
    } else if (headwearSpec.id === "fedora") {
      const feltMat = makeClothMat(hwHex, { roughness: 0.86, sheen: 0.22 });
      const bandCol = hwColor.clone().multiplyScalar(0.45);
      const bandMat = makeClothMat(bandCol, { roughness: 0.42, sheen: 0.65 });

      const crownGeo = new THREE.CylinderGeometry(headH * 0.31, headH * 0.405, headH * 0.42, 40, 12, false);
      const cp = crownGeo.attributes.position;
      for (let i = 0; i < cp.count; i++) {
        const vx = cp.getX(i), vy = cp.getY(i), vz = cp.getZ(i);
        const hNorm = (vy + headH * 0.21) / (headH * 0.42);
        const pinch = 1 - 0.22 * smoothstep(0.45, 1.0, hNorm) * Math.max(0, vz / (headH * 0.4));
        const topCrease = hNorm > 0.85 ? -headH * 0.055 * Math.exp(-((vx / (headH * 0.09)) ** 2)) : 0;
        cp.setXYZ(i, vx * headWidthScale * 1.18 * pinch, vy + topCrease, vz * headDepthScale * 1.12);
      }
      crownGeo.computeVertexNormals();
      const crown = new THREE.Mesh(crownGeo, feltMat);
      crown.position.set(0, headH * 0.44, -headH * 0.01);
      addHwMesh(crown);

      const bandGeo = new THREE.CylinderGeometry(headH * 0.398, headH * 0.412, headH * 0.075, 40, 1, true);
      const bp = bandGeo.attributes.position;
      for (let i = 0; i < bp.count; i++) {
        bp.setX(i, bp.getX(i) * headWidthScale * 1.18);
        bp.setZ(i, bp.getZ(i) * headDepthScale * 1.12);
      }
      bandGeo.computeVertexNormals();
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.set(0, headH * 0.275, -headH * 0.01);
      addHwMesh(band);

      const brimGeo = new THREE.RingGeometry(headH * 0.38, headH * 0.69, 48, 4);
      brimGeo.rotateX(-Math.PI / 2);
      const brp = brimGeo.attributes.position;
      for (let i = 0; i < brp.count; i++) {
        const bx = brp.getX(i), bz = brp.getZ(i);
        const rad = Math.hypot(bx, bz) / (headH * 0.69);
        const snapDown = -headH * 0.045 * Math.max(0, bz / (headH * 0.5)) * smoothstep(0.45, 1.0, rad);
        const sideCurl = headH * 0.032 * Math.pow(Math.abs(bx) / (headH * 0.6), 1.6);
        brp.setXYZ(i, bx * headWidthScale * 1.24, snapDown + sideCurl, bz * headDepthScale * 1.18);
      }
      brimGeo.computeVertexNormals();
      const brim = new THREE.Mesh(brimGeo, feltMat);
      brim.position.set(0, headH * 0.24, -headH * 0.01);
      brim.rotation.x = 0.05;
      addHwMesh(brim);
    } else if (headwearSpec.id === "baseball_cap") {
      const capMat = makeClothMat(hwHex, { roughness: 0.72, sheen: 0.25 });
      buildHijabHood({
        frontYFrac: 0.25,
        cheekDrop: 0.04,
        napeYFrac: -0.06,
        archLift: 0.008,
        crownLoft: 0.032,
        sideLoft: 0.028,
        backLoft: 0.030,
        backBunBoost: 0.0,
        pleatAmp: 0.002,
        mat: capMat,
      });
      const btn = new THREE.Mesh(new THREE.SphereGeometry(headH * 0.034, 12, 10), capMat);
      btn.scale.set(1.0, 0.55, 1.0);
      btn.position.set(0, headH * 0.535, -headH * 0.01);
      addHwMesh(btn);
      // Curved forward visor bill
      const U = 28, V = 8;
      const pos = [], idx = [];
      for (let iv = 0; iv <= V; iv++) {
        const v = iv / V;
        for (let iu = 0; iu <= U; iu++) {
          const u = iu / U;
          const phi = -0.78 + u * 1.56;
          const r = headH * lerp(0.38, 0.72, v);
          const x = Math.sin(phi) * r * headWidthScale * 1.12;
          const y = headH * (0.21 - 0.055 * v - 0.035 * Math.pow(Math.abs(phi), 1.5) * v);
          const z = Math.cos(phi) * r * headDepthScale + headH * 0.025;
          pos.push(x, y, z);
        }
      }
      const stride = U + 1;
      for (let iv = 0; iv < V; iv++) {
        for (let iu = 0; iu < U; iu++) {
          const a = iv * stride + iu, b = a + 1, c = (iv + 1) * stride + iu, d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
      const visorGeo = new THREE.BufferGeometry();
      visorGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      visorGeo.setIndex(idx);
      visorGeo.computeVertexNormals();
      addHwMesh(new THREE.Mesh(visorGeo, capMat));
    } else if (headwearSpec.id === "beanie") {
      const knitMat = makeClothMat(hwHex, { roughness: 0.88, sheen: 0.18 });
      buildHijabHood({
        frontYFrac: 0.215,
        cheekDrop: 0.08,
        napeYFrac: -0.14,
        archLift: 0.008,
        crownLoft: 0.068,
        sideLoft: 0.042,
        backLoft: 0.048,
        backBunBoost: 0.02,
        pleatAmp: 0.012,
        mat: knitMat,
      });
      const cuffGeo = new THREE.TorusGeometry(headH * 0.405, headH * 0.048, 12, 44);
      const cfp = cuffGeo.attributes.position;
      for (let i = 0; i < cfp.count; i++) {
        const vx = cfp.getX(i), vy = cfp.getY(i), vz = cfp.getZ(i);
        const rib = 1 + 0.045 * Math.sin(Math.atan2(vy, vx) * 32);
        cfp.setXYZ(i, vx * headWidthScale * 1.18 * rib, vy * headDepthScale * 1.10 * rib, vz * 1.35);
      }
      cuffGeo.computeVertexNormals();
      const cuff = new THREE.Mesh(cuffGeo, knitMat);
      cuff.position.set(0, headH * 0.20, -headH * 0.012);
      cuff.rotation.x = Math.PI * 0.48;
      addHwMesh(cuff);
    } else if (headwearSpec.id === "beret") {
      const woolMat = makeClothMat(hwHex, { roughness: 0.82, sheen: 0.30 });
      const beretBandGeo = new THREE.TorusGeometry(headH * 0.388, headH * 0.026, 10, 42);
      const bbp = beretBandGeo.attributes.position;
      for (let i = 0; i < bbp.count; i++) {
        bbp.setX(i, bbp.getX(i) * headWidthScale * 1.15);
        bbp.setY(i, bbp.getY(i) * headDepthScale * 1.08);
      }
      beretBandGeo.computeVertexNormals();
      const band = new THREE.Mesh(beretBandGeo, woolMat);
      band.position.set(0, headH * 0.22, -headH * 0.012);
      band.rotation.set(Math.PI * 0.47, 0.12, -0.05);
      addHwMesh(band);

      const discGeo = new THREE.SphereGeometry(headH * 0.49, 32, 18);
      discGeo.scale(1.04, 0.34, 1.08);
      const disc = new THREE.Mesh(discGeo, woolMat);
      disc.position.set(headH * 0.06, headH * 0.38, -headH * 0.03);
      disc.rotation.set(-0.08, 0.0, -0.22);
      addHwMesh(disc);

      const stem = new THREE.Mesh(new THREE.CylinderGeometry(headH * 0.012, headH * 0.015, headH * 0.045, 8), woolMat);
      stem.position.set(headH * 0.11, headH * 0.54, -headH * 0.03);
      stem.rotation.z = -0.22;
      addHwMesh(stem);
    } else if (headwearSpec.id === "sun_hat") {
      const strawMat = makeClothMat(hwHex, { roughness: 0.84, sheen: 0.20 });
      const ribbonCol = hwColor.clone().multiplyScalar(0.38);
      const ribbonMat = makeClothMat(ribbonCol, { roughness: 0.38, sheen: 0.75 });
      const domeGeo = new THREE.SphereGeometry(headH * 0.405, 32, 18, 0, Math.PI * 2, 0, Math.PI * 0.52);
      domeGeo.scale(headWidthScale * 1.14, 0.88, headDepthScale * 1.08);
      const dome = new THREE.Mesh(domeGeo, strawMat);
      dome.position.set(0, headH * 0.21, -headH * 0.012);
      addHwMesh(dome);

      const ribGeo = new THREE.CylinderGeometry(headH * 0.398, headH * 0.408, headH * 0.068, 36, 1, true);
      const rp = ribGeo.attributes.position;
      for (let i = 0; i < rp.count; i++) {
        rp.setX(i, rp.getX(i) * headWidthScale * 1.14);
        rp.setZ(i, rp.getZ(i) * headDepthScale * 1.08);
      }
      ribGeo.computeVertexNormals();
      const rib = new THREE.Mesh(ribGeo, ribbonMat);
      rib.position.set(0, headH * 0.25, -headH * 0.012);
      addHwMesh(rib);

      const brimGeo = new THREE.RingGeometry(headH * 0.38, headH * 0.94, 52, 5);
      brimGeo.rotateX(-Math.PI / 2);
      const brp = brimGeo.attributes.position;
      for (let i = 0; i < brp.count; i++) {
        const bx = brp.getX(i), bz = brp.getZ(i);
        const rad = Math.hypot(bx, bz) / (headH * 0.94);
        const ang = Math.atan2(bz, bx);
        const wave = headH * 0.048 * Math.sin(ang * 3 + 0.4) * smoothstep(0.45, 1.0, rad);
        const droop = -headH * 0.065 * smoothstep(0.42, 1.0, rad);
        brp.setXYZ(i, bx * headWidthScale * 1.20, wave + droop, bz * headDepthScale * 1.14);
      }
      brimGeo.computeVertexNormals();
      const brim = new THREE.Mesh(brimGeo, strawMat);
      brim.position.set(0, headH * 0.22, -headH * 0.012);
      addHwMesh(brim);
    }
  }
  void hairMat;
}

export const FASHION_POSES = Object.freeze([
  "standing",
  "apose",
  "tpose",
  "contrapposto",
  "editorial",
  "showcase",
  "arms_up",
  "seated",
]);

/**
 * Evaluates a continuous 12-second runway catwalk choreography loop:
 * walk out -> hero editorial pause -> 180 deg pivot turn -> return walk -> turn front.
 */
export function evaluateCatwalkChoreography(time = 0, opts = {}) {
  const cycleSec = Math.max(4, Number(opts.cycleSec) || 12.0);
  const u = ((Number(time) % cycleSec) + cycleSec) % cycleSec;
  const s = u * (12.0 / cycleSec);
  const zBack = -0.22;
  const zFront = 0.18;
  if (s < 3.8) {
    const f = smoothstep(0, 1, s / 3.8);
    return {
      stage: "walk_out",
      zOffsetM: lerp(zBack, zFront, f),
      yawRad: 0,
      walkWeight: 1 - smoothstep(3.3, 3.8, s),
      poseId: "editorial",
    };
  }
  if (s < 5.8) {
    return {
      stage: "front_pose",
      zOffsetM: zFront,
      yawRad: 0,
      walkWeight: 0,
      poseId: "editorial",
    };
  }
  if (s < 7.2) {
    const f = smoothstep(5.8, 7.2, s);
    return {
      stage: "turn_back",
      zOffsetM: zFront,
      yawRad: f * Math.PI,
      walkWeight: 0.45 * Math.sin(f * Math.PI),
      poseId: "contrapposto",
    };
  }
  if (s < 10.6) {
    const f = smoothstep(0, 1, (s - 7.2) / 3.4);
    return {
      stage: "walk_back",
      zOffsetM: lerp(zFront, zBack, f),
      yawRad: Math.PI,
      walkWeight: smoothstep(7.2, 7.6, s) * (1 - smoothstep(10.2, 10.6, s)),
      poseId: "editorial",
    };
  }
  const f = smoothstep(10.6, 12.0, s);
  return {
    stage: "turn_front",
    zOffsetM: zBack,
    yawRad: Math.PI + f * Math.PI,
    walkWeight: 0.45 * Math.sin(f * Math.PI),
    poseId: "editorial",
  };
}

function computeStaticPoseTargets(pose = "standing", minArmAbduct = 0.095, breath = 0, idleSway = 0, dims = null, landmarks = null) {
  const p = pose || "standing";
  const armBase = Math.max(0.11, minArmAbduct);
  const targets = {
    pelvisX: idleSway,
    pelvisY: dims ? dims.hipY : 0,
    pelvisRx: 0,
    pelvisRy: idleSway * 0.8,
    pelvisRz: -idleSway * 1.2,
    spineRx: -breath * 0.006,
    spineRy: 0,
    spineRz: idleSway * 0.8,
    chestRx: -breath * 0.010,
    chestRy: -idleSway * 0.6,
    chestRz: 0,
    neckRy: 0,
    neckRz: 0,
    headRx: breath * 0.005,
    headRy: idleSway * 0.5,
    headRz: 0,
    arm1Rx: -0.015 + breath * 0.006,
    arm1Ry: -0.03,
    arm1Rz: armBase + 0.004 * (breath * 0.5 + 0.5),
    arm_1Rx: -0.015 + breath * 0.006,
    arm_1Ry: 0.03,
    arm_1Rz: -(armBase + 0.004 * (breath * 0.5 + 0.5)),
    elbow1Rx: -0.11 - breath * 0.008,
    elbow1Rz: 0,
    elbow_1Rx: -0.11 - breath * 0.008,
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
  };

  if (p === "standing") {
    targets.arm1Rz = Math.max(0.175, armBase);
    targets.arm_1Rz = -Math.max(0.175, armBase);
  } else if (p === "apose") {
    targets.arm1Rz = Math.max(0.45, armBase);
    targets.arm_1Rz = -Math.max(0.45, armBase);
    targets.elbow1Rx = -0.06;
    targets.elbow_1Rx = -0.06;
  } else if (p === "tpose") {
    targets.arm1Rz = Math.PI / 2 - 0.04;
    targets.arm_1Rz = -(Math.PI / 2 - 0.04);
    targets.elbow1Rx = 0;
    targets.elbow_1Rx = 0;
  } else if (p === "contrapposto") {
    targets.pelvisRz = -0.045;
    targets.pelvisRy = 0.04;
    targets.spineRz = 0.035;
    targets.chestRz = 0.025;
    targets.chestRy = -0.035;
    targets.headRz = -0.015;
    targets.arm1Rz = Math.max(0.14, armBase);
    targets.arm_1Rz = -Math.max(0.10, armBase);
    targets.elbow1Rx = -0.16;
    targets.elbow_1Rx = -0.09;
    targets.leg1Rz = 0.055;
    targets.leg1Rx = -0.075;
    targets.knee1Rx = 0.15;
    targets.foot1Rx = 0.06;
    targets.leg_1Rz = 0.025;
  } else if (p === "editorial") {
    // High-fashion runway lookbook stance: weight on right hip, relaxed left knee forward, poised open shoulders
    targets.pelvisX = 0.016;
    targets.pelvisRz = -0.055;
    targets.pelvisRy = 0.085;
    targets.spineRz = 0.042;
    targets.spineRy = -0.045;
    targets.chestRz = 0.028;
    targets.chestRy = -0.075;
    targets.neckRy = 0.045;
    targets.headRy = 0.055;
    targets.headRz = -0.020;
    targets.headRx = -0.025;
    targets.arm1Rx = 0.04;
    targets.arm1Rz = Math.max(0.165, armBase);
    targets.arm1Ry = -0.08;
    targets.elbow1Rx = -0.24;
    targets.arm_1Rx = -0.06;
    targets.arm_1Rz = -Math.max(0.145, armBase);
    targets.arm_1Ry = 0.06;
    targets.elbow_1Rx = -0.18;
    targets.hand1Rx = 0.06;
    targets.hand_1Rx = 0.04;
    targets.leg1Rx = -0.11;
    targets.leg1Rz = 0.045;
    targets.knee1Rx = 0.21;
    targets.foot1Rx = 0.11;
    targets.leg_1Rx = 0.02;
    targets.leg_1Rz = 0.032;
    targets.knee_1Rx = 0.02;
  } else if (p === "showcase") {
    // Open couture showcase stance: clears sleeves & waist silhouette cleanly
    targets.pelvisRz = -0.022;
    targets.pelvisRy = 0.035;
    targets.spineRz = 0.018;
    targets.chestRy = -0.04;
    targets.headRy = 0.035;
    targets.arm1Rz = Math.max(0.28, armBase + 0.12);
    targets.arm_1Rz = -Math.max(0.28, armBase + 0.12);
    targets.arm1Rx = -0.06;
    targets.arm_1Rx = -0.06;
    targets.elbow1Rx = -0.22;
    targets.elbow_1Rx = -0.22;
    targets.leg1Rz = 0.05;
    targets.leg_1Rz = -0.05;
    targets.leg1Rx = -0.04;
    targets.knee1Rx = 0.08;
  } else if (p === "arms_up") {
    targets.arm1Rz = Math.max(1.06, armBase + 0.82);
    targets.arm_1Rz = -Math.max(1.06, armBase + 0.82);
    targets.arm1Rx = -0.22;
    targets.arm_1Rx = -0.22;
    targets.arm1Ry = 0.12;
    targets.arm_1Ry = -0.12;
    targets.elbow1Rx = -0.38;
    targets.elbow_1Rx = -0.38;
    targets.chestRx = -0.022;
    targets.spineRx = -0.012;
    targets.leg1Rz = 0.035;
    targets.leg_1Rz = -0.035;
  } else if (p === "seated") {
    targets.arm1Rz = 0.09;
    targets.arm_1Rz = -0.09;
    targets.elbow1Rx = -0.22;
    targets.elbow_1Rx = -0.22;
    targets.leg1Rx = -Math.PI / 2;
    targets.leg_1Rx = -Math.PI / 2;
    targets.knee1Rx = Math.PI / 2;
    targets.knee_1Rx = Math.PI / 2;
  }

  // Grounding Y offset for bent/tilted poses so stance sole rests exactly at y = 0
  if (dims && p !== "seated") {
    const lm = landmarks || {
      thighLen: dims.hipY * 0.48,
      calfLen: dims.hipY * 0.43,
      ankleY: dims.H * 0.047,
      hipPivotY: dims.hipY - dims.span * 0.04,
      hipPivotX: dims.hipR * 0.46,
    };
    const footLen = clamp(dims.H * 0.145, 0.17, 0.29);
    const evalY = (hx, kx, fx, sideSign) => {
      const pitch = hx + kx + fx;
      const soleDrop = lm.ankleY * Math.cos(pitch) + (pitch >= 0 ? footLen * 0.54 * Math.sin(pitch) : footLen * 0.26 * Math.sin(-pitch));
      return lm.hipPivotY + sideSign * lm.hipPivotX * Math.sin(targets.pelvisRz)
        - (lm.thighLen * Math.cos(hx) + lm.calfLen * Math.cos(hx + kx)) - soleDrop;
    };
    const minSole = Math.min(evalY(targets.leg1Rx, targets.knee1Rx, targets.foot1Rx, 1), evalY(targets.leg_1Rx, targets.knee_1Rx, targets.foot_1Rx, -1));
    targets.pelvisY = dims.hipY + clamp(-minSole, -0.05, 0.03);
  }
  return targets;
}

/**
 * Applies a named static fashion/simulation pose to the skeleton, optionally
 * layered with custom per-limb joint angle overrides (`limbPose`).
 */
export function applyMannequinPose(limbs, pose = "standing", dims = null, limbPose = null) {
  if (!limbs) return;
  const tg = computeStaticPoseTargets(pose, 0.095, 0, 0, dims, null);
  if (hasActiveLimbPose(limbPose)) {
    applyLimbPoseToTargets(tg, limbPose, dims, null, { reground: Boolean(dims) && pose !== "seated" });
  }
  Object.values(limbs).forEach((b) => {
    if (b && b.rotation) b.rotation.set(0, 0, 0);
  });
  if (limbs.pelvis) {
    limbs.pelvis.position.set(tg.pelvisX, dims ? tg.pelvisY : 0, 0);
    limbs.pelvis.rotation.set(tg.pelvisRx, tg.pelvisRy, tg.pelvisRz);
  }
  if (limbs.spine) limbs.spine.rotation.set(tg.spineRx, tg.spineRy, tg.spineRz);
  if (limbs.chest) limbs.chest.rotation.set(tg.chestRx, tg.chestRy, tg.chestRz);
  if (limbs.neck) limbs.neck.rotation.set(0, tg.neckRy, tg.neckRz);
  if (limbs.head) limbs.head.rotation.set(tg.headRx, tg.headRy, tg.headRz);
  if (limbs.arm1) limbs.arm1.rotation.set(tg.arm1Rx, tg.arm1Ry, tg.arm1Rz);
  if (limbs["arm-1"]) limbs["arm-1"].rotation.set(tg.arm_1Rx, tg.arm_1Ry, tg.arm_1Rz);
  if (limbs.elbow1) limbs.elbow1.rotation.set(tg.elbow1Rx, 0, tg.elbow1Rz);
  if (limbs["elbow-1"]) limbs["elbow-1"].rotation.set(tg.elbow_1Rx, 0, tg.elbow_1Rz);
  if (limbs.hand1) { limbs.hand1.rotation.x = tg.hand1Rx; limbs.hand1.rotation.z = tg.hand1Rz || 0; }
  if (limbs["hand-1"]) { limbs["hand-1"].rotation.x = tg.hand_1Rx; limbs["hand-1"].rotation.z = tg.hand_1Rz || 0; }
  if (limbs.leg1) limbs.leg1.rotation.set(tg.leg1Rx, tg.leg1Ry || 0, tg.leg1Rz);
  if (limbs["leg-1"]) limbs["leg-1"].rotation.set(tg.leg_1Rx, tg.leg_1Ry || 0, tg.leg_1Rz);
  if (limbs.knee1) limbs.knee1.rotation.x = tg.knee1Rx;
  if (limbs["knee-1"]) limbs["knee-1"].rotation.x = tg.knee_1Rx;
  if (limbs.foot1) limbs.foot1.rotation.x = tg.foot1Rx;
  if (limbs["foot-1"]) limbs["foot-1"].rotation.x = tg.foot_1Rx;
}

/**
 * Evaluates fluid, biomechanically grounded human walking & living idle breathing
 * motion onto the 17-bone skeleton, with garment-aware arm clearance and exact
 * plantar foot grounding (`minFootY === 0`).
 */
export function applyNaturalHumanMotion(limbs, dims, landmarks, opts = {}) {
  if (!limbs || !limbs.leg1 || !dims) return { phase: 0, stride: 0, bobY: 0, swayX: 0 };
  const {
    time = 0,
    walking = true,
    reduceMotion = false,
    category = "women",
    minArmAbduct = 0.095,
    blendAlpha = 1.0,
  } = opts;

  const isKid = category === "girls" || category === "boys";
  const isWoman = category === "women";
  const lm = landmarks || {
    thighLen: dims.hipY * 0.48,
    calfLen: dims.hipY * 0.43,
    ankleY: dims.H * 0.047,
  };

  const lerpAngle = (cur, target) => cur + (target - cur) * blendAlpha;

  if (walking && !reduceMotion) {
    const freq = isKid ? 3.35 : 2.95;
    const phase = time * freq;
    const strideAmp = isKid ? 0.27 : (isWoman ? 0.30 : 0.32);

    // Biomechanical leg kinematics for left (+1, phase) and right (-1, phase + PI):
    // In Three.js: hip rotation.x < 0 swings thigh FORWARD (+Z); > 0 extends thigh BACKWARD (-Z).
    // Knee rotation.x >= 0 flexes shin BACKWARD (-Z).
    const evalLeg = (p) => {
      const s = Math.sin(p);
      const c = Math.cos(p);
      // Slight forward-stride asymmetry (-0.025 bias) + smooth harmonic swing
      const hipX = -0.024 + s * strideAmp - 0.032 * Math.sin(2 * p);
      // Two-peak human knee curve: high swing clearance when lifting from rear + gentle stance shock absorption
      const swingLift = Math.pow(Math.max(0, Math.sin(p - 0.32)), 1.35) * (isKid ? 0.56 : 0.62);
      const stanceYield = Math.pow(Math.max(0, -Math.sin(p + 0.55)), 2.0) * 0.075;
      const kneeX = Math.max(0, swingLift + stanceYield);
      // Ankle roll: dorsiflex (-X) on forward heel reach & mid-swing toe clearance; plantarflex (+X) at push-off
      const pushOff = Math.pow(Math.max(0, Math.sin(p - 0.15)), 1.6) * 0.24;
      const heelReach = Math.pow(Math.max(0, -s), 1.2) * 0.13;
      const swingClear = Math.max(0, c) * Math.max(0, s) * 0.12;
      const footX = pushOff - heelReach - swingClear;
      return { hipX, kneeX, footX, stanceWeight: clamp(0.5 - 0.5 * s, 0, 1) };
    };

    const L = evalLeg(phase);
    const R = evalLeg(phase + Math.PI);

    const addu = isWoman ? -0.018 : -0.008;
    const armPhase = phase - 0.12;
    const sArm = Math.sin(armPhase);
    const armSwingAmp = strideAmp * (isWoman ? 0.62 : (isKid ? 0.66 : 0.68));
    const armLX = -sArm * armSwingAmp - 0.028 - 0.024 * Math.sin(2 * armPhase);
    const armRX = sArm * armSwingAmp - 0.028 + 0.024 * Math.sin(2 * armPhase);

    const baseAbduct = Math.max(0.095, minArmAbduct);
    const abductL = baseAbduct + 0.028 * Math.abs(sArm) + 0.012 * Math.max(0, armLX);
    const abductR = baseAbduct + 0.028 * Math.abs(sArm) + 0.012 * Math.max(0, armRX);

    const humeralYawScale = isWoman ? 0.22 : 0.18;
    const armLY = armLX * humeralYawScale;
    const armRY = -armRX * humeralYawScale;

    const elbL = -0.14 - Math.max(0, -armLX) * 0.58 - 0.035 * Math.abs(Math.sin(armPhase - 0.18));
    const elbR = -0.14 - Math.max(0, -armRX) * 0.58 - 0.035 * Math.abs(Math.sin(armPhase - 0.18));
    const elbowOut = Math.max(0, minArmAbduct - 0.11) * 0.35;

    const rollAmp = isWoman ? 0.030 : (isKid ? 0.018 : 0.016);
    const yawAmp = isWoman ? 0.042 : (isKid ? 0.028 : 0.038);
    const pelvRoll = Math.sin(phase) * rollAmp;
    const pelvYaw = Math.sin(phase) * yawAmp;
    const swayX = -Math.cos(phase) * (isWoman ? 0.011 : 0.008);

    // Exact kinematic heel-to-toe plantar sole grounding: stance foot rolls on y = 0.000m (zero floating or sinking!)
    const footLen = clamp(dims.H * (isKid ? 0.148 : (isWoman ? 0.142 : 0.150)), 0.17, 0.29);
    const evalSoleWorldY = (leg, sideSign) => {
      const pitch = leg.hipX + leg.kneeX + leg.footX;
      const soleBelowAnkle = lm.ankleY * Math.cos(pitch)
        + (pitch >= 0 ? footLen * 0.54 * Math.sin(pitch) : footLen * 0.26 * Math.sin(-pitch));
      return lm.hipPivotY
        + sideSign * lm.hipPivotX * Math.sin(pelvRoll)
        - (lm.thighLen * Math.cos(leg.hipX) + lm.calfLen * Math.cos(leg.hipX + leg.kneeX))
        - soleBelowAnkle;
    };
    const minSoleUnadjusted = Math.min(evalSoleWorldY(L, 1), evalSoleWorldY(R, -1));
    const groundedBobY = clamp(-minSoleUnadjusted, -0.055, 0.035);

    const walkTg = {
      pelvisX: swayX,
      pelvisY: dims.hipY + groundedBobY,
      pelvisRx: 0.016 + 0.008 * Math.cos(2 * phase),
      pelvisRy: pelvYaw,
      pelvisRz: pelvRoll,
      spineRx: -0.010,
      spineRy: -pelvYaw * 0.62,
      spineRz: -pelvRoll * 0.58,
      chestRx: 0.008 * Math.sin(2 * phase),
      chestRy: -pelvYaw * 0.86,
      chestRz: -pelvRoll * 0.48,
      neckRy: pelvYaw * 0.26,
      neckRz: pelvRoll * 0.12,
      headRx: -0.008,
      headRy: pelvYaw * 0.20,
      headRz: -pelvRoll * 0.10,
      arm1Rx: armLX,
      arm1Ry: armLY,
      arm1Rz: abductL,
      arm_1Rx: armRX,
      arm_1Ry: armRY,
      arm_1Rz: -abductR,
      elbow1Rx: elbL,
      elbow1Rz: elbowOut,
      elbow_1Rx: elbR,
      elbow_1Rz: -elbowOut,
      hand1Rx: armLX * 0.26 + 0.025 * Math.cos(armPhase),
      hand1Rz: 0,
      hand_1Rx: armRX * 0.26 - 0.025 * Math.cos(armPhase),
      hand_1Rz: 0,
      leg1Rx: L.hipX,
      leg1Ry: 0,
      leg1Rz: addu * L.stanceWeight,
      leg_1Rx: R.hipX,
      leg_1Ry: 0,
      leg_1Rz: -addu * R.stanceWeight,
      knee1Rx: L.kneeX,
      knee_1Rx: R.kneeX,
      foot1Rx: L.footX,
      foot_1Rx: R.footX,
    };

    if (hasActiveLimbPose(opts.limbPose)) {
      applyLimbPoseToTargets(walkTg, opts.limbPose, dims, lm, { reground: true });
    }

    limbs.leg1.rotation.x = lerpAngle(limbs.leg1.rotation.x, walkTg.leg1Rx);
    limbs["leg-1"].rotation.x = lerpAngle(limbs["leg-1"].rotation.x, walkTg.leg_1Rx);
    limbs.leg1.rotation.y = lerpAngle(limbs.leg1.rotation.y || 0, walkTg.leg1Ry);
    limbs["leg-1"].rotation.y = lerpAngle(limbs["leg-1"].rotation.y || 0, walkTg.leg_1Ry);
    limbs.leg1.rotation.z = lerpAngle(limbs.leg1.rotation.z, walkTg.leg1Rz);
    limbs["leg-1"].rotation.z = lerpAngle(limbs["leg-1"].rotation.z, walkTg.leg_1Rz);

    if (limbs.knee1 && limbs["knee-1"]) {
      limbs.knee1.rotation.x = lerpAngle(limbs.knee1.rotation.x, walkTg.knee1Rx);
      limbs["knee-1"].rotation.x = lerpAngle(limbs["knee-1"].rotation.x, walkTg.knee_1Rx);
    }
    if (limbs.foot1 && limbs["foot-1"]) {
      limbs.foot1.rotation.x = lerpAngle(limbs.foot1.rotation.x, walkTg.foot1Rx);
      limbs["foot-1"].rotation.x = lerpAngle(limbs["foot-1"].rotation.x, walkTg.foot_1Rx);
    }

    limbs.arm1.rotation.x = lerpAngle(limbs.arm1.rotation.x, walkTg.arm1Rx);
    limbs["arm-1"].rotation.x = lerpAngle(limbs["arm-1"].rotation.x, walkTg.arm_1Rx);
    limbs.arm1.rotation.z = lerpAngle(limbs.arm1.rotation.z, walkTg.arm1Rz);
    limbs["arm-1"].rotation.z = lerpAngle(limbs["arm-1"].rotation.z, walkTg.arm_1Rz);
    limbs.arm1.rotation.y = lerpAngle(limbs.arm1.rotation.y || 0, walkTg.arm1Ry);
    limbs["arm-1"].rotation.y = lerpAngle(limbs["arm-1"].rotation.y || 0, walkTg.arm_1Ry);

    if (limbs.elbow1 && limbs["elbow-1"]) {
      limbs.elbow1.rotation.x = lerpAngle(limbs.elbow1.rotation.x, walkTg.elbow1Rx);
      limbs["elbow-1"].rotation.x = lerpAngle(limbs["elbow-1"].rotation.x, walkTg.elbow_1Rx);
      limbs.elbow1.rotation.z = lerpAngle(limbs.elbow1.rotation.z || 0, walkTg.elbow1Rz);
      limbs["elbow-1"].rotation.z = lerpAngle(limbs["elbow-1"].rotation.z || 0, walkTg.elbow_1Rz);
    }

    if (limbs.hand1 && limbs["hand-1"]) {
      limbs.hand1.rotation.x = lerpAngle(limbs.hand1.rotation.x, walkTg.hand1Rx);
      limbs.hand1.rotation.z = lerpAngle(limbs.hand1.rotation.z || 0, walkTg.hand1Rz);
      limbs["hand-1"].rotation.x = lerpAngle(limbs["hand-1"].rotation.x, walkTg.hand_1Rx);
      limbs["hand-1"].rotation.z = lerpAngle(limbs["hand-1"].rotation.z || 0, walkTg.hand_1Rz);
    }

    if (limbs.pelvis) {
      limbs.pelvis.position.x = lerpAngle(limbs.pelvis.position.x, walkTg.pelvisX);
      limbs.pelvis.position.y = lerpAngle(limbs.pelvis.position.y, walkTg.pelvisY);
      limbs.pelvis.rotation.z = lerpAngle(limbs.pelvis.rotation.z, walkTg.pelvisRz);
      limbs.pelvis.rotation.y = lerpAngle(limbs.pelvis.rotation.y, walkTg.pelvisRy);
      limbs.pelvis.rotation.x = lerpAngle(limbs.pelvis.rotation.x, walkTg.pelvisRx);
    }
    if (limbs.spine) {
      limbs.spine.rotation.z = lerpAngle(limbs.spine.rotation.z, walkTg.spineRz);
      limbs.spine.rotation.y = lerpAngle(limbs.spine.rotation.y, walkTg.spineRy);
      limbs.spine.rotation.x = lerpAngle(limbs.spine.rotation.x, walkTg.spineRx);
    }
    if (limbs.chest) {
      limbs.chest.rotation.z = lerpAngle(limbs.chest.rotation.z, walkTg.chestRz);
      limbs.chest.rotation.y = lerpAngle(limbs.chest.rotation.y, walkTg.chestRy);
      limbs.chest.rotation.x = lerpAngle(limbs.chest.rotation.x, walkTg.chestRx);
    }
    if (limbs.neck) {
      limbs.neck.rotation.y = lerpAngle(limbs.neck.rotation.y, walkTg.neckRy);
      limbs.neck.rotation.z = lerpAngle(limbs.neck.rotation.z, walkTg.neckRz);
    }
    if (limbs.head) {
      limbs.head.rotation.y = lerpAngle(limbs.head.rotation.y, walkTg.headRy);
      limbs.head.rotation.z = lerpAngle(limbs.head.rotation.z, walkTg.headRz);
      limbs.head.rotation.x = lerpAngle(limbs.head.rotation.x, walkTg.headRx);
    }

    return { phase, stride: Math.sin(phase) * strideAmp, bobY: walkTg.pelvisY - dims.hipY, swayX };
  }

  // Living idle stance & pose hold: gentle respiratory breathing around active fashion pose
  const breath = reduceMotion ? 0 : Math.sin(time * 1.45);
  const idleSway = reduceMotion ? 0 : Math.sin(time * 0.72) * 0.004;
  const tg = computeStaticPoseTargets(opts.pose || "standing", minArmAbduct, breath, idleSway, dims, lm);
  if (hasActiveLimbPose(opts.limbPose)) {
    applyLimbPoseToTargets(tg, opts.limbPose, dims, lm, { reground: opts.pose !== "seated" });
  }
  const damp = blendAlpha >= 0.99 ? 1.0 : Math.min(1.0, Math.max(0.14, blendAlpha));

  const dampTo = (cur, target) => cur + (target - cur) * damp;
  limbs.leg1.rotation.x = dampTo(limbs.leg1.rotation.x, tg.leg1Rx);
  limbs["leg-1"].rotation.x = dampTo(limbs["leg-1"].rotation.x, tg.leg_1Rx);
  limbs.leg1.rotation.y = dampTo(limbs.leg1.rotation.y || 0, tg.leg1Ry || 0);
  limbs["leg-1"].rotation.y = dampTo(limbs["leg-1"].rotation.y || 0, tg.leg_1Ry || 0);
  limbs.leg1.rotation.z = dampTo(limbs.leg1.rotation.z, tg.leg1Rz);
  limbs["leg-1"].rotation.z = dampTo(limbs["leg-1"].rotation.z, tg.leg_1Rz);
  if (limbs.knee1 && limbs["knee-1"]) {
    limbs.knee1.rotation.x = dampTo(limbs.knee1.rotation.x, tg.knee1Rx);
    limbs["knee-1"].rotation.x = dampTo(limbs["knee-1"].rotation.x, tg.knee_1Rx);
  }
  if (limbs.foot1 && limbs["foot-1"]) {
    limbs.foot1.rotation.x = dampTo(limbs.foot1.rotation.x, tg.foot1Rx);
    limbs["foot-1"].rotation.x = dampTo(limbs["foot-1"].rotation.x, tg.foot_1Rx);
  }
  limbs.arm1.rotation.x = dampTo(limbs.arm1.rotation.x, tg.arm1Rx);
  limbs["arm-1"].rotation.x = dampTo(limbs["arm-1"].rotation.x, tg.arm_1Rx);
  limbs.arm1.rotation.z = dampTo(limbs.arm1.rotation.z, tg.arm1Rz);
  limbs["arm-1"].rotation.z = dampTo(limbs["arm-1"].rotation.z, tg.arm_1Rz);
  limbs.arm1.rotation.y = dampTo(limbs.arm1.rotation.y || 0, tg.arm1Ry);
  limbs["arm-1"].rotation.y = dampTo(limbs["arm-1"].rotation.y || 0, tg.arm_1Ry);
  if (limbs.elbow1 && limbs["elbow-1"]) {
    const elbowOut = Math.max(0, minArmAbduct - 0.11) * 0.35;
    limbs.elbow1.rotation.x = dampTo(limbs.elbow1.rotation.x, tg.elbow1Rx);
    limbs["elbow-1"].rotation.x = dampTo(limbs["elbow-1"].rotation.x, tg.elbow_1Rx);
    limbs.elbow1.rotation.z = dampTo(limbs.elbow1.rotation.z || 0, elbowOut);
    limbs["elbow-1"].rotation.z = dampTo(limbs["elbow-1"].rotation.z || 0, -elbowOut);
  }
  if (limbs.hand1 && limbs["hand-1"]) {
    limbs.hand1.rotation.x = dampTo(limbs.hand1.rotation.x, tg.hand1Rx);
    limbs.hand1.rotation.z = dampTo(limbs.hand1.rotation.z || 0, tg.hand1Rz || 0);
    limbs["hand-1"].rotation.x = dampTo(limbs["hand-1"].rotation.x, tg.hand_1Rx);
    limbs["hand-1"].rotation.z = dampTo(limbs["hand-1"].rotation.z || 0, tg.hand_1Rz || 0);
  }
  if (limbs.pelvis) {
    limbs.pelvis.position.x = dampTo(limbs.pelvis.position.x, tg.pelvisX);
    limbs.pelvis.position.y = dampTo(limbs.pelvis.position.y, tg.pelvisY);
    limbs.pelvis.rotation.z = dampTo(limbs.pelvis.rotation.z, tg.pelvisRz);
    limbs.pelvis.rotation.y = dampTo(limbs.pelvis.rotation.y, tg.pelvisRy);
    limbs.pelvis.rotation.x = dampTo(limbs.pelvis.rotation.x, tg.pelvisRx);
  }
  if (limbs.spine) {
    limbs.spine.rotation.z = dampTo(limbs.spine.rotation.z, tg.spineRz);
    limbs.spine.rotation.y = dampTo(limbs.spine.rotation.y, tg.spineRy);
    limbs.spine.rotation.x = dampTo(limbs.spine.rotation.x, tg.spineRx);
  }
  if (limbs.chest) {
    limbs.chest.rotation.z = dampTo(limbs.chest.rotation.z, tg.chestRz);
    limbs.chest.rotation.y = dampTo(limbs.chest.rotation.y, tg.chestRy);
    limbs.chest.rotation.x = dampTo(limbs.chest.rotation.x, tg.chestRx);
  }
  if (limbs.neck) {
    limbs.neck.rotation.y = dampTo(limbs.neck.rotation.y, tg.neckRy);
    limbs.neck.rotation.z = dampTo(limbs.neck.rotation.z, tg.neckRz);
  }
  if (limbs.head) {
    limbs.head.rotation.y = dampTo(limbs.head.rotation.y, tg.headRy);
    limbs.head.rotation.z = dampTo(limbs.head.rotation.z, tg.headRz);
    limbs.head.rotation.x = dampTo(limbs.head.rotation.x, tg.headRx);
  }
  return { phase: 0, stride: 0, bobY: tg.pelvisY - dims.hipY, swayX: tg.pelvisX };
}

/**
 * Bakes a posed SkinnedMesh into a standalone static BufferGeometry in group-local
 * space (used by Cloth Lab's Avatar.jsx for zero-overhead static collision/rendering
 * and 100% compatibility with GLTFExporter, OBJExporter, and USDZExporter).
 */
export function bakeSkinnedMeshGeometry(THREE, skinnedMesh, rootGroup) {
  rootGroup.updateMatrixWorld(true);
  skinnedMesh.skeleton.update();

  const srcGeo = skinnedMesh.geometry;
  const srcPos = srcGeo.attributes.position;
  const bakedGeo = new THREE.BufferGeometry();

  const outPos = new Float32Array(srcPos.count * 3);
  const v = new THREE.Vector3();
  const invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();

  for (let i = 0; i < srcPos.count; i++) {
    v.fromBufferAttribute(srcPos, i);
    skinnedMesh.applyBoneTransform(i, v);
    v.applyMatrix4(skinnedMesh.matrixWorld).applyMatrix4(invRoot);
    outPos[i * 3] = v.x;
    outPos[i * 3 + 1] = v.y;
    outPos[i * 3 + 2] = v.z;
  }

  bakedGeo.setAttribute("position", new THREE.Float32BufferAttribute(outPos, 3));
  if (srcGeo.attributes.color) {
    bakedGeo.setAttribute("color", srcGeo.attributes.color.clone());
  }
  if (srcGeo.attributes.uv) {
    bakedGeo.setAttribute("uv", srcGeo.attributes.uv.clone());
  }
  if (srcGeo.index) {
    bakedGeo.setIndex(srcGeo.index.clone());
  }
  computeAngleWeightedNormals(THREE, bakedGeo);
  bakedGeo.computeBoundingBox();
  bakedGeo.computeBoundingSphere();
  return bakedGeo;
}

/**
 * Primary factory: builds a complete unified human mannequin.
 *
 * Options:
 * - `skinColor`: optional color override (hex number or CSS string)
 * - `hairColor`: optional hair color override
 * - `pose`: `'standing' | 'apose' | 'tpose' | 'contrapposto' | 'seated'` (default `'standing'`)
 * - `bakeStatic`: boolean — if true, bakes the posed SkinnedMesh into a plain `THREE.Mesh`
 *   and re-parents head features in world-baked coordinates (ideal for Cloth Lab exports).
 */
export function buildHumanMannequin(THREE, category = "women", measurementsOrDims = null, options = {}) {
  const lowPower = Boolean(options.lowPower);
  const preset = options.mannequin || null;
  const resolvedMorph = options.morph || preset?.morph || null;
  const resolvedSkinColor = options.skinColor != null ? options.skinColor : preset?.skinColor;
  const resolvedHairColor = options.hairColor != null ? options.hairColor : preset?.hairColor;
  const resolvedHairStyle = options.hairStyle != null ? options.hairStyle : (preset?.hairStyle || null);
  const resolvedHairType = options.hairType || preset?.hairType || "straight";
  const resolvedHairLength = options.hairLength || preset?.hairLength || "natural";
  const resolvedHairHighlight = options.hairHighlight ?? preset?.hairHighlight ?? "none";
  const resolvedHeadwear = options.headwear || preset?.headwear || "none";
  const resolvedHeadwearColor = options.headwearColor ?? preset?.headwearColor ?? null;
  const resolvedHeadwearFabric = options.headwearFabric || preset?.headwearFabric || null;
  const resolvedHeadwearLength = options.headwearLength || preset?.headwearLength || null;
  const resolvedUndercapColor = options.undercapColor ?? options.undercapHex ?? preset?.undercapColor ?? preset?.undercapHex ?? null;
  const resolvedNiqabEyeScreen = options.niqabEyeScreen != null ? options.niqabEyeScreen : preset?.niqabEyeScreen;

  const dims = computeHumanBodyDims(category, measurementsOrDims, options.landmarks, resolvedMorph);
  const skinMat = options.skinMaterial || createHumanSkinMaterial(THREE, category, resolvedSkinColor, lowPower);

  const group = new THREE.Group();
  group.name = "avatar";

  const rig = createSkeletonRig(THREE, dims);
  const bodyGeo = buildWatertightBodyGeometry(THREE, category, dims, rig.landmarks, {
    collisionSafe: options.collisionSafe ?? Boolean(options.bakeStatic),
    skipSculpt: Boolean(options.skipSculpt),
  });
  if (bodyGeo.attributes.color && skinMat && !skinMat.vertexColors) {
    skinMat.vertexColors = true;
    skinMat.needsUpdate = true;
  }

  const skinnedBody = new THREE.SkinnedMesh(bodyGeo, skinMat);
  skinnedBody.name = "humanBody";
  skinnedBody.castShadow = true;
  skinnedBody.receiveShadow = true;
  // Prevent frustum culling artifacts when bones animate away from origin
  skinnedBody.frustumCulled = false;

  group.add(rig.bones[BONE_IDX.pelvis]);
  group.add(skinnedBody);
  group.updateMatrixWorld(true);
  skinnedBody.bind(rig.skeleton);

  populateHeadFeatures(
    THREE,
    rig.limbs.head,
    dims.headH,
    category,
    resolvedHairColor,
    bodyGeo,
    rig.landmarks.headCenterY,
    lowPower,
    resolvedSkinColor,
    resolvedHairStyle,
    {
      hairType: resolvedHairType,
      hairLength: resolvedHairLength,
      hairHighlight: resolvedHairHighlight,
      headwear: resolvedHeadwear,
      headwearColor: resolvedHeadwearColor,
      headwearFabric: resolvedHeadwearFabric,
      headwearLength: resolvedHeadwearLength,
      undercapColor: resolvedUndercapColor,
      niqabEyeScreen: resolvedNiqabEyeScreen,
      headWidthScale: dims.headWidthScale,
      headDepthScale: dims.headDepthScale,
      dims,
      landmarks: rig.landmarks,
    }
  );
  applyMannequinPose(rig.limbs, options.pose || "standing", dims, options.limbPose || null);
  group.updateMatrixWorld(true);
  rig.skeleton.update();

  if (typeof options.onBindData === "function") {
    options.onBindData({
      bindGeometry: bodyGeo,
      limbs: rig.limbs,
      bones: rig.bones,
      landmarks: rig.landmarks,
      dims,
    });
  }

  if (options.bakeStatic) {
    const bakedGeo = bakeSkinnedMeshGeometry(THREE, skinnedBody, group);
    bodyGeo.dispose();

    const headWorldMatrix = new THREE.Matrix4().copy(rig.limbs.head.matrixWorld);
    const invGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const headLocalMatrix = new THREE.Matrix4().multiplyMatrices(invGroup, headWorldMatrix);

    const headContainer = new THREE.Group();
    headContainer.name = "headFeatures";
    while (rig.limbs.head.children.length > 0) {
      headContainer.add(rig.limbs.head.children[0]);
    }
    headLocalMatrix.decompose(headContainer.position, headContainer.quaternion, headContainer.scale);

    group.remove(skinnedBody);
    group.remove(rig.bones[BONE_IDX.pelvis]);

    const staticBody = new THREE.Mesh(bakedGeo, skinMat);
    staticBody.name = "humanBody";
    staticBody.castShadow = true;
    staticBody.receiveShadow = true;
    group.add(staticBody);
    group.add(headContainer);

    return {
      group,
      bodyMesh: staticBody,
      headGroup: headContainer,
      skeleton: null,
      bones: [],
      limbs: {},
      dims,
      landmarks: rig.landmarks,
      mannequinMeta: preset,
    };
  }

  return {
    group,
    bodyMesh: skinnedBody,
    headGroup: rig.limbs.head,
    skeleton: rig.skeleton,
    bones: rig.bones,
    limbs: rig.limbs,
    dims,
    landmarks: rig.landmarks,
    mannequinMeta: preset,
  };
}

/**
 * Clones every material inside a SkeletonUtils-cloned GLB hierarchy once so
 * live skin-tone tinting never mutates cached glTF assets across mounts.
 */
export function cloneGLBMaterials(scene) {
  if (!scene) return scene;
  const clonedMap = new Map();
  const cloneOne = (m) => {
    if (!m || typeof m.clone !== "function") return m;
    if (clonedMap.has(m)) return clonedMap.get(m);
    const next = m.clone();
    next.name = m.name || "";
    clonedMap.set(m, next);
    return next;
  };
  scene.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    obj.material = Array.isArray(obj.material) ? obj.material.map(cloneOne) : cloneOne(obj.material);
  });
  return scene;
}

/**
 * Applies a live skin-tone hex/int tint strictly to `StudioSkin` materials on
 * BerryStudio's Blender GLBs while leaving `StudioBasewear` and external assets intact.
 */
export function applyGLBSkinTone(THREE, scene, skinColor) {
  if (!THREE || !scene || skinColor == null) return false;
  let updated = false;
  const target = new THREE.Color(skinColor);
  scene.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m || typeof m.name !== "string") continue;
      if (m.name === "StudioSkin" || m.name.startsWith("StudioSkin")) {
        if (m.color && typeof m.color.copy === "function") {
          m.color.copy(target);
          m.needsUpdate = true;
          updated = true;
        }
      }
    }
  });
  return updated;
}

function disposeAttachedStyling(group) {
  if (!group) return;
  const mats = new Set();
  group.traverse((o) => {
    if (!o.isMesh) return;
    if (o.geometry && typeof o.geometry.dispose === "function") o.geometry.dispose();
    const list = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) {
      if (!m) continue;
      mats.add(m);
      if (m.map && typeof m.map.dispose === "function") m.map.dispose();
      if (m.bumpMap && typeof m.bumpMap.dispose === "function") m.bumpMap.dispose();
      if (m.normalMap && typeof m.normalMap.dispose === "function") m.normalMap.dispose();
    }
  });
  mats.forEach((m) => typeof m.dispose === "function" && m.dispose());
}

/**
 * Fits and attaches BerryStudio's 3D haircut & headwear geometry onto a GLB
 * humanoid's `Head` bone using real standing mesh cranial/torso bounds.
 */
export function attachGLBHeadStyling(THREE, scene, category = "women", dims = null, options = {}) {
  if (!THREE || !scene || !dims) return null;
  const headBone = findHumanoidBone(scene, "head", options.vrmBoneNames || null);
  if (!headBone) return null;

  const prev = headBone.getObjectByName("glbHeadStyling");
  if (prev) {
    headBone.remove(prev);
    disposeAttachedStyling(prev);
  }

  scene.updateMatrixWorld(true);
  const allMeshes = [];
  let hasStudioSkin = false;
  scene.traverse((m) => {
    if (!m.isMesh || !m.geometry?.attributes?.position) return;
    const matName = Array.isArray(m.material) ? (m.material[0]?.name || "") : (m.material?.name || "");
    const isSkinMat = matName === "StudioSkin" || matName.startsWith("StudioSkin");
    if (isSkinMat) hasStudioSkin = true;
    allMeshes.push({ mesh: m, isSkinMat });
  });
  const srcMeshes = hasStudioSkin ? allMeshes.filter((e) => e.isSkinMat) : allMeshes;
  if (!srcMeshes.length) return null;

  const v = new THREE.Vector3();
  const minHeadYThreshold = dims.H * 0.84;
  let mnX = Infinity, mxX = -Infinity, mxY = -Infinity, mnZ = Infinity, mxZ = -Infinity;
  let headPts = 0;

  for (const { mesh } of srcMeshes) {
    const pos = mesh.geometry.attributes.position;
    const armW = computeSkinnedArmWeights(mesh);
    const mw = mesh.matrixWorld;
    for (let i = 0; i < pos.count; i++) {
      if (armW && armW[i] > 0.35) continue;
      if (mesh.isSkinnedMesh && typeof mesh.getVertexPosition === "function") {
        mesh.getVertexPosition(i, v).applyMatrix4(mw);
      } else {
        v.fromBufferAttribute(pos, i).applyMatrix4(mw);
      }
      const vx = v.x - scene.position.x;
      const vy = v.y - scene.position.y;
      const vz = v.z - scene.position.z;
      if (vy >= minHeadYThreshold) {
        if (vx < mnX) mnX = vx;
        if (vx > mxX) mxX = vx;
        if (vy > mxY) mxY = vy;
        if (vz < mnZ) mnZ = vz;
        if (vz > mxZ) mxZ = vz;
        headPts++;
      }
    }
  }
  if (!headPts) return null;

  const fallbackHeadH = dims.headH || dims.H * 0.132;
  const glbHeadCenterX = 0.5 * (mnX + mxX);
  let noseTipZ = -Infinity;
  let noseTipY = NaN;
  const noseHalfX = Math.max(0.018, fallbackHeadH * 0.16);
  const noseMinY = mxY - fallbackHeadH * 1.15;
  const noseMaxY = mxY - fallbackHeadH * 0.38;
  for (const { mesh } of srcMeshes) {
    const pos = mesh.geometry.attributes.position;
    const armW = computeSkinnedArmWeights(mesh);
    const mw = mesh.matrixWorld;
    for (let i = 0; i < pos.count; i++) {
      if (armW && armW[i] > 0.35) continue;
      if (mesh.isSkinnedMesh && typeof mesh.getVertexPosition === "function") {
        mesh.getVertexPosition(i, v).applyMatrix4(mw);
      } else {
        v.fromBufferAttribute(pos, i).applyMatrix4(mw);
      }
      const vx = v.x - scene.position.x;
      const vy = v.y - scene.position.y;
      const vz = v.z - scene.position.z;
      if (vy >= noseMinY && vy <= noseMaxY && Math.abs(vx - glbHeadCenterX) < noseHalfX && vz > noseTipZ) {
        noseTipZ = vz;
        noseTipY = vy;
      }
    }
  }
  const isMaleGLB = category === "men" || category === "boys";
  const hasNose = Number.isFinite(noseTipY);
  const dNose = hasNose ? Math.max(0.06, mxY - noseTipY) : null;
  const glbHeadH = hasNose
    ? clamp(dNose * (isMaleGLB ? 1.50 : 1.42), fallbackHeadH * 0.88, fallbackHeadH * 1.16)
    : clamp(mxY - minHeadYThreshold, fallbackHeadH * 0.90, fallbackHeadH * 1.08);
  const glbHeadCenterY = mxY - glbHeadH * 0.50;
  const glbHeadCenterZ = 0.5 * (mnZ + mxZ);
  const glbHeadWidthScale = clamp((mxX - mnX) / glbHeadH, 0.68, 0.96);
  const glbHeadDepthScale = clamp((mxZ - mnZ) / glbHeadH, 0.78, 1.08);
  const eyeYOverride = hasNose ? ((mxY - dNose * (isMaleGLB ? 0.780 : 0.685)) - glbHeadCenterY) : null;
  const mouthYOverride = hasNose ? ((mxY - dNose * (isMaleGLB ? 1.255 : 1.155)) - glbHeadCenterY) : null;
  const hairlineOffsetFrac = isMaleGLB ? -0.052 : -0.036;

  const posFlat = [];
  const idxFlat = [];
  for (const { mesh } of allMeshes) {
    const pos = mesh.geometry.attributes.position;
    const idx = mesh.geometry.index;
    const armW = computeSkinnedArmWeights(mesh);
    const mw = mesh.matrixWorld;
    const vOffset = Math.floor(posFlat.length / 3);
    const keep = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const excluded = armW && armW[i] > 0.35;
      keep[i] = excluded ? 0 : 1;
      if (mesh.isSkinnedMesh && typeof mesh.getVertexPosition === "function") {
        mesh.getVertexPosition(i, v).applyMatrix4(mw);
      } else {
        v.fromBufferAttribute(pos, i).applyMatrix4(mw);
      }
      posFlat.push(
        v.x - scene.position.x - glbHeadCenterX,
        v.y - scene.position.y,
        v.z - scene.position.z - glbHeadCenterZ
      );
    }
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx.getX(t * 3) : t * 3;
      const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      if (keep[a] && keep[b] && keep[c]) {
        idxFlat.push(vOffset + a, vOffset + b, vOffset + c);
      }
    }
  }

  const tempBodyGeo = new THREE.BufferGeometry();
  tempBodyGeo.setAttribute("position", new THREE.Float32BufferAttribute(posFlat, 3));
  if (idxFlat.length) tempBodyGeo.setIndex(idxFlat);

  const anchor = new THREE.Group();
  anchor.name = "glbHeadStyling";

  populateHeadFeatures(
    THREE,
    anchor,
    glbHeadH,
    category,
    options.hairColor ?? null,
    tempBodyGeo,
    glbHeadCenterY,
    Boolean(options.lowPower),
    options.skinColor ?? null,
    options.hairStyle ?? null,
    {
      hairType: options.hairType || "straight",
      hairLength: options.hairLength || "natural",
      hairHighlight: options.hairHighlight || "none",
      headwear: options.headwear || "none",
      headwearColor: options.headwearColor ?? null,
      headwearFabric: options.headwearFabric || null,
      headwearLength: options.headwearLength || null,
      undercapColor: options.undercapColor ?? null,
      niqabEyeScreen: options.niqabEyeScreen ?? null,
      headWidthScale: glbHeadWidthScale,
      headDepthScale: glbHeadDepthScale,
      eyeYOverride,
      mouthYOverride,
      eyeXScale: hasNose ? (isMaleGLB ? 0.96 : 1.03) : 1.0,
      eyeWidthScale: hasNose ? (isMaleGLB ? 0.98 : 1.05) : 1.0,
      eyeHeightScale: hasNose ? (isMaleGLB ? 0.90 : 1.04) : 1.0,
      browThicknessScale: hasNose ? (isMaleGLB ? 1.22 : 1.18) : 1.0,
      lipDepthScale: isMaleGLB ? 1.18 : 1.24,
      hairlineOffsetFrac,
      skullLoftBoost: 0.028,
      lipClearanceFrac: 0.0026,
      lipDomeFrac: 0.0036,
      dims,
      skipFacialFeatures: options.skipFacialFeatures !== undefined ? Boolean(options.skipFacialFeatures) : !hasStudioSkin,
    }
  );
  tempBodyGeo.dispose();

  const anchorWorld = new THREE.Matrix4().makeTranslation(
    scene.position.x + glbHeadCenterX,
    scene.position.y + glbHeadCenterY,
    scene.position.z + glbHeadCenterZ
  );
  const localMat = headBone.matrixWorld.clone().invert().multiply(anchorWorld);
  localMat.decompose(anchor.position, anchor.quaternion, anchor.scale);
  headBone.add(anchor);
  headBone.updateMatrixWorld(true);
  return anchor;
}
