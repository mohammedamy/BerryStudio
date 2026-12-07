import { computeMannequinPoseJoints } from '../body/collisionRig.js'

// Initial 3D placement heuristics — one per piece role, driven by the same
// computeBodyDims() + pose kinematics the sculpted human avatar uses so every
// piece starts cleanly OUTSIDE the posed body (torso, breasts/pecs, hips,
// bilateral thighs/calves, and posed upper arms/elbows/forearms) at frame 0.
const cm = (v) => v * 0.01
const lerp = (a, b, t) => a + (b - a) * t
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function lerp3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]
}

function resolvePlacementPoseJoints(dims, pose, poseOpts) {
  if (poseOpts?.poseJoints) return poseOpts.poseJoints
  const lp = poseOpts?.limbPose
  const trunkNeutral = lp && typeof lp === 'object'
    ? { ...lp, torso_twist: 0, torso_bend: 0, torso_tilt: 0, head_yaw: 0, head_pitch: 0, head_roll: 0 }
    : null
  return computeMannequinPoseJoints(dims, pose, trunkNeutral, { reground: false })
}

function unitVec(dx, dy, dz) {
  const l = Math.hypot(dx, dy, dz)
  return l > 1e-8 ? [dx / l, dy / l, dz / l] : [0, -1, 0]
}

// Singularity-free minimal-rotation transport (Rodrigues) from `fromDir` to `toDir`
function transportVec(v, fromDir, toDir) {
  const a = unitVec(fromDir[0], fromDir[1], fromDir[2])
  const b = unitVec(toDir[0], toDir[1], toDir[2])
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  if (c > 0.999999) return [v[0], v[1], v[2]]
  if (c < -0.9999) return [-v[0], -v[1], v[2]]
  const ax = a[1] * b[2] - a[2] * b[1]
  const ay = a[2] * b[0] - a[0] * b[2]
  const az = a[0] * b[1] - a[1] * b[0]
  const k = 1 / (1 + c)
  const cxv = [
    ay * v[2] - az * v[1],
    az * v[0] - ax * v[2],
    ax * v[1] - ay * v[0],
  ]
  const d = (ax * v[0] + ay * v[1] + az * v[2]) * k
  return [
    v[0] * c + cxv[0] + ax * d,
    v[1] * c + cxv[1] + ay * d,
    v[2] * c + cxv[2] + az * d,
  ]
}

function orthonormalPerpBasis(dir, rawOut, rawFront) {
  const d = unitVec(dir[0], dir[1], dir[2])
  const dotOD = rawOut[0] * d[0] + rawOut[1] * d[1] + rawOut[2] * d[2]
  let ox = rawOut[0] - d[0] * dotOD
  let oy = rawOut[1] - d[1] * dotOD
  let oz = rawOut[2] - d[2] * dotOD
  let oLen = Math.hypot(ox, oy, oz)
  if (oLen < 1e-6) {
    const fb = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    ox = fb[1] * d[2] - fb[2] * d[1]
    oy = fb[2] * d[0] - fb[0] * d[2]
    oz = fb[0] * d[1] - fb[1] * d[0]
    oLen = Math.hypot(ox, oy, oz) || 1
  }
  const out = [ox / oLen, oy / oLen, oz / oLen]
  const dotFD = rawFront[0] * d[0] + rawFront[1] * d[1] + rawFront[2] * d[2]
  const dotFO = rawFront[0] * out[0] + rawFront[1] * out[1] + rawFront[2] * out[2]
  let fx = rawFront[0] - d[0] * dotFD - out[0] * dotFO
  let fy = rawFront[1] - d[1] * dotFD - out[1] * dotFO
  let fz = rawFront[2] - d[2] * dotFD - out[2] * dotFO
  let fLen = Math.hypot(fx, fy, fz)
  if (fLen < 1e-6) {
    fx = out[1] * d[2] - out[2] * d[1]
    fy = out[2] * d[0] - out[0] * d[2]
    fz = out[0] * d[1] - out[1] * d[0]
    fLen = Math.hypot(fx, fy, fz) || 1
  }
  return { out, front: [fx / fLen, fy / fLen, fz / fLen] }
}

// Bilateral outer leg-pair silhouette radius BELOW the hip. Both legs sit side
// by side at X = ±hipPivotX (~0.45*hipR) with radius `thighR`, reaching
// |X| = hipPivotX + thighR (~0.98*hipR) down the thighs and ~0.83*hipR at the
// knees/calves. Keeping `radiusBelowHip` outside that bilateral outer envelope
// prevents dresses, tunics, robes, and skirts from spawning inside the thighs.
export function radiusBelowHip(dims, worldY) {
  const { hipY, hipR, thighR, legLen, female } = dims
  const hipPivotX = hipR * (female ? 0.45 : 0.47)
  const outerThighR = Math.max(hipR * 0.96, hipPivotX + thighR * 1.02)
  const outerKneeR = Math.max(hipR * 0.82, hipPivotX + thighR * 0.72)
  const outerAnkleR = Math.max(thighR * 1.18, hipPivotX + thighR * 0.50)

  const yThigh = hipY - legLen * 0.28
  const yKnee = hipY - legLen * 0.56
  const yAnkle = hipY - legLen * 0.95

  if (worldY >= hipY) return hipR * 1.02
  if (worldY >= yThigh) return lerp(hipR * 1.02, outerThighR, (hipY - worldY) / Math.max(1e-4, hipY - yThigh))
  if (worldY >= yKnee) return lerp(outerThighR, outerKneeR, (yThigh - worldY) / Math.max(1e-4, yThigh - yKnee))
  if (worldY >= yAnkle) return lerp(outerKneeR, outerAnkleR, (yKnee - worldY) / Math.max(1e-4, yKnee - yAnkle))
  return outerAnkleR
}

export function radiusAtHeight(dims, worldY) {
  const { hipY, shoulderY, span, chestR, waistR, hipR, female, kid } = dims
  const yWaist = hipY + span * 0.44
  const yChest = hipY + span * 0.76
  const yShoulder = shoulderY - span * 0.03
  const hipEff = hipR * 1.02
  const chestEff = (!female && !kid) ? chestR * 1.06 : chestR * 1.02

  if (worldY <= hipY) return radiusBelowHip(dims, worldY)
  if (worldY <= yWaist) return lerp(hipEff, waistR, (worldY - hipY) / (yWaist - hipY))
  if (worldY <= yChest) return lerp(waistR, chestEff, (worldY - yWaist) / (yChest - yWaist))
  if (worldY <= yShoulder) return lerp(chestEff, chestEff * 0.96, (worldY - yChest) / (yShoulder - yChest))
  return chestEff * 0.92
}

// Curves lower skirt/dress hems forward over the lap & knees when `pose === 'seated'`
// so full-length dresses, skirts, thobes, and abayas start above the horizontal thighs
// instead of slicing vertically through them.
function applySeatedSkirtDrape(x, worldY, z, dims, zSign, pose) {
  if (pose !== 'seated' || worldY >= dims.hipY + 0.02) return [x, worldY, z]
  const hipPivotY = dims.hipY - dims.span * 0.04
  const ankleY = Math.max(0.054, dims.H * 0.047)
  const thighLen = Math.max(0.25, hipPivotY - ankleY) * 0.53
  const drop = (dims.hipY + 0.02) - worldY

  if (zSign >= 0) {
    const lapReach = Math.min(thighLen + dims.thighR * 0.55, drop)
    const shinDrop = Math.max(0, drop - thighLen)
    const lapY = hipPivotY + dims.thighR * 1.18 - shinDrop
    return [x, Math.max(worldY, lapY), z + lapReach]
  }
  // Back panel curves under the glutes and forward along the underside/sides of the lap
  const underHipY = hipPivotY - dims.thighR * 1.16
  if (worldY >= underHipY) return [x, worldY, z]
  const underDrop = underHipY - worldY
  const fwd = Math.min(thighLen * 0.92, underDrop)
  const shinDrop = Math.max(0, underDrop - thighLen * 0.92)
  return [x, underHipY - shinDrop, z + fwd]
}

function computeSmoothedRowHalfWidths(positions2D, minY, panelHeightCm, cx) {
  const ROW_BINS = 14
  const binHalfW = new Float32Array(ROW_BINS)
  for (const [x, y] of positions2D) {
    const b = clamp(Math.floor(((y - minY) / panelHeightCm) * (ROW_BINS - 1)), 0, ROW_BINS - 1)
    const hw = Math.abs(x - cx)
    if (hw > binHalfW[b]) binHalfW[b] = hw
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let b = 0; b < ROW_BINS; b++) {
      if (binHalfW[b] <= 0) {
        const prev = b > 0 ? binHalfW[b - 1] : 0
        const next = b + 1 < ROW_BINS ? binHalfW[b + 1] : 0
        binHalfW[b] = prev > 0 && next > 0 ? 0.5 * (prev + next) : Math.max(prev, next)
      }
    }
  }
  const midIdx = Math.floor(ROW_BINS * 0.5)
  if (binHalfW[ROW_BINS - 4] >= binHalfW[midIdx] * 0.92) {
    for (let b = ROW_BINS - 3; b < ROW_BINS; b++) {
      if (binHalfW[b] < binHalfW[b - 1] * 0.88) binHalfW[b] = binHalfW[b - 1]
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(binHalfW)
    for (let b = 1; b < ROW_BINS - 1; b++) {
      next[b] = 0.25 * binHalfW[b - 1] + 0.5 * binHalfW[b] + 0.25 * binHalfW[b + 1]
    }
    binHalfW.set(next)
  }
  return binHalfW
}

function sampleRowHalfW(binHalfW, yCm, minY, panelHeightCm, fallback = 0) {
  if (!binHalfW) return fallback
  const bF = clamp(((yCm - minY) / Math.max(1e-4, panelHeightCm)) * (binHalfW.length - 1), 0, binHalfW.length - 1)
  const b0 = Math.floor(bF)
  const b1 = Math.min(binHalfW.length - 1, b0 + 1)
  return lerp(binHalfW[b0], binHalfW[b1], bF - b0)
}

function sampleFlaredSkirtRadius(rCurrent, dims, worldY, yCm, minY, panelHeightCm, binHalfW) {
  const rowHalfW = binHalfW ? sampleRowHalfW(binHalfW, yCm, minY, panelHeightCm, 0) : 0
  if (!binHalfW || worldY >= dims.hipY - dims.span * 0.04) {
    return { r: rCurrent, rowHalfW, startFlare: 0 }
  }
  const naturalR = cm(rowHalfW) / (Math.PI * 0.5 * 0.96)
  const dropFrac = clamp((dims.hipY - worldY) / Math.max(0.25, dims.legLen), 0, 1)
  const flareCeiling = dims.hipR * lerp(1.18, 1.52, smoothstep(0.05, 0.85, dropFrac))
  const targetR = Math.min(naturalR, flareCeiling)
  const startFlare = smoothstep(dims.hipY - dims.span * 0.04, dims.hipY - dims.span * 0.24, worldY)
  return { r: lerp(rCurrent, Math.max(rCurrent, targetR), startFlare), rowHalfW, startFlare }
}

function computeTopShoulderProfile(positions2D, minX, maxX, minY, cx, splitSide) {
  const BINS = 16
  const binTopY = new Float32Array(BINS).fill(Infinity)
  const spanX = Math.max(1e-4, splitSide !== 0 ? (maxX - minX) : Math.max(Math.abs(minX - cx), Math.abs(maxX - cx)))
  for (const [x, y] of positions2D) {
    const absX = Math.abs(x - cx)
    const b = clamp(Math.floor((absX / spanX) * (BINS - 1)), 0, BINS - 1)
    if (y < binTopY[b]) binTopY[b] = y
  }
  for (let pass = 0; pass < 4; pass++) {
    for (let b = 0; b < BINS; b++) {
      if (!Number.isFinite(binTopY[b])) {
        const prev = b > 0 && Number.isFinite(binTopY[b - 1]) ? binTopY[b - 1] : Infinity
        const next = b + 1 < BINS && Number.isFinite(binTopY[b + 1]) ? binTopY[b + 1] : Infinity
        if (Number.isFinite(prev) && Number.isFinite(next)) binTopY[b] = 0.5 * (prev + next)
        else if (Number.isFinite(prev)) binTopY[b] = prev
        else if (Number.isFinite(next)) binTopY[b] = next
      }
    }
  }
  for (let b = 0; b < BINS; b++) {
    if (!Number.isFinite(binTopY[b])) binTopY[b] = minY
  }
  // Monotonic clamping prevents isolated deep V-neck inner vertices from pulling
  // adjacent shoulder-strap columns upward.
  return { binTopY, spanX }
}

function sampleTopShoulderY(profile, absX, fallbackY) {
  if (!profile) return fallbackY
  const { binTopY, spanX } = profile
  const f = clamp((absX / spanX) * (binTopY.length - 1), 0, binTopY.length - 1)
  const b0 = Math.floor(f)
  const b1 = Math.min(binTopY.length - 1, b0 + 1)
  return lerp(binTopY[b0], binTopY[b1], f - b0)
}

export function placeTorsoPanel(positions2D, dims, { zSign, easeFactor = 1.12, angleSpan = Math.PI * 0.94, pose = 'standing', splitSide = 0, princessSide = 0, hint = null } = {}) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const panelHeightCm = Math.max(1, maxY - minY)
  let topMinX = Infinity, topMaxX = -Infinity, botMinX = Infinity, botMaxX = -Infinity
  const topBandY = minY + Math.max(2.5, panelHeightCm * 0.16)
  for (const [x, y] of positions2D) {
    if (y <= topBandY) {
      if (x < topMinX) topMinX = x
      if (x > topMaxX) topMaxX = x
    }
    if (y >= maxY - 2.5) {
      if (x < botMinX) botMinX = x
      if (x > botMaxX) botMaxX = x
    }
  }
  const topSpan = Number.isFinite(topMaxX - topMinX) ? (topMaxX - topMinX) : (maxX - minX)
  const botSpan = Number.isFinite(botMaxX - botMinX) ? (botMaxX - botMinX) : (maxX - minX)
  const isLeotardFull = splitSide === 0
    && (
      (Boolean(hint?.isLeotardBody) && panelHeightCm > 32)
      || (
        panelHeightCm > 46
        && (panelHeightCm / Math.max(0.2, dims.span * 100)) > 1.06
        && (panelHeightCm / Math.max(0.2, dims.span * 100)) < 1.52
        && botSpan < Math.max(1, maxX - minX) * 0.55
      )
    )
  const isSecondSkin = Boolean(hint?.isFittedIntimate || hint?.isSportBra)
  const isFitted = !isSecondSkin && Boolean(hint?.isStretchFitted && !hint?.isLooseGarment)
  const isTailored = !isSecondSkin && !isFitted && Boolean(hint?.isTailoredBodice && !hint?.isLooseGarment)
  const isLooseTorso = !isLeotardFull && !isSecondSkin && !isFitted && !isTailored && panelHeightCm > 48 && (hint?.isLooseGarment || botSpan > Math.max(1, topSpan) * 1.18)
  const topWorldY = dims.shoulderY + dims.span * (isLeotardFull ? 0.026 : (dims.kid ? 0.036 : 0.024))
  const waistWorldY = dims.hipY + dims.span * 0.44
  const zScale = dims.female ? 0.78 : 0.82
  const cx = splitSide > 0
    ? (Number.isFinite(minX) ? minX : 0)
    : splitSide < 0
      ? (Number.isFinite(maxX) ? maxX : 0)
      : (minX < -1e-2 && maxX > 1e-2 && Math.abs(minX + maxX) < (maxX - minX) * 0.25)
        ? 0
        : (Number.isFinite(minX) && Number.isFinite(maxX) ? (minX + maxX) / 2 : 0)
  const halfSpanCm = splitSide !== 0 ? Math.max(0, maxX - minX) : Math.max(0, (maxX - minX) * 0.5)
  const useRowWidth = !isLeotardFull && princessSide === 0
  const binHalfW = useRowWidth ? computeSmoothedRowHalfWidths(positions2D, minY, panelHeightCm, cx) : null
  const ROW_BINS_PR = 14
  let prMinBins = null
  let prMaxBins = null
  if (princessSide !== 0) {
    prMinBins = new Float32Array(ROW_BINS_PR).fill(Infinity)
    prMaxBins = new Float32Array(ROW_BINS_PR).fill(-Infinity)
    for (const [x, y] of positions2D) {
      const b = clamp(Math.floor(((y - minY) / panelHeightCm) * (ROW_BINS_PR - 1)), 0, ROW_BINS_PR - 1)
      if (x < prMinBins[b]) prMinBins[b] = x
      if (x > prMaxBins[b]) prMaxBins[b] = x
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let b = 0; b < ROW_BINS_PR; b++) {
        if (!Number.isFinite(prMinBins[b])) {
          const prev = b > 0 && Number.isFinite(prMinBins[b - 1]) ? prMinBins[b - 1] : minX
          const next = b + 1 < ROW_BINS_PR && Number.isFinite(prMinBins[b + 1]) ? prMinBins[b + 1] : minX
          prMinBins[b] = 0.5 * (prev + next)
        }
        if (!Number.isFinite(prMaxBins[b])) {
          const prev = b > 0 && Number.isFinite(prMaxBins[b - 1]) ? prMaxBins[b - 1] : maxX
          const next = b + 1 < ROW_BINS_PR && Number.isFinite(prMaxBins[b + 1]) ? prMaxBins[b + 1] : maxX
          prMaxBins[b] = 0.5 * (prev + next)
        }
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      const nMin = new Float32Array(prMinBins)
      const nMax = new Float32Array(prMaxBins)
      for (let b = 1; b < ROW_BINS_PR - 1; b++) {
        nMin[b] = 0.25 * prMinBins[b - 1] + 0.5 * prMinBins[b] + 0.25 * prMinBins[b + 1]
        nMax[b] = 0.25 * prMaxBins[b - 1] + 0.5 * prMaxBins[b] + 0.25 * prMaxBins[b + 1]
      }
      prMinBins.set(nMin)
      prMaxBins.set(nMax)
    }
  }
  const topProfile = computeTopShoulderProfile(positions2D, minX, maxX, minY, cx, splitSide)
  const maxDropCm = Math.max(20, (topWorldY - 0.025) * 100)
  const yScale = (Number.isFinite(maxY) && maxY > maxDropCm && minY >= -1)
    ? maxDropCm / Math.max(1e-4, maxY)
    : 1.0
  return positions2D.map(([xCm, yCm]) => {
    const rawWorldY = hint?.sewnToSkirtWaist
      ? lerp(topWorldY, waistWorldY, clamp((yCm - minY) / panelHeightCm, 0, 1))
      : (topWorldY - cm(yCm * yScale))
    const crotchFloorY = isLeotardFull ? (dims.hipY - dims.span * 0.146) : 0.02
    const worldYBase = Math.max(crotchFloorY, rawWorldY)
    const hipBlend = smoothstep(dims.hipY + dims.span * 0.12, dims.hipY - dims.span * 0.08, worldYBase)
    const hemFlare = isLooseTorso ? smoothstep(dims.hipY - dims.span * 0.32, 0.12, worldYBase) * 0.075 : 0
    const lowerEase = princessSide !== 0
      ? (isSecondSkin ? Math.max(easeFactor, 1.032) : ((isFitted || isTailored) ? Math.max(easeFactor, 1.046) : Math.max(easeFactor, lerp(easeFactor, 1.13, hipBlend))))
      : (easeFactor + hemFlare)
    const extraSculpt = (!dims.kid && !dims.female) ? dims.chestR * 0.05 : (dims.female && !dims.kid ? dims.chestR * 0.04 : 0)
    const upperSideBoost = isSecondSkin ? 0 : (extraSculpt * 0.85 + dims.chestR * 0.03) * smoothstep(dims.hipY + dims.span * 0.62, dims.hipY + dims.span * 0.88, worldYBase)
    const rBody = radiusAtHeight(dims, worldYBase) + upperSideBoost
    const flared = (isSecondSkin || isTailored || isFitted)
      ? { r: rBody * lowerEase, rowHalfW: halfSpanCm, startFlare: 0 }
      : sampleFlaredSkirtRadius(rBody * lowerEase, dims, worldYBase, yCm, minY, panelHeightCm, binHalfW)
    const r = flared.r
    const rowHalfW = Math.max(1e-2, flared.rowHalfW || halfSpanCm)
    const startFlare = flared.startFlare
    const effZScale = isSecondSkin
      ? (dims.female ? 0.74 : 0.78)
      : ((isFitted || isTailored) ? lerp(dims.female ? 0.74 : 0.79, 0.82, hipBlend) : lerp(zScale, isLooseTorso ? 0.99 : 0.94, hipBlend))
    let theta
    if (princessSide !== 0) {
      const bF = clamp(((yCm - minY) / panelHeightCm) * (ROW_BINS_PR - 1), 0, ROW_BINS_PR - 1)
      const b0 = Math.floor(bF)
      const b1 = Math.min(ROW_BINS_PR - 1, b0 + 1)
      const rMin = lerp(prMinBins[b0], prMinBins[b1], bF - b0)
      const rMax = lerp(prMaxBins[b0], prMaxBins[b1], bF - b0)
      const u = clamp((xCm - rMin) / Math.max(1e-4, rMax - rMin), 0, 1)
      const uLat = princessSide > 0 ? u : (1 - u)
      const dyTop = Math.max(0, yCm - minY)
      const thetaInner = lerp(0.15 * Math.PI, 0.21 * Math.PI, smoothstep(0, 14, dyTop))
      const thetaOuter = lerp(0.37 * Math.PI, 0.50 * Math.PI, smoothstep(0, 9.5, dyTop))
      theta = princessSide * lerp(thetaInner, thetaOuter, uLat)
    } else {
      const rowCircMin = Math.max(cm(rowHalfW) * 1.06, Math.PI * r * (1 + effZScale) * 0.5)
      const flaredHalfCirc = Math.min(rowCircMin, Math.max(cm(rowHalfW) * (angleSpan / (Math.PI * 0.5)) * 0.98, cm(rowHalfW) * 1.04))
      const halfCirc = startFlare > 0 ? lerp(rowCircMin, flaredHalfCirc, startFlare) : rowCircMin
      theta = clamp((cm(xCm - cx) / Math.max(1e-4, halfCirc)) * angleSpan, -Math.PI * 0.50, Math.PI * 0.50)
    }
    const colTopY = sampleTopShoulderY(topProfile, Math.abs(xCm - cx), minY)
    const hasCollarGarment = Boolean(hint?.hasCollarInGarment)
    const colIsUpperShoulder = smoothstep(13.5, 9.0, colTopY - minY)
    const dyFromShoulder = Math.max(0, yCm - colTopY)
    const shNearSeam = smoothstep(hasCollarGarment ? 10.5 : 7.5, 0.0, dyFromShoulder) * colIsUpperShoulder
    const onSeamEdge = smoothstep(2.4, 0.0, dyFromShoulder) * colIsUpperShoulder
    const xNeckSeam = dims.neckR * (dims.kid ? 1.54 : (dims.female ? 1.56 : 1.60))
    let shoulderTheta
    let x
    if (princessSide === 0 && hint?.shoulderInnerXCm != null && hint?.shoulderOuterXCm > hint.shoulderInnerXCm + 0.4) {
      const baseAbsX = Math.abs(r * Math.sin(theta))
      const rowCircMinSh = Math.max(cm(rowHalfW) * 1.06, Math.PI * r * (1 + effZScale) * 0.5)
      const flaredHalfCircSh = Math.min(rowCircMinSh, Math.max(cm(rowHalfW) * (angleSpan / (Math.PI * 0.5)) * 0.98, cm(rowHalfW) * 1.04))
      const halfCircSh = startFlare > 0 ? lerp(rowCircMinSh, flaredHalfCircSh, startFlare) : rowCircMinSh
      const innerTheta = clamp((cm(hint.shoulderInnerXCm) / Math.max(1e-4, halfCircSh)) * angleSpan, 0, Math.PI * 0.5)
      const innerBaseAbsX = r * Math.sin(innerTheta)
      const rawDx = xCm - cx
      const absDxCm = Math.abs(rawDx)
      const sgnX = rawDx > 1e-4 ? 1 : (rawDx < -1e-4 ? -1 : (splitSide || 1))
      let seamTargetAbsX
      if (absDxCm <= hint.shoulderInnerXCm) {
        let uIn = absDxCm / Math.max(0.35, hint.shoulderInnerXCm)
        if (hint?.hasOpenLapelGorge) {
          const gorgeFloor = smoothstep(8.8, 1.5, yCm - minY) * 0.86
          uIn = Math.max(uIn, gorgeFloor)
        }
        seamTargetAbsX = uIn * xNeckSeam
      } else {
        seamTargetAbsX = xNeckSeam + Math.max(0, r - xNeckSeam) * clamp((baseAbsX - innerBaseAbsX) / Math.max(0.02, r - innerBaseAbsX), 0, 1)
      }
      const absX = lerp(baseAbsX, seamTargetAbsX, shNearSeam)
      x = sgnX * absX
      shoulderTheta = Math.asin(clamp(x / Math.max(0.06, r), -1, 1))
    } else {
      // Fallback when shoulder edge bounds are unavailable: glide narrow jacket necklines outside xNeckSeam.
      const cutDropBlend = smoothstep(1.4, 3.2, colTopY - minY)
      const minSeamTheta = Math.asin(clamp(xNeckSeam / Math.max(0.08, r), 0.12, 0.56))
      const effAngleMax = Math.abs(theta)
      const shiftedMag = effAngleMax < 0.50 * Math.PI
        ? minSeamTheta + (0.50 * Math.PI - minSeamTheta) * (effAngleMax / (0.50 * Math.PI))
        : effAngleMax
      shoulderTheta = lerp(theta, Math.sign(theta || 1) * Math.max(effAngleMax, shiftedMag), shNearSeam * cutDropBlend * smoothstep(0.02, 0.08, effAngleMax))
      x = r * Math.sin(shoulderTheta)
    }
    const outNeckX = smoothstep(xNeckSeam * 0.72, xNeckSeam * 0.99, Math.abs(x))
    // Collared garments keep the lift continuous across center front (no rectangular notch).
    const notCenterLine = hasCollarGarment ? 1 : smoothstep(0.8, 2.2, Math.abs(xCm - cx))
    const collarDropLift = Math.min(hasCollarGarment ? 0.062 : 0.044, Math.max(0, colTopY - minY - (hasCollarGarment ? 1.0 : 1.5)) * (hasCollarGarment ? 0.0068 : 0.0055)) * shNearSeam * (notCenterLine + (colIsUpperShoulder > 0.5 ? 0.35 * (1 - notCenterLine) : 0))
    const shSlope = smoothstep(0.14 * Math.PI, 0.46 * Math.PI, Math.abs(shoulderTheta))
    const baseShoulderY = worldYBase + collarDropLift - dims.span * 0.014 * shNearSeam * shSlope
    // Lift the upper shoulder seam onto the sculpted mannequin's anatomical trapezius-to-acromion
    // crest (+12.0..12.8% span at neck root -> +4.4..5.2% span at outer shoulder) so front/back seams
    // weld near z ~ 0 strictly outside and above the trapezius envelope.
    const shFracX = clamp(Math.abs(x) / Math.max(0.10, dims.shoulderHalf), 0, 1)
    const trapRidgeY = dims.shoulderY + dims.span * lerp(
      dims.kid ? 0.128 : 0.120,
      dims.kid ? 0.052 : 0.044,
      smoothstep(0.36, 0.92, shFracX),
    )
    const trapLiftBlend = isLeotardFull ? 0 : (shNearSeam * smoothstep(xNeckSeam * 0.52, xNeckSeam * 0.96, Math.abs(x)))
    const throatSpan = (hasCollarGarment && hint?.garmentCollarStyle !== 'camp') ? (dims.kid ? 0.072 : 0.064) : (dims.kid ? 0.032 : 0.026)
    const throatRimLift = isLeotardFull ? 0 : (shNearSeam * (1 - outNeckX) * dims.span * throatSpan)
    const worldY = lerp(baseShoulderY + throatRimLift, Math.max(baseShoulderY, trapRidgeY - cm(dyFromShoulder) * 0.85), trapLiftBlend)
    const shArch = onSeamEdge * outNeckX
    const excessRatio = isLooseTorso ? (cm(halfSpanCm) / Math.max(0.14, Math.PI * r * 0.5)) : 1.0
    const waveDrop = isLooseTorso ? smoothstep(dims.hipY + dims.span * 0.16, dims.hipY - dims.span * 0.45, worldYBase) : 0
    const zDrapeWave = excessRatio > 1.35
      ? (1 + 0.08 * Math.min(1.0, excessRatio - 1.35) * waveDrop * (0.5 - 0.5 * Math.cos(shoulderTheta * 6.0)))
      : 1.0
    const zBase = zSign * r * effZScale * Math.cos(shoulderTheta) * zDrapeWave
    const neckTuck = shNearSeam * (1 - outNeckX) * smoothstep(dims.shoulderY + dims.span * 0.015, dims.shoulderY + dims.span * 0.075, worldY)
    const neckGuardZ = zSign * Math.max(dims.neckR * 1.26, Math.sqrt(Math.max(0, Math.pow(dims.neckR * 1.24 + 0.014, 2) - x * x)))
    const zWithNeckTuck = lerp(zBase, neckGuardZ, neckTuck * 0.88)
    const rawZ = zWithNeckTuck * lerp(1.0, 0.03, shArch)
    const upperTorsoZone = smoothstep(dims.hipY + dims.span * 0.68, dims.hipY + dims.span * 0.80, worldY)
    const aboveTrapRidge = smoothstep(trapRidgeY - 0.010, trapRidgeY + 0.002, worldY)
    const ridgeAllow = shArch * aboveTrapRidge
    const coneTaper = smoothstep(dims.shoulderY + dims.span * 0.025, dims.shoulderY + dims.span * 0.095, worldY)
    const siblingScale = 1 + Math.max(0, easeFactor - 1.085) * 0.65
    const rCap = lerp(radiusAtHeight(dims, worldY) + extraSculpt + 0.014, dims.neckR * 1.28 + 0.010, coneTaper) * siblingScale
    const xf = clamp(Math.abs(x) / Math.max(0.05, rCap), 0, 0.98)
    const zCapFloor = rCap * 0.78 * Math.sqrt(Math.max(0, 1 - xf * xf)) + 0.006 * siblingScale
    const absZSafe = lerp(Math.max(Math.abs(rawZ), zCapFloor * upperTorsoZone), Math.abs(rawZ), ridgeAllow)
    const z = zSign * absZSafe
    return applySeatedSkirtDrape(x, worldY, z, dims, zSign, pose)
  })
}

function placeBriefPanel(positions2D, dims, { zSign, easeFactor = 1.032, pose = 'standing', hint = {}, poseOpts = null } = {}) {
  const zScale = dims.female ? 0.72 : 0.78
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const cx = (minX < -1e-2 && maxX > 1e-2 && Math.abs(minX + maxX) < (maxX - minX) * 0.25)
    ? 0
    : (Number.isFinite(minX) && Number.isFinite(maxX) ? 0.5 * (minX + maxX) : 0)

  const riseT = clamp(((hint.riseCm ?? 12) - 7) / 11, 0, 1)
  const hipHalfW = Math.max(1.0, maxX - cx)
  const sideSeamY = clamp(hint.sideSeamYCm ?? (minY + 5), minY + 1.5, maxY - 1.5)
  const crotchWorldY = dims.hipY - dims.span * 0.146
  const pelvisEase = (zSign < 0 ? 1.014 : 1.004) + Math.max(0, easeFactor - 1.16)
  const maxCrotchZ = dims.hipR * zScale * 0.36

  let waistTopHW = 1, sideCornerHW = 1
  for (const [x, y] of positions2D) {
    const hw = Math.abs(x - cx)
    if (y <= minY + 1.5 && hw > waistTopHW) waistTopHW = hw
    if (y >= sideSeamY - 0.8 && y <= sideSeamY + 0.8 && hw > sideCornerHW) sideCornerHW = hw
  }

  if (hint.hasBriefLeg) {
    const topWorldY = dims.hipY + dims.span * lerp(0.11, 0.28, riseT)
    const legDrop = clamp(0.175 + (cm(hint.legExtCm || 5) / Math.max(0.20, dims.span)) * 0.34, 0.185, 0.285)
    const hemWorldY = dims.hipY - dims.span * legDrop
    const inseamStartY = hint.crotchYCm ?? (sideSeamY - 3.0)
    const inseamHalfW = Math.max(2.0, hipHalfW * 0.26)
    const joints = resolvePlacementPoseJoints(dims, pose, poseOpts)
    return positions2D.map(([xCm, yCm]) => {
      const vSide = clamp((yCm - minY) / Math.max(1e-4, sideSeamY - minY), 0, 1)
      const absX = Math.abs(xCm - cx)
      const isInseamArea = yCm >= inseamStartY - 0.5 && absX <= inseamHalfW
      const uInseam = isInseamArea
        ? clamp(1 - (yCm - inseamStartY) / Math.max(1e-4, sideSeamY - inseamStartY), 0, 1)
        : 0
      const rowBoundHW = yCm <= sideSeamY ? Math.max(waistTopHW, lerp(waistTopHW, sideCornerHW, vSide)) : hipHalfW
      const s = clamp((xCm - cx) / Math.max(0.5, rowBoundHW), -1, 1)
      const legSide = s >= 0 ? 1 : -1
      const uSide = Math.abs(s)

      const pelvY = lerp(topWorldY, hemWorldY, vSide)
      const rP = radiusAtHeight(dims, Math.max(dims.hipY - dims.span * 0.02, pelvY)) * pelvisEase
      const thetaP = s * Math.PI * 0.50
      const px = rP * Math.sin(thetaP)
      const pz = zSign * rP * zScale * Math.cos(thetaP)

      const leg = joints.legs[legSide]
      const tLeg = clamp((leg.hip[1] - pelvY) / Math.max(0.15, leg.hip[1] - leg.knee[1]), 0, 0.45)
      const legCenter = lerp3(leg.hip, leg.knee, tLeg)
      const rxT = Math.min(dims.thighR * 0.92, Math.abs(leg.hip[0]) * 0.90) * 1.008 + 0.001
      const rzT = dims.thighR * 0.94 * 1.008 + 0.001
      const uThigh = clamp((uSide - 0.14) / 0.86, 0, 1)
      const thetaT = (uThigh - 0.5) * Math.PI
      const tx = legCenter[0] + legSide * rxT * Math.sin(thetaT)
      const tz = legCenter[2] + zSign * rzT * Math.cos(thetaT)

      const bifurcate = smoothstep(0.42, 0.82, vSide) * smoothstep(0.06, 0.26, uSide)
      const bx = lerp(px, tx, bifurcate)
      const inseamPull = (!isInseamArea && uSide < 0.22 && yCm >= inseamStartY - 0.5)
        ? smoothstep(0.22, 0.04, uSide) * smoothstep(inseamStartY - 0.5, sideSeamY, yCm)
        : 0
      const bzRaw = lerp(pz, tz, bifurcate)
      const bz = lerp(bzRaw, zSign * 0.022, inseamPull * 0.72)
      const crotchPull = uInseam * smoothstep(0.15, 0.95, 1 - absX / Math.max(1e-4, inseamHalfW))
      const crotchX3D = clamp(cm(xCm - cx) * 0.95, -dims.hipR * 0.24, dims.hipR * 0.24)
      const crotchZ3D = zSign * maxCrotchZ
      return [
        lerp(bx, crotchX3D, crotchPull),
        lerp(pelvY, crotchWorldY, crotchPull),
        lerp(bz, crotchZ3D, crotchPull),
      ]
    })
  }

  const topWorldY = dims.hipY + dims.span * lerp(0.08, 0.28, riseT)
  const sideBotY = dims.hipY + dims.span * lerp(-0.02, 0.06, riseT)
  return positions2D.map(([xCm, yCm]) => {
    if (yCm <= sideSeamY + 1e-4) {
      const v = clamp((yCm - minY) / Math.max(1e-4, sideSeamY - minY), 0, 1)
      const worldY = lerp(topWorldY, sideBotY, v)
      const r = radiusAtHeight(dims, worldY) * pelvisEase
      const rowBoundHW = Math.max(waistTopHW, lerp(waistTopHW, sideCornerHW, v))
      const s = clamp((xCm - cx) / Math.max(0.5, rowBoundHW), -1, 1)
      const theta = s * Math.PI * 0.50
      return applySeatedSkirtDrape(r * Math.sin(theta), worldY, zSign * r * zScale * Math.cos(theta), dims, zSign, pose)
    }

    const u = clamp((yCm - sideSeamY) / Math.max(1e-4, maxY - sideSeamY), 0, 1)
    const xFrac = clamp((xCm - cx) / hipHalfW, -1, 1)
    const baseY = lerp(sideBotY, crotchWorldY, Math.sin(u * Math.PI * 0.5))
    const pelvR = radiusAtHeight(dims, Math.max(dims.hipY - dims.span * 0.02, baseY)) * pelvisEase
    const theta = xFrac * Math.PI * 0.50
    const pelvX = pelvR * Math.sin(theta)
    const pelvZ = zSign * pelvR * zScale * Math.cos(theta)
    const xBlend = smoothstep(0.22, 1.0, u)
    const zBlend = smoothstep(zSign < 0 ? 0.64 : 0.52, 1.0, u)
    const crotchX3D = clamp(cm(xCm - cx) * 0.95, -dims.hipR * 0.24, dims.hipR * 0.24)
    const crotchZ3D = zSign * maxCrotchZ
    return [
      lerp(pelvX, crotchX3D, xBlend),
      baseY,
      lerp(pelvZ, crotchZ3D, zBlend),
    ]
  })
}

export function placeHipPanel(positions2D, dims, { zSign, easeFactor = 1.16, angleSpan: _angleSpan = Math.PI * 0.85, pose = 'standing', hint = null, poseOpts = null } = {}) {
  if (hint?.isBrief) {
    return placeBriefPanel(positions2D, dims, { zSign, easeFactor, pose, hint, poseOpts })
  }
  const topWorldY = dims.hipY + dims.span * 0.44
  const zScale = dims.female ? 0.75 : 0.80
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const cx = (minX < -1e-2 && maxX > 1e-2 && Math.abs(minX + maxX) < (maxX - minX) * 0.25)
    ? 0
    : (Number.isFinite(minX) && Number.isFinite(maxX) ? (minX + maxX) / 2 : 0)
  const halfSpanCm = Math.max(0, (maxX - minX) / 2)
  const panelHeightCm = Math.max(1, maxY - minY)
  let topMinX = Infinity, topMaxX = -Infinity, botMinX = Infinity, botMaxX = -Infinity
  const topBandY = minY + Math.max(2.0, panelHeightCm * 0.16)
  for (const [x, y] of positions2D) {
    if (y <= topBandY) { if (x < topMinX) topMinX = x; if (x > topMaxX) topMaxX = x }
    if (y >= maxY - 2.5) { if (x < botMinX) botMinX = x; if (x > botMaxX) botMaxX = x }
  }
  const topW = Number.isFinite(topMaxX - topMinX) ? (topMaxX - topMinX) : (maxX - minX)
  const botW = Number.isFinite(botMaxX - botMinX) ? (botMaxX - botMinX) : (maxX - minX)
  const isLooseSkirt = panelHeightCm > 38 && (hint?.isLooseGarment || botW > Math.max(1, topW) * 1.18)
  const isSecondSkin = Boolean(hint?.isFittedIntimate && !isLooseSkirt)
  const isFitted = !isSecondSkin && Boolean(hint?.isStretchFitted && !isLooseSkirt)
  const isTube = Boolean(hint?.isSingleHipTube)
  const maxTheta = isTube ? Math.PI * 0.98 : Math.PI * 0.50
  const binHalfW = computeSmoothedRowHalfWidths(positions2D, minY, panelHeightCm, cx)
  return positions2D.map(([xCm, yCm]) => {
    const worldY = topWorldY - cm(yCm)
    const hemFlare = isLooseSkirt ? smoothstep(dims.hipY + dims.span * 0.10, 0.15, worldY) * 0.08 : 0
    const rBody = radiusAtHeight(dims, worldY)
    const { r, rowHalfW: flaredRowHW } = (isSecondSkin || isFitted)
      ? { r: rBody * easeFactor, rowHalfW: sampleRowHalfW(binHalfW, yCm, minY, panelHeightCm, halfSpanCm) }
      : sampleFlaredSkirtRadius(rBody * (easeFactor + hemFlare), dims, worldY, yCm, minY, panelHeightCm, binHalfW)
    const rowHalfW = Math.max(1e-2, flaredRowHW || sampleRowHalfW(binHalfW, yCm, minY, panelHeightCm, halfSpanCm) || halfSpanCm)
    const hipBlend = smoothstep(dims.hipY + dims.span * 0.12, dims.hipY - dims.span * 0.08, worldY)
    const effZScale = isSecondSkin ? zScale : (isFitted ? lerp(zScale, 0.80, hipBlend) : lerp(zScale, 0.94, hipBlend))
    const theta = clamp(((xCm - cx) / rowHalfW) * maxTheta, -maxTheta, maxTheta)
    const x = r * Math.sin(theta)
    const z = zSign * r * effZScale * Math.cos(theta)
    return applySeatedSkirtDrape(x, worldY, z, dims, zSign, pose)
  })
}

// Anatomical trouser panel placement (`boys_trousers` & all `trouserPanel` designs):
// - Above the crotch (`worldY > crotchY`), the four bilateral front/back panels
//   form a closed elliptical cylinder OUTSIDE the waist, abdomen, hips, and glutes,
//   with `mirrorSelf` fly/seat seams meeting at `X = 0` and outseams at `X = ±rx`.
// - Below the crotch, each panel bifurcates smoothly into a coaxial half-cylinder
//   centered on its own posed leg (`hip -> knee -> ankle`) with radius always
//   clearing the thigh, patella, and gastrocnemius calf belly, and medial inseam
//   staying strictly on its own side of `X = 0` so left/right legs never overlap.
export function placeLegPanel(positions2D, dims, { side, zSign, easeFactor = 1.15, pose = 'standing', hint = null, poseOpts = null } = {}) {
  if (!positions2D.length) return []
  const waistWorldY = dims.hipY + dims.span * 0.44
  const zScale = dims.female ? 0.72 : 0.78

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const totalH = Math.max(1e-4, maxY - minY)

  // Detect the 2D crotch fork height (`crotchY2D`): prefer the importer-computed
  // `hint.crotchYCm` (exact mirrorSelf crotch point or medial-most outline vertex),
  // falling back to the maximum medial protrusion in `fracY ∈ [0.10, 0.48]` so
  // subdivided vertices down the inseam never pull the fork halfway to the knee.
  let crotchY2D = minY + totalH * 0.20
  if (Number.isFinite(hint?.crotchYCm)) {
    crotchY2D = clamp(minY + hint.crotchYCm, minY + totalH * 0.08, minY + totalH * 0.58)
  } else {
    let bestMedialScore = -Infinity
    for (const [x, y] of positions2D) {
      const fracY = (y - minY) / totalH
      if (fracY < 0.10 || fracY > 0.48) continue
      const medialScore = side > 0 ? -x : x
      if (medialScore > bestMedialScore) {
        bestMedialScore = medialScore
        crotchY2D = y
      }
    }
  }
  const riseSpan2D = Math.max(1, crotchY2D - minY)
  const legSpan2D = Math.max(1, maxY - crotchY2D)

  // Build a morphologically dilated and smoothed per-row [rowMinX, rowMaxX]
  // envelope across 14 coarse vertical bins so interior Delaunay vertices never
  // cause sawtooth oscillations along the outseam or inseam.
  const BINS = 14
  const rawMinX = new Float32Array(BINS).fill(Infinity)
  const rawMaxX = new Float32Array(BINS).fill(-Infinity)
  for (const [x, y] of positions2D) {
    const b = clamp(Math.floor(((y - minY) / totalH) * (BINS - 1)), 0, BINS - 1)
    if (x < rawMinX[b]) rawMinX[b] = x
    if (x > rawMaxX[b]) rawMaxX[b] = x
  }
  for (let pass = 0; pass < 4; pass++) {
    for (let b = 0; b < BINS; b++) {
      if (!Number.isFinite(rawMinX[b])) {
        const prev = b > 0 && Number.isFinite(rawMinX[b - 1]) ? rawMinX[b - 1] : minX
        const next = b + 1 < BINS && Number.isFinite(rawMinX[b + 1]) ? rawMinX[b + 1] : minX
        rawMinX[b] = 0.5 * (prev + next)
      }
      if (!Number.isFinite(rawMaxX[b])) {
        const prev = b > 0 && Number.isFinite(rawMaxX[b - 1]) ? rawMaxX[b - 1] : maxX
        const next = b + 1 < BINS && Number.isFinite(rawMaxX[b + 1]) ? rawMaxX[b + 1] : maxX
        rawMaxX[b] = 0.5 * (prev + next)
      }
    }
  }
  // 3-bin morphological outer envelope (preserve exact row 0 waist bounds so CF/CB fly/seat meets X=0)
  const binMinX = new Float32Array(BINS)
  const binMaxX = new Float32Array(BINS)
  for (let b = 0; b < BINS; b++) {
    const b0 = b === 0 ? 0 : Math.max(0, b - 1)
    const b1 = b === 0 ? 0 : Math.min(BINS - 1, b + 1)
    binMinX[b] = Math.min(rawMinX[b0], rawMinX[b], rawMinX[b1])
    binMaxX[b] = Math.max(rawMaxX[b0], rawMaxX[b], rawMaxX[b1])
  }
  for (let pass = 0; pass < 2; pass++) {
    const nextMin = new Float32Array(binMinX)
    const nextMax = new Float32Array(binMaxX)
    for (let b = 1; b < BINS - 1; b++) {
      nextMin[b] = 0.25 * binMinX[b - 1] + 0.5 * binMinX[b] + 0.25 * binMinX[b + 1]
      nextMax[b] = 0.25 * binMaxX[b - 1] + 0.5 * binMaxX[b] + 0.25 * binMaxX[b + 1]
    }
    binMinX.set(nextMin)
    binMaxX.set(nextMax)
  }

  const joints = resolvePlacementPoseJoints(dims, pose, poseOpts)
  const leg = joints.legs[side]
  const crotchWorldYBase = dims.hipY - dims.span * 0.124
  const crotchStartBase = [
    leg.hip[0],
    crotchWorldYBase,
    leg.hip[2] + (pose === 'seated' ? Math.max(0, dims.hipY - crotchWorldYBase) : 0),
  ]
  const thighDir = unitVec(leg.knee[0] - crotchStartBase[0], leg.knee[1] - crotchStartBase[1], leg.knee[2] - crotchStartBase[2])
  const calfDir = unitVec(leg.ankle[0] - leg.knee[0], leg.ankle[1] - leg.knee[1], leg.ankle[2] - leg.knee[2])
  const thighOut = transportVec([1, 0, 0], [0, -1, 0], thighDir)
  const thighFront = transportVec([0, 0, 1], [0, -1, 0], thighDir)
  const calfOut = transportVec(thighOut, thighDir, calfDir)
  const calfFront = transportVec(thighFront, thighDir, calfDir)

  return positions2D.map(([xCm, yCm]) => {
    const bFloat = clamp(((yCm - minY) / totalH) * (BINS - 1), 0, BINS - 1)
    const b0 = Math.floor(bFloat)
    const b1 = Math.min(BINS - 1, b0 + 1)
    const bf = bFloat - b0
    const rMinX = lerp(binMinX[b0], binMinX[b1], bf)
    const rMaxX = lerp(binMaxX[b0], binMaxX[b1], bf)
    const rMidX = 0.5 * (rMinX + rMaxX)
    const rHalfW = Math.max(0.5, 0.5 * (rMaxX - rMinX))
    const s = clamp((xCm - rMidX) / rHalfW, -1, 1)
    // u = 0 at medial edge (fly/seat above crotch, inseam below crotch), u = 1 at lateral outseam
    const effS = hint?.flipU ? -s : s
    const u = clamp(0.5 * (1 + effS * side), 0, 1)

    // Map [minY, crotchY2D] -> [waistWorldY, crotchWorldY] (just below pelvis)
    // and [crotchY2D, maxY] -> [crotchWorldY, ankleWorldY] bounded by the
    // physical 2D inseam reach so shorts stop on the thigh instead of stretching to the ankle.
    const crotchWorldY = dims.hipY - dims.span * 0.124
    const ankleWorldY = Math.max(0.055, dims.H * 0.052)
    const fullInseamWorld = Math.max(0.18, crotchWorldY - ankleWorldY)
    const legReachFrac = clamp(cm(legSpan2D) / fullInseamWorld, 0.08, 1.02)
    const isRise = yCm <= crotchY2D
    const riseFrac = clamp((yCm - minY) / riseSpan2D, 0, 1)
    const uLeg = isRise ? 0 : clamp((yCm - crotchY2D) / legSpan2D, 0, 1.0) * legReachFrac
    const baseWorldY = isRise
      ? lerp(waistWorldY, crotchWorldY, riseFrac)
      : lerp(crotchWorldY, ankleWorldY, uLeg)

    const legBlend = smoothstep(crotchY2D - riseSpan2D * 0.30, crotchY2D, yCm)

    const isSecondSkin = Boolean(hint?.isFittedIntimate)
    const isFitted = !isSecondSkin && Boolean(hint?.isStretchFitted)
    const waistTap = smoothstep(dims.hipY + dims.span * 0.08, waistWorldY, baseWorldY)
    const rAtY = lerp(Math.max(dims.hipR * 1.02, radiusAtHeight(dims, Math.max(dims.hipY, baseWorldY))), dims.waistR, waistTap)
    const rxPelvis = isSecondSkin
      ? (rAtY * easeFactor + 0.002)
      : (isFitted ? (rAtY * easeFactor * 1.01 + 0.004) : (rAtY * easeFactor * 1.02 + 0.006))
    const rzPelvis = isSecondSkin
      ? (rAtY * easeFactor * (zSign < 0 ? zScale * 1.05 : zScale * 1.01) + 0.002)
      : (isFitted
        ? (rAtY * easeFactor * (zSign < 0 ? zScale * 1.08 : zScale * 1.03) + 0.005)
        : (rAtY * easeFactor * (zSign < 0 ? zScale * 1.14 : zScale * 1.05) + 0.008))

    const crotchStart = [
      leg.hip[0],
      crotchWorldY,
      leg.hip[2] + (pose === 'seated' ? Math.max(0, dims.hipY - crotchWorldY) : 0),
    ]
    const uKnee = 0.52
    const kneeHalf = 0.10
    let cLeg, legTan
    if (uLeg < uKnee - kneeHalf) {
      cLeg = lerp3(crotchStart, leg.knee, uLeg / uKnee)
      legTan = thighDir
    } else if (uLeg <= uKnee + kneeHalf) {
      const kA = lerp3(crotchStart, leg.knee, (uKnee - kneeHalf) / uKnee)
      const kB = lerp3(leg.knee, leg.ankle, kneeHalf / (1 - uKnee))
      const tK = clamp((uLeg - (uKnee - kneeHalf)) / (2 * kneeHalf), 0, 1)
      const invK = 1 - tK
      cLeg = [
        invK * invK * kA[0] + 2 * invK * tK * leg.knee[0] + tK * tK * kB[0],
        invK * invK * kA[1] + 2 * invK * tK * leg.knee[1] + tK * tK * kB[1],
        invK * invK * kA[2] + 2 * invK * tK * leg.knee[2] + tK * tK * kB[2],
      ]
      legTan = unitVec(
        2 * invK * (leg.knee[0] - kA[0]) + 2 * tK * (kB[0] - leg.knee[0]),
        2 * invK * (leg.knee[1] - kA[1]) + 2 * tK * (kB[1] - leg.knee[1]),
        2 * invK * (leg.knee[2] - kA[2]) + 2 * tK * (kB[2] - leg.knee[2]),
      )
    } else {
      cLeg = lerp3(leg.knee, leg.ankle, (uLeg - uKnee) / (1 - uKnee))
      legTan = calfDir
    }

    const rLeg = isSecondSkin
      ? lerp(dims.thighR * 0.96, dims.thighR * 0.56, Math.min(1, uLeg)) * easeFactor
      : (isFitted
        ? lerp(dims.thighR * 1.04, dims.thighR * 0.68, Math.min(1, uLeg)) * easeFactor
        : lerp(dims.thighR * 1.12, dims.thighR * 0.78, Math.min(1, uLeg)) * easeFactor)
    const thighTaper = smoothstep(0.0, 0.28, uLeg)
    const rzLeg = isSecondSkin
      ? lerp(rzPelvis, rLeg * 1.03 + 0.004, thighTaper)
      : lerp(rzPelvis, rLeg * 1.08 + 0.008, thighTaper)
    const hipAbsX = Math.abs(cLeg[0] - joints.pelvisPos[0])
    const rxLateral = isSecondSkin
      ? lerp(Math.max(rLeg, rxPelvis - hipAbsX), rLeg * 1.02 + 0.002, thighTaper)
      : lerp(Math.max(rLeg, rxPelvis - hipAbsX), rLeg * 1.06 + 0.004, thighTaper)
    const inseamForkBlend = smoothstep(0.0, 0.16, uLeg)
    const rxMedial = lerp(Math.max(0.012, hipAbsX - 0.008), Math.min(rxLateral * 0.94, Math.max(0.015, hipAbsX - 0.007)), thighTaper * inseamForkBlend)

    // Map medial panel edge (`0..0.44`) to inner-thigh inseam `[-PI/2, 0]`, keeping
    // outer panel `[0.44, 1]` over anterior and lateral thigh `[0, +PI/2]`.
    const uPivot = 0.44
    const thetaRise = u * (Math.PI * 0.5)
    const thetaLeg = u < uPivot
      ? lerp(-Math.PI * 0.5, 0, u / uPivot)
      : lerp(0, Math.PI * 0.5, (u - uPivot) / (1 - uPivot))
    const theta = lerp(thetaRise, thetaLeg, legBlend)
    const sinT = Math.sin(theta)
    const cosT = Math.cos(theta)

    const centerX = lerp(joints.pelvisPos[0], cLeg[0], legBlend)
    const centerY = isRise ? baseWorldY : cLeg[1]
    const centerZ = lerp(joints.pelvisPos[2], cLeg[2], legBlend)
    const rxPos = lerp(rxPelvis, rxLateral, legBlend)
    const kneeBlend = smoothstep(uKnee - kneeHalf, uKnee + kneeHalf, uLeg)
    const rawSegOut = lerp3(transportVec(thighOut, thighDir, legTan), transportVec(calfOut, calfDir, legTan), kneeBlend)
    const rawSegFront = lerp3(transportVec(thighFront, thighDir, legTan), transportVec(calfFront, calfDir, legTan), kneeBlend)
    const segBasis = orthonormalPerpBasis(legTan, rawSegOut, rawSegFront)
    const axisOut = unitVec(
      lerp(1, segBasis.out[0], legBlend),
      lerp(0, segBasis.out[1], legBlend),
      lerp(0, segBasis.out[2], legBlend),
    )
    const axisFront = unitVec(
      lerp(0, segBasis.front[0], legBlend),
      lerp(0, segBasis.front[1], legBlend),
      lerp(1, segBasis.front[2], legBlend),
    )
    const offLat = side * (sinT >= 0 ? rxPos * sinT : rxMedial * sinT)
    const offFront = zSign * lerp(rzPelvis, rzLeg, legBlend) * cosT
    return [
      centerX + offLat * axisOut[0] + offFront * axisFront[0],
      centerY + offLat * axisOut[1] + offFront * axisFront[1],
      centerZ + offLat * axisOut[2] + offFront * axisFront[2],
    ]
  })
}

export function placeSleeve(positions2D, dims, side /* -1 = left, +1 = right */, easeFactor = 1.15, pose = 'standing', tubeHalf = null, capOffsetCm = 0, fitTier = 'regular', poseOpts = null) {
  if (!positions2D.length) return []
  let minX = Infinity, maxX = -Infinity, minY = Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
  }
  const width = maxX - minX
  // 1D centerline samples (e.g. unit-test probes with constant X) keep the
  // direct arc-length wrap around the arm axis.
  if (!(width > 1e-6)) {
    const shoulderWorldY = dims.shoulderY - dims.span * 0.04
    const shoulderWorldX = side * dims.shoulderHalf * 0.95
    const leanOut = side * 0.12
    return positions2D.map(([xCm, yCm]) => {
      const alongArm = cm(yCm)
      const t = Math.min(1, alongArm / dims.armLen)
      const radius = lerp(dims.upperR, dims.upperR * 0.55, t) * easeFactor
      const circumference = 2 * Math.PI * radius
      const phi = (cm(xCm) / circumference) * 2 * Math.PI
      const localX = radius * Math.sin(phi)
      const localZ = radius * Math.cos(phi)
      const worldY = shoulderWorldY - alongArm * Math.cos(leanOut)
      const worldX = shoulderWorldX + alongArm * Math.sin(leanOut) + localX * Math.cos(leanOut)
      return [worldX, worldY, localZ]
    })
  }

  // Real 2D sleeve piece: wrapped coaxially around the posed shoulder -> elbow ->
  // forearm/wrist centerline (`standing` bent elbow, `apose`, `tpose`,
  // `contrapposto`, `seated`) so arms never poke out the front or top of sleeves!
  const cx = (minX + maxX) / 2
  const halfW = width / 2
  const joints = resolvePlacementPoseJoints(dims, pose, poseOpts)
  const arm = joints.arms[side]

  const capRoot = [
    arm.shoulder[0] - side * dims.upperR * 0.24,
    arm.shoulder[1] + dims.span * 0.024,
    arm.shoulder[2],
  ]
  const upperSegLen = Math.hypot(
    arm.elbow[0] - capRoot[0],
    arm.elbow[1] - capRoot[1],
    arm.elbow[2] - capRoot[2],
  ) || (arm.upperArmLen + dims.span * 0.035)
  const foreSegLen = Math.hypot(
    arm.wrist[0] - arm.elbow[0],
    arm.wrist[1] - arm.elbow[1],
    arm.wrist[2] - arm.elbow[2],
  ) || arm.forearmLen

  const upperDir = unitVec(arm.elbow[0] - capRoot[0], arm.elbow[1] - capRoot[1], arm.elbow[2] - capRoot[2])
  const foreDir = unitVec(arm.wrist[0] - arm.elbow[0], arm.wrist[1] - arm.elbow[1], arm.wrist[2] - arm.elbow[2])

  const upperBasis = {
    out: transportVec([side, 0, 0], [0, -1, 0], upperDir),
    front: transportVec([0, 0, 1], [0, -1, 0], upperDir),
  }
  const foreBasis = {
    out: transportVec(upperBasis.out, upperDir, foreDir),
    front: transportVec(upperBasis.front, upperDir, foreDir),
  }

  const elbowBlendSpan = Math.min(upperSegLen * 0.22, foreSegLen * 0.22)
  const wristEndR = Math.max(dims.upperR * 0.68, (arm.wristR || dims.upperR * 0.52) * 1.22)

  return positions2D.map(([xCm, yCm]) => {
    const alongArm = cm(yCm - minY + (capOffsetCm || 0))
    const t = clamp(alongArm / Math.max(dims.armLen, 0.2), 0, 1.15)
    const minArmR = lerp(dims.upperR * 1.08, wristEndR, Math.min(1, t)) + 0.009
    const baseRadius = fitTier === 'second-skin'
      ? (lerp(dims.upperR * 1.08, wristEndR, Math.min(1, t)) * easeFactor + 0.006)
      : (fitTier === 'fitted'
        ? (lerp(dims.upperR * 1.12, Math.max(dims.upperR * 0.70, wristEndR * 1.04), Math.min(1, t)) * easeFactor + 0.007)
        : (lerp(dims.upperR * 1.18, Math.max(dims.upperR * 0.76, wristEndR * 1.08), Math.min(1, t)) * easeFactor + 0.008))

    let center, out, front, elbowCushion = 0
    if (alongArm < upperSegLen - elbowBlendSpan) {
      const u = alongArm / upperSegLen
      center = lerp3(capRoot, arm.elbow, u)
      const ortho = orthonormalPerpBasis(upperDir, upperBasis.out, upperBasis.front)
      out = ortho.out
      front = ortho.front
    } else if (alongArm <= upperSegLen + elbowBlendSpan) {
      const pA = lerp3(arm.elbow, capRoot, elbowBlendSpan / upperSegLen)
      const pB = lerp3(arm.elbow, arm.wrist, elbowBlendSpan / foreSegLen)
      const tBlend = clamp((alongArm - (upperSegLen - elbowBlendSpan)) / Math.max(1e-6, 2 * elbowBlendSpan), 0, 1)
      const invB = 1 - tBlend
      center = [
        invB * invB * pA[0] + 2 * invB * tBlend * arm.elbow[0] + tBlend * tBlend * pB[0],
        invB * invB * pA[1] + 2 * invB * tBlend * arm.elbow[1] + tBlend * tBlend * pB[1],
        invB * invB * pA[2] + 2 * invB * tBlend * arm.elbow[2] + tBlend * tBlend * pB[2],
      ]
      const tanDir = unitVec(
        2 * invB * (arm.elbow[0] - pA[0]) + 2 * tBlend * (pB[0] - arm.elbow[0]),
        2 * invB * (arm.elbow[1] - pA[1]) + 2 * tBlend * (pB[1] - arm.elbow[1]),
        2 * invB * (arm.elbow[2] - pA[2]) + 2 * tBlend * (pB[2] - arm.elbow[2]),
      )
      const trUpOut = transportVec(upperBasis.out, upperDir, tanDir)
      const trUpFront = transportVec(upperBasis.front, upperDir, tanDir)
      const trFoOut = transportVec(foreBasis.out, foreDir, tanDir)
      const trFoFront = transportVec(foreBasis.front, foreDir, tanDir)
      const elbowAlpha = smoothstep(0, 1, tBlend)
      const ortho = orthonormalPerpBasis(
        tanDir,
        lerp3(trUpOut, trFoOut, elbowAlpha),
        lerp3(trUpFront, trFoFront, elbowAlpha),
      )
      out = ortho.out
      front = ortho.front
      elbowCushion = 0.008 * Math.sin(Math.PI * tBlend)
    } else {
      const fDist = alongArm - upperSegLen
      const u = fDist / foreSegLen
      center = lerp3(arm.elbow, arm.wrist, u)
      const ortho = orthonormalPerpBasis(foreDir, foreBasis.out, foreBasis.front)
      out = ortho.out
      front = ortho.front
    }
    const radius = Math.max(minArmR, baseRadius) + elbowCushion

    const s = clamp((xCm - cx) / halfW, -1, 1)
    let alpha = s * Math.PI * 0.96
    if (tubeHalf === 'upper') {
      alpha = s * Math.PI * 0.54
    } else if (tubeHalf === 'under') {
      alpha = s < 0
        ? lerp(-Math.PI, -Math.PI * 0.54, -s)
        : lerp(Math.PI, Math.PI * 0.54, s)
    }
    // Taper the upper sleeve cap smoothly inward toward the shoulder seam (`capRoot`)
    // instead of sticking out horizontally past the deltoid cap and buckling upward.
    const uCap = smoothstep(0.0, Math.max(0.085, dims.armLen * 0.20), alongArm)
    const cosA = Math.cos(alpha)
    const capOutScale = cosA >= 0 ? lerp(0.18, 1.0, uCap) : lerp(0.42, 1.0, uCap)
    const capFrontScale = lerp(0.76, 1.0, uCap)
    const cOut = radius * cosA * capOutScale
    const cFront = -side * radius * Math.sin(alpha) * capFrontScale
    const crownLift = dims.upperR * 0.22 * (1 - uCap) * Math.max(0, cosA)
    return [
      center[0] + cOut * out[0] + cFront * front[0],
      center[1] + crownLift + cOut * out[1] + cFront * front[1],
      center[2] + cOut * out[2] + cFront * front[2],
    ]
  })
}

const GORE_ANGLE = Math.PI * 0.48
export function placeGorePanel(positions2D, dims, angleCenter, pose = 'standing', goreSpan = GORE_ANGLE, hint = null) {
  const topWorldY = dims.hipY + dims.span * 0.44
  const zScale = dims.female ? 0.72 : 0.78
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  const panelHeightCm = Math.max(1e-4, maxY - minY)
  const maxDropCm = Math.max(20, (topWorldY - 0.025) * 100)
  const yScale = (Number.isFinite(maxY) && maxY > maxDropCm && minY >= -1)
    ? maxDropCm / Math.max(1e-4, maxY)
    : 1.0
  const ROW_BINS = 14
  const binMinX = new Float32Array(ROW_BINS).fill(Infinity)
  const binMaxX = new Float32Array(ROW_BINS).fill(-Infinity)
  for (const [x, y] of positions2D) {
    const b = clamp(Math.floor(((y - minY) / panelHeightCm) * (ROW_BINS - 1)), 0, ROW_BINS - 1)
    if (x < binMinX[b]) binMinX[b] = x
    if (x > binMaxX[b]) binMaxX[b] = x
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let b = 0; b < ROW_BINS; b++) {
      if (!Number.isFinite(binMinX[b])) {
        const prev = b > 0 && Number.isFinite(binMinX[b - 1]) ? binMinX[b - 1] : minX
        const next = b + 1 < ROW_BINS && Number.isFinite(binMinX[b + 1]) ? binMinX[b + 1] : minX
        binMinX[b] = 0.5 * (prev + next)
      }
      if (!Number.isFinite(binMaxX[b])) {
        const prev = b > 0 && Number.isFinite(binMaxX[b - 1]) ? binMaxX[b - 1] : maxX
        const next = b + 1 < ROW_BINS && Number.isFinite(binMaxX[b + 1]) ? binMaxX[b + 1] : maxX
        binMaxX[b] = 0.5 * (prev + next)
      }
    }
  }
  const midIdx = Math.floor(ROW_BINS * 0.5)
  const midW = binMaxX[midIdx] - binMinX[midIdx]
  if ((binMaxX[ROW_BINS - 4] - binMinX[ROW_BINS - 4]) >= midW * 0.92) {
    for (let b = ROW_BINS - 3; b < ROW_BINS; b++) {
      const prevW = binMaxX[b - 1] - binMinX[b - 1]
      if ((binMaxX[b] - binMinX[b]) < prevW * 0.88) {
        binMinX[b] = binMinX[b - 1]
        binMaxX[b] = binMaxX[b - 1]
      }
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const nextMin = new Float32Array(binMinX)
    const nextMax = new Float32Array(binMaxX)
    for (let b = 1; b < ROW_BINS - 1; b++) {
      nextMin[b] = 0.25 * binMinX[b - 1] + 0.5 * binMinX[b] + 0.25 * binMinX[b + 1]
      nextMax[b] = 0.25 * binMaxX[b - 1] + 0.5 * binMaxX[b] + 0.25 * binMaxX[b + 1]
    }
    binMinX.set(nextMin)
    binMaxX.set(nextMax)
  }
  const waistGoreScale = hint?.sewnToBodiceWaist ? 1.055 : 1.15
  const hipEdgeR = radiusAtHeight(dims, dims.hipY) * (hint?.sewnToBodiceWaist ? 1.12 : 1.15)
  const dropReach = Math.max(0.25, cm(panelHeightCm * yScale))
  return positions2D.map(([xCm, yCm]) => {
    const worldY = Math.max(0.02, topWorldY - cm(yCm * yScale))
    const r = worldY >= dims.hipY
      ? radiusAtHeight(dims, worldY) * waistGoreScale
      : lerp(hipEdgeR, hipEdgeR * 1.58, smoothstep(0, 1, clamp((dims.hipY - worldY) / dropReach, 0, 1)))
    const hipBlend = smoothstep(dims.hipY + dims.span * 0.12, dims.hipY - dims.span * 0.08, worldY)
    const effZScale = lerp(zScale, 0.96, hipBlend)
    const bF = clamp(((yCm - minY) / panelHeightCm) * (ROW_BINS - 1), 0, ROW_BINS - 1)
    const b0 = Math.floor(bF)
    const b1 = Math.min(ROW_BINS - 1, b0 + 1)
    const rowMinX = lerp(binMinX[b0], binMinX[b1], bF - b0)
    const rowMaxX = lerp(binMaxX[b0], binMaxX[b1], bF - b0)
    const t = clamp((xCm - rowMinX) / Math.max(1e-4, rowMaxX - rowMinX), 0, 1)
    const theta = angleCenter + (t - 0.5) * goreSpan
    const x = r * Math.sin(theta)
    const z = r * effZScale * Math.cos(theta)
    return applySeatedSkirtDrape(x, worldY, z, dims, Math.cos(angleCenter) >= 0 ? 1 : -1, pose)
  })
}

const bboxCenterX = (positions2D) => {
  let minX = Infinity, maxX = -Infinity
  for (const [x] of positions2D) { if (x < minX) minX = x; if (x > maxX) maxX = x }
  return (minX + maxX) / 2
}

function collarSurfaceFloorR(dims, worldY, zScale, torsoEase = 1.13) {
  const neckCylR = (dims.neckR * 1.24) / Math.max(0.75, Math.min(1, zScale))
  const flareT = smoothstep(dims.shoulderY + dims.span * 0.095, dims.shoulderY + dims.span * 0.020, worldY)
  const bodyEase = Math.max(1.18, torsoEase + 0.055)
  const chestConeR = radiusAtHeight(dims, worldY) * bodyEase
  const bustLift = (dims.female && !dims.kid)
    ? dims.chestR * 0.07 * Math.exp(-Math.pow((worldY - (dims.hipY + dims.span * 0.70)) / (dims.span * 0.15), 2))
    : 0
  return Math.max(neckCylR, lerp(neckCylR, chestConeR + bustLift, flareT))
}

// Outer sagittal |z| of the upper torso panels (mirrors placeTorsoPanel's zCapFloor) so collars,
// stands, lapels and plackets can be placed strictly proud of the front/back chest panels.
function upperTorsoOuterZ(dims, worldY, x, torsoEase = 1.085) {
  const extraSculpt = (!dims.kid && !dims.female) ? dims.chestR * 0.05 : (dims.female && !dims.kid ? dims.chestR * 0.04 : 0)
  const upperTorsoZone = smoothstep(dims.hipY + dims.span * 0.68, dims.hipY + dims.span * 0.80, worldY)
  const coneTaper = smoothstep(dims.shoulderY + dims.span * 0.035, dims.shoulderY + dims.span * 0.105, worldY)
  const siblingScale = 1 + Math.max(0, torsoEase - 1.085) * 0.65
  const rCap = lerp(radiusAtHeight(dims, worldY) + extraSculpt + 0.014, dims.neckR * 1.28 + 0.010, coneTaper) * siblingScale
  const xf = clamp(Math.abs(x) / Math.max(0.05, rCap), 0, 0.98)
  const zCapFloor = rCap * 0.78 * Math.sqrt(Math.max(0, 1 - xf * xf)) + 0.006 * siblingScale
  return zCapFloor * upperTorsoZone
}

function collarSagittalZ(dims, worldY, x, cosPhi, torsoZScale, extraClearance = 0.006, torsoEase = 1.13) {
  const neckZ = dims.neckR * 1.25
  const flareT = smoothstep(dims.shoulderY + dims.span * 0.095, dims.shoulderY + dims.span * 0.025, worldY)
  const bodyEase = Math.max(1.15, torsoEase + 0.028)
  const bustLift = (cosPhi > 0 && dims.female && !dims.kid)
    ? dims.chestR * 0.07 * Math.exp(-Math.pow((worldY - (dims.hipY + dims.span * 0.70)) / (dims.span * 0.15), 2))
    : 0
  const extraSculpt = (!dims.kid && !dims.female) ? dims.chestR * 0.05 : (dims.female && !dims.kid ? dims.chestR * 0.04 : 0)
  const rTorso = Math.max(radiusAtHeight(dims, worldY) * bodyEase + bustLift, radiusAtHeight(dims, worldY) + extraSculpt + 0.014)
  const xFrac = clamp(Math.abs(x) / Math.max(0.06, rTorso), 0, 0.95)
  const zTorso = Math.max(
    rTorso * torsoZScale * Math.sqrt(Math.max(0.06, 1 - xFrac * xFrac)),
    upperTorsoOuterZ(dims, worldY, x, torsoEase),
  )
  return lerp(neckZ, Math.max(neckZ, zTorso), flareT) + extraClearance
}

function placeUnfoldedShawlCollar(positions2D, dims, minX, maxX, minY, maxY, torsoZScale, torsoEase = 1.13) {
  const width = Math.max(1e-4, maxX - minX)
  const height = Math.max(1e-4, maxY - minY)
  const halfW = Math.max(1e-4, 0.5 * width)
  const yOrigin = maxY + Math.max(1.8, height * 0.10)
  const ySpan = Math.max(1.0, yOrigin - minY)

  // Star-convex origin strictly below maxY in the front V-opening guarantees ny > 0
  // everywhere so inner neck vs outer leaf separate cleanly without midpoint reversal.
  const polar = positions2D.map(([xCm, yCm]) => {
    const nx = (xCm / halfW) * 1.25
    const ny = (yOrigin - yCm) / ySpan
    const theta2D = Math.atan2(nx, ny)
    const r2D = Math.hypot(nx, ny)
    return { xCm, yCm, theta2D, r2D }
  })
  const maxAbsTheta = Math.max(0.4, ...polar.map((p) => Math.abs(p.theta2D)))

  const BINS = 16
  const binMin = new Float32Array(BINS).fill(Infinity)
  const binMax = new Float32Array(BINS).fill(-Infinity)
  for (const p of polar) {
    const arc = clamp(Math.abs(p.theta2D) / maxAbsTheta, 0, 1)
    const b = clamp(Math.floor(arc * (BINS - 1)), 0, BINS - 1)
    if (p.r2D < binMin[b]) binMin[b] = p.r2D
    if (p.r2D > binMax[b]) binMax[b] = p.r2D
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let b = 0; b < BINS; b++) {
      if (!Number.isFinite(binMin[b])) binMin[b] = b > 0 && Number.isFinite(binMin[b - 1]) ? binMin[b - 1] : 0.25
      if (!Number.isFinite(binMax[b])) binMax[b] = b > 0 && Number.isFinite(binMax[b - 1]) ? binMax[b - 1] : 1.0
    }
  }

  const torsoTopY = dims.shoulderY + dims.span * (dims.kid ? 0.036 : 0.024)
  return polar.map((p) => {
    const s = p.xCm < -1e-4 ? -1 : (p.xCm > 1e-4 ? 1 : 0)
    const arcT = clamp(Math.abs(p.theta2D) / maxAbsTheta, 0, 1)
    const bF = arcT * (BINS - 1)
    const b0 = Math.floor(bF), b1 = Math.min(BINS - 1, b0 + 1), bf = bF - b0
    const rLo = lerp(binMin[b0], binMin[b1], bf)
    const rHi = Math.max(rLo + 0.08, lerp(binMax[b0], binMax[b1], bf))
    const uRad = clamp((p.r2D - rLo) / (rHi - rLo), 0, 1)
    const vLeaf = 1 - uRad

    // Wrap monotonically from center-back (PI) cleanly around both neck sides to front lapel gorge (±0.15*PI)
    const phi = Math.PI - s * lerp(0.0, 0.85 * Math.PI, arcT)
    const cosPhi = Math.cos(phi)
    const crestY = dims.shoulderY + dims.span * (dims.kid ? 0.124 : 0.116)
    const sideLeafY = dims.shoulderY + dims.span * (dims.kid ? 0.088 : 0.078)
    const frontDrop = dims.span * lerp(0.0, 0.185, smoothstep(0.48, 1.0, arcT))
    const worldY = lerp(crestY, sideLeafY, vLeaf) - frontDrop

    const effZScale = lerp(0.95, torsoZScale, Math.max(vLeaf * 0.65, smoothstep(0.45, 1.0, arcT)))
    const rRing = lerp(dims.neckR * 1.24 + 0.005, Math.min(0.122, dims.neckR * 1.68 + 0.008), vLeaf)
    const x = rRing * Math.sin(phi)
    const zRing = rRing * effZScale * cosPhi
    const zBlend = smoothstep(0.08, 0.35, Math.abs(cosPhi))
    const minAbsZ = collarSagittalZ(dims, worldY, x, cosPhi, torsoZScale, 0.015 + 0.006 * vLeaf, torsoEase)
    const zMag = lerp(Math.abs(zRing), Math.max(Math.abs(zRing), minAbsZ), zBlend)
    const z = (cosPhi >= 0 ? 1 : -1) * zMag
    return [x, worldY, z]
  })
}

export function placeAttachNeck(positions2D, dims, side = 0, neckKind = null, hint = null, torsoEase = 1.13) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  const width = Math.max(1e-4, maxX - minX)
  const height = Math.max(1e-4, maxY - minY)
  const torsoZScale = dims.female ? 0.80 : 0.82
  const cx = 0.5 * (minX + maxX)

  // Shoulder epaulettes sit cleanly atop bilateral R/L shoulder crests
  if (neckKind === 'epaulette') {
    const s = side === 0 ? 1 : side
    const isLongX = width >= height
    return positions2D.map(([xCm, yCm]) => {
      const uX = clamp((xCm - minX) / Math.max(1e-4, width), 0, 1)
      const uY = clamp((yCm - minY) / Math.max(1e-4, height), 0, 1)
      const uLong = isLongX ? (s > 0 ? uX : 1 - uX) : uY
      const vShort = isLongX ? (uY - 0.5) : (uX - 0.5)
      const spanShoulder = Math.max(0.04, dims.shoulderHalf - dims.neckR * 1.15)
      const x = s * (dims.neckR * 1.12 + uLong * spanShoulder * 0.84)
      const worldY = dims.shoulderY + dims.span * lerp(dims.kid ? 0.092 : 0.086, dims.kid ? 0.022 : 0.018, uLong) + 0.002 + 0.0025 * Math.max(0, 1 - 4 * vShort * vShort)
      const z = vShort * cm(isLongX ? height : width) * 0.95
      return [x, worldY, z]
    })
  }

  // Center-front plackets, wide symmetric chest facings, and paired bilateral notched/peaked lapels
  if (neckKind === 'lapel-facing' || neckKind === 'placket-facing') {
    const isCenteredPlacket = neckKind === 'placket-facing' || (side === 0 && width <= 6.2)
    const isCenteredWideFacing = neckKind === 'lapel-facing' && side === 0 && width > 6.2
    const topStartY = dims.shoulderY + dims.span * (isCenteredPlacket ? 0.034 : 0.028)
    const vertScale = height <= 10 ? 0.65 : 0.72
    const bodyEase = Math.max(1.18, torsoEase + 0.055)
    if (isCenteredPlacket || isCenteredWideFacing) {
      return positions2D.map(([xCm, yCm]) => {
        const uC = clamp((xCm - cx) / Math.max(1e-4, 0.5 * width), -1, 1)
        const vDown = clamp((yCm - minY) / height, 0, 1)
        const worldY = topStartY - cm(yCm - minY) * vertScale
        const torsoR = Math.max(
          collarSurfaceFloorR(dims, worldY, torsoZScale, torsoEase),
          radiusAtHeight(dims, worldY) * (isCenteredPlacket ? bodyEase : bodyEase + 0.015),
        ) + 0.009
        const halfPhi = isCenteredPlacket
          ? clamp(cm(0.5 * width) / Math.max(0.08, torsoR * torsoZScale), 0.015 * Math.PI, 0.052 * Math.PI)
          : (height <= 10 ? 0.42 * Math.PI : lerp(0.24 * Math.PI, 0.14 * Math.PI, vDown))
        const phi = uC * halfPhi
        const xPl = torsoR * Math.sin(phi)
        const zPl = Math.max(torsoR * torsoZScale * Math.cos(phi), upperTorsoOuterZ(dims, worldY, xPl, torsoEase) + (isCenteredPlacket ? 0.007 : 0.010))
        return [xPl, worldY, zPl]
      })
    }
    const s = side === 0 ? 1 : side
    return positions2D.map(([xCm, yCm]) => {
      const worldY = topStartY - cm(yCm - minY) * vertScale
      const torsoR = Math.max(
        collarSurfaceFloorR(dims, worldY, torsoZScale, torsoEase),
        radiusAtHeight(dims, worldY) * (bodyEase + 0.018),
      ) + 0.009
      const vDown = clamp((yCm - minY) / height, 0, 1)
      const uWidth = s > 0 ? clamp((xCm - minX) / width, 0, 1) : clamp((maxX - xCm) / width, 0, 1)
      const phiInner = lerp(0.115 * Math.PI, 0.022 * Math.PI, smoothstep(0.0, 0.85, vDown))
      const maxLapelSpan = clamp(cm(width) * 0.92 / Math.max(0.10, torsoR), 0.06 * Math.PI, 0.22 * Math.PI)
      const phi = s * (phiInner + uWidth * maxLapelSpan)
      const lapelRoll = 0.004 * Math.sin(uWidth * Math.PI)
      const rOut = torsoR + lapelRoll
      const xLap = rOut * Math.sin(phi)
      const zLap = Math.max(rOut * torsoZScale * Math.cos(phi), upperTorsoOuterZ(dims, worldY, xLap, torsoEase) + 0.011)
      return [xLap, worldY, zLap]
    })
  }
  if (neckKind === 'yoke' && side === 0) {
    const zSignYoke = hint?.isFrontYoke ? 1 : -1
    return positions2D.map(([xCm, yCm]) => {
      const worldY = hint?.isLeotardYoke
        ? (dims.shoulderY - cm(yCm - minY) * 0.85)
        : ((dims.shoulderY + dims.span * (dims.kid ? 0.092 : 0.084)) - cm(yCm - minY) * 0.82)
      const u = clamp((xCm - cx) / Math.max(1e-4, 0.5 * width), -1, 1)
      const phi = u * 0.42 * Math.PI
      const rOut = Math.max(dims.neckR * 1.35 / torsoZScale, radiusAtHeight(dims, worldY) * 1.145 + 0.006)
      const xY = rOut * Math.sin(phi)
      const zMagY = Math.max(rOut * torsoZScale * Math.cos(phi), upperTorsoOuterZ(dims, worldY, xY, torsoEase) + 0.005)
      return [xY, worldY, zSignYoke * zMagY]
    })
  }

  // Preserve original neck/shoulder draping for hoods, capes, cape overlays, and neckline bindings
  if (neckKind === 'hood' || neckKind === 'cape' || neckKind === 'cape-overlay' || neckKind === 'other') {
    if (height > width * 1.35) {
      const isOnePieceBack = side === 0
      const s = side === 0 ? 1 : side
      return positions2D.map(([xCm, yCm]) => {
        const uY = clamp((yCm - minY) / height, 0, 1)
        const uX = clamp((xCm - minX) / width, 0, 1)
        const edgeDist = Math.abs(uY - 0.5) * 2
        const frontDrop = dims.span * 0.022 * smoothstep(0.35, 1.0, edgeDist)
        const worldY = isOnePieceBack
          ? lerp(dims.shoulderY + dims.span * 0.036, dims.shoulderY + dims.span * 0.002, uX) - frontDrop
          : lerp(dims.shoulderY + dims.span * 0.012, dims.shoulderY - Math.min(cm(height) * 0.62, dims.span * 0.40), uY)
        const phi = isOnePieceBack
          ? (Math.PI + lerp(-0.78 * Math.PI, 0.78 * Math.PI, uY))
          : (s * lerp(Math.PI, 0.20 * Math.PI, uY))
        const torsoR = isOnePieceBack
          ? lerp(dims.neckR * 1.34, dims.neckR * 1.56, uX)
          : Math.max(dims.neckR * 1.38, radiusAtHeight(dims, worldY) * lerp(0.92, 1.16, uY))
        const rOut = Math.max(dims.neckR * 1.34, torsoR + uX * 0.005)
        const effZScale = isOnePieceBack ? lerp(0.90, torsoZScale, uX) : lerp(0.92, torsoZScale, uY)
        return [rOut * Math.sin(phi), worldY, rOut * effZScale * Math.cos(phi)]
      })
    }
    const yNeckBase = dims.shoulderY - dims.span * 0.020
    const yChestSlope = dims.shoulderY - dims.span * 0.18
    const collarTopY = dims.shoulderY + dims.span * 0.036
    const thetaCenter = side !== 0 ? side * Math.PI * 0.45 : Math.PI
    return positions2D.map(([xCm, yCm]) => {
      const worldY = collarTopY - cm(yCm - minY) * 0.56
      let r
      let effZScale
      if (worldY >= yNeckBase) {
        const tNeck = clamp((collarTopY - worldY) / Math.max(1e-6, collarTopY - yNeckBase), 0, 1)
        r = lerp(dims.neckR * 1.34, dims.neckR * 1.38, tNeck)
        effZScale = lerp(0.96, 0.90, tNeck)
      } else {
        const tSlope = clamp((yNeckBase - worldY) / Math.max(1e-6, yNeckBase - yChestSlope), 0, 1)
        const bustLift = (dims.female && !dims.kid)
          ? dims.chestR * 0.07 * Math.exp(-Math.pow((worldY - (dims.hipY + dims.span * 0.70)) / (dims.span * 0.15), 2))
          : 0
        const torsoR = radiusAtHeight(dims, worldY) * 1.16 + bustLift
        r = lerp(dims.neckR * 1.38, torsoR, tSlope)
        effZScale = lerp(0.90, torsoZScale, tSlope)
      }
      const rEff = r * (1 + effZScale) * 0.5
      const deltaPhi = clamp(cm(xCm - cx) / Math.max(0.05, rEff), -Math.PI * 0.92, Math.PI * 0.92)
      const phi = thetaCenter + deltaPhi
      const minR = (dims.neckR * 1.30) / Math.min(1, effZScale)
      const vLeaf = clamp((yCm - minY) / Math.max(2, height), 0, 1)
      const rOut = Math.max(minR, r + 0.004 * (Math.abs(deltaPhi) / Math.PI) + 0.012 * vLeaf)
      return [rOut * Math.sin(phi), worldY, rOut * effZScale * Math.cos(phi)]
    })
  }

  // Horseshoe notched/shawl/undercollar pieces unfolded across center-back
  if ((neckKind === 'collar' || neckKind === 'undercollar') && (hint?.isUnfoldedShawlCollar || neckKind === 'undercollar' || height > width * 1.35 || (height > 12 && width > 12))) {
    return placeUnfoldedShawlCollar(positions2D, dims, minX, maxX, minY, maxY, torsoZScale, torsoEase)
  }

  // Upright standing bands: mandarin/nehru/thobe stands, shirt collar stands, bomber rib bands
  const isStandingBand = (neckKind === 'collar-stand' || neckKind === 'collar-band') && height <= 10
  if (isStandingBand) {
    const standH = clamp(cm(height) * 0.92, 0.038, 0.052)
    const isBandStyle = neckKind === 'collar-band'
    const wrapBand = isBandStyle ? 1.012 * Math.PI : 1.028 * Math.PI
    return positions2D.map(([xCm, yCm]) => {
      const uX = clamp((xCm - cx) / Math.max(1e-4, 0.5 * width), -1, 1)
      const vRaw = clamp((yCm - minY) / height, 0, 1)
      const vUp = hint?.neckAtMinY ? vRaw : (1 - vRaw)
      const phi = Math.PI - uX * wrapBand
      const cosPhi = Math.cos(phi)
      const frontW = Math.max(0, cosPhi)
      const frontCurve = Math.pow(frontW, 0.48)
      const frontSpanBand = isBandStyle ? (dims.kid ? 0.004 : 0.000) : (dims.kid ? 0.002 : 0.000)
      const baseY = lerp(
        dims.shoulderY + dims.span * (dims.kid ? 0.098 : 0.090),
        dims.shoulderY + dims.span * frontSpanBand,
        frontCurve,
      )
      const worldY = baseY + standH * vUp
      const effZScale = lerp(0.92, 0.96, vUp)
      const bandR = dims.neckR * lerp(1.28, 1.22, vUp) + 0.005 * (1 - vUp)
      const x = bandR * Math.sin(phi)
      const zRing = bandR * effZScale * cosPhi
      const zFloor = collarSagittalZ(dims, worldY, x, cosPhi, torsoZScale, 0.012 * (1 - vUp * 0.35), torsoEase)
      const zBlend = smoothstep(0.06, 0.30, Math.abs(cosPhi))
      const zMag = lerp(Math.abs(zRing), Math.max(Math.abs(zRing), zFloor), zBlend)
      const cfTabOverlap = uX > 0.65 ? (isBandStyle ? 0.0012 : 0.0018) * smoothstep(0.65, 1.0, uX) : 0
      return [x, worldY, (cosPhi >= 0 ? 1 : -1) * (zMag + cfTabOverlap)]
    })
  }

  // Turned-down shirt, polo, camp, sailor & Peter-Pan collars:
  // inner stand roll rises at neck crest then folds outward and downward onto shoulders & chest
  const cStyle = hint?.collarStyleHint || 'pointed'
  const standRise = cStyle === 'peter-pan'
    ? dims.span * 0.026
    : (cStyle === 'camp' ? dims.span * 0.036 : (cStyle === 'sailor' ? dims.span * 0.038 : dims.span * (hint?.hasCollarStand ? 0.052 : 0.046)))
  const vRoll = cStyle === 'peter-pan' ? 0.14 : 0.20
  const rRollStand = dims.neckR * 1.25 + (hint?.hasCollarStand ? 0.007 : 0.005)
  const rLeafMax = Math.min(0.128, dims.neckR * (cStyle === 'sailor' ? 2.02 : (cStyle === 'peter-pan' ? 1.82 : 1.76)) + 0.008)
  const thetaCenter = side !== 0 ? side * Math.PI * 0.45 : Math.PI

  // Measure smoothed per-|x| vertical span (ignoring lower tip vertices when populating colMinY
  // so overhanging collar points extend cleanly to vLocal=1 instead of clamping against themselves).
  const COL_BINS = 16
  const colMinY = new Float32Array(COL_BINS).fill(Infinity)
  const colMaxY = new Float32Array(COL_BINS).fill(-Infinity)
  const halfSpanColX = Math.max(1e-4, 0.5 * width)
  const minBandCutY = minY + height * 0.45
  let rawNeckMaxAbsX = 0
  const neckEdgeCutY = minY + height * 0.22
  for (const [xCm, yCm] of positions2D) {
    const uAbs = clamp(Math.abs(xCm - cx) / halfSpanColX, 0, 1)
    const b = clamp(Math.floor(uAbs * (COL_BINS - 1)), 0, COL_BINS - 1)
    if (yCm <= minBandCutY && yCm < colMinY[b]) colMinY[b] = yCm
    if (yCm > colMaxY[b]) colMaxY[b] = yCm
    if (yCm <= neckEdgeCutY) rawNeckMaxAbsX = Math.max(rawNeckMaxAbsX, Math.abs(xCm - cx))
  }
  const neckHalfSpanX = (cStyle !== 'camp' && cStyle !== 'sailor' && rawNeckMaxAbsX > halfSpanColX * 0.65)
    ? rawNeckMaxAbsX
    : halfSpanColX
  for (let pass = 0; pass < 3; pass++) {
    for (let b = 0; b < COL_BINS; b++) {
      if (!Number.isFinite(colMinY[b])) colMinY[b] = b > 0 && Number.isFinite(colMinY[b - 1]) ? colMinY[b - 1] : minY
      if (!Number.isFinite(colMaxY[b])) colMaxY[b] = b > 0 && Number.isFinite(colMaxY[b - 1]) ? colMaxY[b - 1] : maxY
    }
  }

  return positions2D.map(([xCm, yCm]) => {
    const uXLeaf = clamp((xCm - cx) / halfSpanColX, -1, 1)
    const uXNeck = clamp((xCm - cx) / neckHalfSpanX, -1, 1)
    const bF = Math.abs(uXLeaf) * (COL_BINS - 1)
    const b0 = Math.floor(bF), b1 = Math.min(COL_BINS - 1, b0 + 1), bf = bF - b0
    const localMinY = lerp(colMinY[b0], colMinY[b1], bf)
    const localMaxY = lerp(colMaxY[b0], colMaxY[b1], bf)
    const vLocal = clamp((yCm - localMinY) / Math.max(1.2, localMaxY - localMinY), 0, 1)
    const tLeaf = vLocal <= vRoll ? 0 : smoothstep(vRoll, 1.0, vLocal)
    const uX = lerp(uXNeck, uXLeaf, tLeaf)
    const wrapSpan = cStyle === 'camp'
      ? lerp(0.89 * Math.PI, 0.77 * Math.PI, tLeaf)
      : (cStyle === 'sailor'
        ? lerp(0.92 * Math.PI, 0.78 * Math.PI, tLeaf)
        : (cStyle === 'peter-pan'
          ? lerp(0.982 * Math.PI, 0.925 * Math.PI, tLeaf)
          : lerp(0.985 * Math.PI, 0.865 * Math.PI, tLeaf)))
    const phi = side !== 0 ? (thetaCenter + uX * wrapSpan) : (thetaCenter - uX * wrapSpan)
    const cosPhi = Math.cos(phi)
    const frontW = Math.max(0, cosPhi)
    const backW = Math.max(0, -cosPhi)
    const absFrontTip = smoothstep(0.58, 1.0, Math.abs(uXLeaf))

    const frontBaseSpan = hint?.hasCollarStand ? (dims.kid ? 0.024 : 0.020) : (dims.kid ? 0.014 : 0.010)
    const frontCurve = Math.pow(frontW, 0.55)
    const neckBaseY = lerp(
      dims.shoulderY + dims.span * (dims.kid ? 0.100 : 0.092),
      dims.shoulderY + dims.span * frontBaseSpan,
      frontCurve,
    )
    const crestY = neckBaseY + standRise
    const sideOuterY = dims.shoulderY + dims.span * (dims.kid ? 0.092 : 0.084)
    const backOuterY = dims.shoulderY + dims.span * (cStyle === 'sailor' ? -0.045 : (dims.kid ? 0.066 : 0.058))
    const frontOuterY = dims.shoulderY - dims.span * (cStyle === 'peter-pan'
      ? 0.006
      : (cStyle === 'camp' ? (0.016 + 0.024 * absFrontTip) : (0.018 + 0.032 * absFrontTip)))
    const sideBackY = lerp(sideOuterY, backOuterY, smoothstep(0.05, 0.80, backW))
    const outerLeafY = lerp(sideBackY, frontOuterY, smoothstep(0.05, 0.80, frontW))

    const worldY = vLocal <= vRoll
      ? lerp(neckBaseY + standRise * 0.90, crestY, smoothstep(0, vRoll, vLocal))
      : lerp(crestY, outerLeafY, tLeaf)

    const effZScale = lerp(0.95, torsoZScale, tLeaf * 0.85)
    const rCrest = rRollStand + 0.006 * (vLocal <= vRoll ? vLocal / vRoll : 1)
    const rRing = vLocal <= vRoll ? lerp(rRollStand, rCrest, vLocal / vRoll) : lerp(rCrest, rLeafMax, tLeaf)
    const x = rRing * Math.sin(phi)
    const zRing = rRing * effZScale * cosPhi
    const zBlend = smoothstep(0.06, 0.30, Math.abs(cosPhi))
    const minAbsZ = collarSagittalZ(dims, worldY, x, cosPhi, torsoZScale, 0.012 + 0.015 * tLeaf + 0.005 * tLeaf * absFrontTip, torsoEase)
    const zMag = lerp(Math.abs(zRing), Math.max(Math.abs(zRing), minAbsZ), zBlend)
    const z = (cosPhi >= 0 ? 1 : -1) * zMag
    return [x, worldY, z]
  })
}

export function placeAttachWaist(positions2D, dims, zSign = 1, pose = 'standing', foldAtBack = false, hint = null) {
  const isBriefWaist = hint?.briefRiseCm != null
  const riseT = isBriefWaist ? clamp((hint.briefRiseCm - 7) / 11, 0, 1) : 1
  const briefTopWorldY = dims.hipY + dims.span * lerp(hint?.hasBriefLeg ? 0.11 : 0.08, 0.28, riseT)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const topWorldY = isBriefWaist
    ? (hint?.sewnBriefWaist ? briefTopWorldY + cm(Math.max(0, maxY - minY)) : (briefTopWorldY + 0.002))
    : (dims.hipY + dims.span * 0.44)
  const zScale = dims.female ? 0.72 : 0.78
  const cx = bboxCenterX(positions2D)
  const halfW = Math.max(0, 0.5 * (maxX - minX))
  const panelHeightCm = Math.max(1, maxY - minY)
  const isPeplum = hint?.schemaRole === 'peplum-front' || hint?.schemaRole === 'peplum-back'
  const peplumBinHW = isPeplum ? computeSmoothedRowHalfWidths(positions2D, minY, panelHeightCm, cx) : null
  return positions2D.map(([xCm, yCm]) => {
    const worldY = topWorldY - cm(yCm - minY)
    // Keep 1.21 * zScale at waist (satisfying elliptical waist ring pin/test), then blend
    // to 1.135 * 0.94 below hipY so long peplums/overskirts (`womens_dress` `skirt_front`)
    // drape flush against `frontPanel` (1.13 * 0.94) instead of ballooning out in front.
    const hipBlend = smoothstep(dims.hipY + dims.span * 0.12, dims.hipY - dims.span * 0.08, worldY)
    const isOuterBelt = !isBriefWaist && (hint?.schemaRole === 'belt' || hint?.isBeltTrim)
    const isStretchWaist = !isBriefWaist && !isOuterBelt && (hint?.isFittedIntimate || hint?.isStretchFitted)
    const scaleFactor = isBriefWaist
      ? (hint?.sewnBriefWaist ? 0.996 : 1.004)
      : (isOuterBelt
        ? lerp(1.26, 1.18, hipBlend)
        : (isStretchWaist ? (hint.isFittedIntimate ? 1.02 : 1.05) : lerp(1.21, 1.135, hipBlend)))
    const baseR = isBriefWaist
      ? (radiusAtHeight(dims, worldY) * scaleFactor)
      : isOuterBelt
        ? (Math.max(dims.waistR * 1.06, radiusAtHeight(dims, worldY)) * lerp(1.14, 1.15, hipBlend))
        : (Math.max(dims.waistR * 0.96, radiusAtHeight(dims, worldY)) * scaleFactor)
    const effZScale = (isBriefWaist || isStretchWaist)
      ? zScale
      : isOuterBelt
        ? Math.max(0.90, lerp(zScale, 0.94, hipBlend))
        : lerp(zScale, 0.94, hipBlend)
    let x, z
    if (isBriefWaist && hint?.sewnBriefWaist && halfW > 1e-4) {
      // Unsewn-end-at-x=0 -> left hip (-PI/2), mid-front at u=0.25 (0), right hip at u=0.5 (+PI/2), mid-back at u=0.75 (PI)
      const u = clamp((xCm - minX) / (2 * halfW), 0, 1)
      const phi = (u - 0.25) * 2 * Math.PI
      x = baseR * Math.sin(phi)
      z = baseR * effZScale * Math.cos(phi)
    } else if (isBriefWaist && halfW > 1e-4) {
      const frac = clamp((xCm - cx) / halfW, -1, 1)
      const phi = frac * Math.PI * 0.995
      const rOut = baseR + 0.002
      x = rOut * Math.sin(phi)
      z = rOut * effZScale * Math.cos(phi)
    } else if (isPeplum && peplumBinHW) {
      const rowHW = Math.max(1e-2, sampleRowHalfW(peplumBinHW, yCm, minY, panelHeightCm, halfW))
      const phi = clamp(((xCm - cx) / rowHW) * Math.PI * 0.50, -Math.PI * 0.50, Math.PI * 0.50)
      x = baseR * Math.sin(phi)
      z = zSign * baseR * effZScale * Math.cos(phi)
    } else if (isOuterBelt && hint?.sewnBeltClose && halfW > 1e-4) {
      const frac = clamp((xCm - cx) / halfW, -1, 1)
      const phi = frac * Math.PI * 0.995
      const rOut = baseR + 0.014
      x = rOut * Math.sin(phi)
      z = rOut * effZScale * Math.cos(phi)
    } else if (foldAtBack && halfW > 1e-4) {
      const frac = clamp(Math.abs(xCm - cx) / halfW, 0, 1)
      const phi = (xCm >= cx ? 1 : -1) * Math.PI * (1 - frac)
      const rOut = baseR + (isOuterBelt ? 0.012 : (isStretchWaist ? 0.002 : 0.003 * frac))
      x = rOut * Math.sin(phi)
      z = rOut * effZScale * Math.cos(phi)
    } else {
      const rEff = baseR * (1 + effZScale) * 0.5
      const phi = clamp(cm(xCm - cx) / rEff, -Math.PI * 0.96, Math.PI * 0.96)
      const rOut = baseR + (isOuterBelt ? 0.012 : (isStretchWaist ? 0.002 : (0.006 + 0.003 * (Math.abs(phi) / Math.PI))))
      x = rOut * Math.sin(phi)
      z = zSign * rOut * effZScale * Math.cos(phi)
    }
    return applySeatedSkirtDrape(x, worldY, z, dims, zSign, pose)
  })
}

export function placeAttachHem(positions2D, dims, side = 0, pose = 'standing', hint = null, poseOpts = null) {
  if (hint?.isLegOpeningElastic) {
    const sSide = side === 0 ? 1 : side
    let minX = Infinity, maxX = -Infinity, minY = Infinity
    for (const [x, y] of positions2D) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
    }
    const widthCm = Math.max(1e-4, maxX - minX)
    const topY = minY
    const zScale = dims.female ? 0.72 : 0.78
    const riseT = clamp(((hint.briefRiseCm ?? 12) - 7) / 11, 0, 1)
    const crotchWorldY = dims.hipY - dims.span * 0.146
    const maxCrotchZ = dims.hipR * zScale * 0.36

    if (hint.hasBriefLeg) {
      const legDrop = clamp(0.175 + (cm(hint.legExtCm || 5) / Math.max(0.20, dims.span)) * 0.34, 0.185, 0.285)
      const hemWorldY = dims.hipY - dims.span * legDrop
      const joints = resolvePlacementPoseJoints(dims, pose, poseOpts)
      const leg = joints.legs[sSide]
      const tLeg = clamp((leg.hip[1] - hemWorldY) / Math.max(0.15, leg.hip[1] - leg.knee[1]), 0, 0.45)
      const legCenter = lerp3(leg.hip, leg.knee, tLeg)
      const rxT = Math.min(dims.thighR * 0.92, Math.abs(leg.hip[0]) * 0.90) * 1.008 + 0.001
      const rzT = dims.thighR * 0.94 * 1.008 + 0.001
      return positions2D.map(([xCm, yCm]) => {
        const uRaw = clamp((xCm - minX) / widthCm, 0, 1)
        const uAlong = sSide > 0 ? uRaw : 1 - uRaw
        // Wrap full 360 around thigh cuff: 0 = lateral outseam (+X), 0.25 = front, 0.5 = medial inseam, 0.75 = back, 1 = outseam
        const ang = uAlong * 2 * Math.PI
        const thetaT = Math.PI * 0.5 - ang
        const yOff = -cm(yCm - topY) * 0.75
        return [
          legCenter[0] + sSide * rxT * Math.sin(thetaT),
          hemWorldY + yOff,
          legCenter[2] + rzT * Math.cos(thetaT),
        ]
      })
    }

    const sideBotY = dims.hipY + dims.span * lerp(-0.02, 0.06, riseT)
    return positions2D.map(([xCm, yCm]) => {
      const uRaw = clamp((xCm - minX) / widthCm, 0, 1)
      const uAlong = sSide > 0 ? uRaw : 1 - uRaw
      const ang = uAlong * 2 * Math.PI
      const tCurve = 0.5 * (1 - Math.cos(ang))
      const yBase = lerp(sideBotY, crotchWorldY, Math.sin(tCurve * Math.PI * 0.5))
      const y = Math.max(crotchWorldY - 0.004, yBase - cm(yCm - topY) * 0.70)
      const theta = (Math.pow(Math.max(0, 1 - tCurve), 1.35) * 0.86 + 0.14) * Math.PI * 0.5
      const zSignHem = Math.sin(ang) >= 0 ? 1 : -1
      const pelvR = radiusAtHeight(dims, Math.max(dims.hipY - dims.span * 0.02, yBase)) * (zSignHem < 0 ? 1.012 : 1.004)
      const zFade = smoothstep(0, 0.18, Math.abs(Math.sin(ang)))
      const xPelv = sSide * pelvR * Math.sin(theta)
      const zPelv = zSignHem * pelvR * zScale * Math.cos(theta) * zFade
      const xBlend = smoothstep(0.22, 1.0, tCurve)
      const zBlend = smoothstep(zSignHem < 0 ? 0.64 : 0.52, 1.0, tCurve)
      return [
        lerp(xPelv, sSide * dims.hipR * 0.14, xBlend),
        y,
        lerp(zPelv, zSignHem * maxCrotchZ * zFade, zBlend),
      ]
    })
  }

  if (hint?.isSkirtTier) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const [x, y] of positions2D) {
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
    }
    const widthCm = Math.max(1e-4, maxX - minX)
    const heightCm = Math.max(4, maxY - minY)
    const tierIdx = hint.tierIndex ?? 0
    const tierHWorld = cm(heightCm) * 0.88
    const baseTopY = (dims.hipY + dims.span * 0.44) + (hint.hasUpperBodice ? 0.025 : 0)
    const tierTopY = baseTopY - tierIdx * tierHWorld * 0.78
    const zScale = dims.female ? 0.78 : 0.82
    return positions2D.map(([xCm, yCm]) => {
      const uX = clamp((xCm - minX) / widthCm, 0, 1)
      const uY = clamp((yCm - minY) / heightCm, 0, 1)
      const worldY = tierTopY - cm(yCm - minY) * 0.90
      const theta = (uX - 0.5) * 2 * Math.PI
      const effZ = lerp(zScale, 0.95, smoothstep(dims.hipY + dims.span * 0.10, dims.hipY - dims.span * 0.10, worldY))
      const rOut = Math.max(dims.waistR * 1.06, radiusAtHeight(dims, Math.max(dims.hipY, worldY))) * (1.16 + tierIdx * 0.07 + uY * 0.12)
      return applySeatedSkirtDrape(rOut * Math.sin(theta), worldY, rOut * effZ * Math.cos(theta), dims, Math.cos(theta) >= 0 ? 1 : -1, pose)
    })
  }

  const topWorldY = dims.hipY - dims.legLen * 0.1
  const zScale = dims.female ? 0.78 : 0.82
  const cx = bboxCenterX(positions2D)
  const thetaCenter = side * Math.PI * 0.35
  return positions2D.map(([xCm, yCm]) => {
    const worldY = topWorldY - cm(yCm)
    const baseR = Math.max(dims.hipR * 0.95, radiusAtHeight(dims, worldY)) * 1.15
    const rEff = baseR * (1 + zScale) * 0.5
    const phi = thetaCenter + cm(xCm - cx) / rEff
    const minR = (dims.neckR * 1.24) / zScale
    const rOut = Math.max(minR, baseR + 0.004 * (Math.abs(phi) / Math.PI))
    return applySeatedSkirtDrape(rOut * Math.sin(phi), worldY, rOut * zScale * Math.cos(phi), dims, Math.cos(phi) >= 0 ? 1 : -1, pose)
  })
}

export function placeAttachBody(positions2D, dims, zSign = 1, side = 0, hint = null) {
  let minY = Infinity, maxY = -Infinity
  for (const [, y] of positions2D) { if (y < minY) minY = y; if (y > maxY) maxY = y }
  const isFullLining = (maxY - minY) > 25
  const isSingleBackCenter = zSign < 0 && side === 0
  const isInSeamPocket = Boolean(hint?.isInSeamPocket)
  const isExteriorPatch = !isFullLining && !isSingleBackCenter && !isInSeamPocket
  const topWorldY = isFullLining
    ? (dims.shoulderY - dims.span * 0.035)
    : isSingleBackCenter
      ? (dims.shoulderY - dims.span * 0.06)
      : (isInSeamPocket ? (dims.hipY + dims.span * 0.24) : (dims.hipY + dims.span * 0.16))
  const zScale = isExteriorPatch
    ? (dims.female ? 0.90 : 0.94)
    : (dims.female ? 0.80 : 0.84)
  const cx = bboxCenterX(positions2D)
  const effSide = (isFullLining || isSingleBackCenter) ? side : (side !== 0 ? side : (isInSeamPocket ? 1 : 0.52))
  const thetaCenter = isInSeamPocket
    ? (effSide * Math.PI * 0.48)
    : (isExteriorPatch ? (effSide * Math.PI * 0.30) : (effSide * Math.PI * 0.40))
  const scale = hint?.isFittedIntimate
    ? (isFullLining ? 1.025 : 1.045)
    : isInSeamPocket
      ? 1.032
      : (isFullLining ? 1.085 : (isExteriorPatch ? 1.165 : 1.105))
  return positions2D.map(([xCm, yCm]) => {
    const worldY = topWorldY - cm(yCm - minY)
    const baseR = Math.max(dims.chestR * 0.90, radiusAtHeight(dims, worldY)) * scale
    const rEff = baseR * (1 + zScale) * 0.5
    const phi = thetaCenter + cm(xCm - cx) / rEff
    const minR = (dims.neckR * 1.24) / zScale
    const rOut = Math.max(minR, baseR + 0.003 * (Math.abs(phi) / Math.PI))
    return [rOut * Math.sin(phi), worldY, zSign * rOut * zScale * Math.cos(phi)]
  })
}

export function placeAttachCrotch(positions2D, dims, hint = null) {
  const cx = bboxCenterX(positions2D)
  let minY = Infinity, maxY = -Infinity
  for (const [, y] of positions2D) { if (y < minY) minY = y; if (y > maxY) maxY = y }
  const h = Math.max(1e-4, maxY - minY)
  const saddleY = dims.hipY - dims.span * 0.146 + (hint?.layerOffset || 0)
  const zScale = dims.female ? 0.72 : 0.78
  const maxZ = dims.hipR * zScale * 0.36
  return positions2D.map(([xCm, yCm]) => {
    const u = (yCm - minY) / h // 0 front -> 0.5 saddle bottom -> 1 back
    const arch = Math.sin(Math.PI * u)
    const y = saddleY + (1 - arch) * dims.span * 0.010
    const z = lerp(maxZ, -maxZ, u)
    const x = clamp(cm(xCm - cx), -dims.hipR * 0.24, dims.hipR * 0.24)
    return [x, y, z]
  })
}

export function placeAttachWrist(positions2D, dims, side = 1, pose = 'standing', poseOpts = null, hint = null) {
  const s = side === 0 ? 1 : side
  const cx = bboxCenterX(positions2D)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  const widthCm = Math.max(12, maxX - minX)
  const bandH = cm(maxY - minY)
  const joints = resolvePlacementPoseJoints(dims, pose, poseOpts)
  const arm = joints.arms[s]
  const upperLen = Math.hypot(arm.elbow[0] - arm.shoulder[0], arm.elbow[1] - arm.shoulder[1], arm.elbow[2] - arm.shoulder[2])
  const foreLen = Math.hypot(arm.wrist[0] - arm.elbow[0], arm.wrist[1] - arm.elbow[1], arm.wrist[2] - arm.elbow[2])
  // Short-sleeve designs: the cuff-like trim belongs at the sleeve hem on the upper arm,
  // not at the wrist (which left floating rings below the sleeve).
  const sleeveReach = hint?.sleeveLengthCm ? cm(hint.sleeveLengthCm) : null
  if (sleeveReach != null && sleeveReach < 0.78 * (upperLen + foreLen)) {
    const reach = clamp(sleeveReach * 0.92, 0.06, upperLen * 0.98)
    const tU = reach / Math.max(1e-4, upperLen)
    const dirU = unitVec(arm.elbow[0] - arm.shoulder[0], arm.elbow[1] - arm.shoulder[1], arm.elbow[2] - arm.shoulder[2])
    const upOut = transportVec([s, 0, 0], [0, -1, 0], dirU)
    const upFront = transportVec([0, 0, 1], [0, -1, 0], dirU)
    const orthoU = orthonormalPerpBasis(dirU, upOut, upFront)
    const cuffRU = dims.upperR * lerp(1.16, 0.98, tU) + 0.016
    const base = [
      arm.shoulder[0] + (arm.elbow[0] - arm.shoulder[0]) * tU,
      arm.shoulder[1] + (arm.elbow[1] - arm.shoulder[1]) * tU,
      arm.shoulder[2] + (arm.elbow[2] - arm.shoulder[2]) * tU,
    ]
    return positions2D.map(([xCm, yCm]) => {
      const along = bandH * 0.5 - cm(yCm - minY)
      const alpha = clamp((xCm - cx) / Math.max(1e-4, 0.5 * widthCm), -1, 1) * Math.PI * 0.98
      const cOut = cuffRU * Math.cos(alpha)
      const cFront = -s * cuffRU * Math.sin(alpha)
      return [
        base[0] - dirU[0] * along + cOut * orthoU.out[0] + cFront * orthoU.front[0],
        base[1] - dirU[1] * along + cOut * orthoU.out[1] + cFront * orthoU.front[1],
        base[2] - dirU[2] * along + cOut * orthoU.out[2] + cFront * orthoU.front[2],
      ]
    })
  }
  const dir = unitVec(arm.wrist[0] - arm.elbow[0], arm.wrist[1] - arm.elbow[1], arm.wrist[2] - arm.elbow[2])
  const upperDir = unitVec(arm.elbow[0] - arm.shoulder[0], arm.elbow[1] - arm.shoulder[1], arm.elbow[2] - arm.shoulder[2])
  const upperOut = transportVec([s, 0, 0], [0, -1, 0], upperDir)
  const upperFront = transportVec([0, 0, 1], [0, -1, 0], upperDir)
  const ortho = orthonormalPerpBasis(dir, transportVec(upperOut, upperDir, dir), transportVec(upperFront, upperDir, dir))
  const [ox, oy, oz] = ortho.out
  const [fx, fy, fz] = ortho.front
  const cuffR = Math.max(dims.upperR * 0.72, (arm.wristR || dims.upperR * 0.52) * 1.24) + 0.014
  return positions2D.map(([xCm, yCm]) => {
    const uFromBot = bandH * 0.78 - cm(yCm - minY)
    const cxPt = arm.wrist[0] - dir[0] * uFromBot
    const cyPt = arm.wrist[1] - dir[1] * uFromBot
    const czPt = arm.wrist[2] - dir[2] * uFromBot
    const alpha = clamp((xCm - cx) / Math.max(1e-4, 0.5 * widthCm), -1, 1) * Math.PI * 0.98
    const cOut = cuffR * Math.cos(alpha)
    const cFront = -s * cuffR * Math.sin(alpha)
    return [cxPt + cOut * ox + cFront * fx, cyPt + cOut * oy + cFront * fy, czPt + cOut * oz + cFront * fz]
  })
}

export function placeAttachHemBand(positions2D, dims, pose = 'standing', hint = null) {
  let minY = Infinity, maxY = -Infinity
  for (const [, y] of positions2D) {
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const heightM = cm(Math.max(0, maxY - minY))
  const hasExplicitHem = hint?.targetHemWorldY != null
  const topWorldY = hasExplicitHem
    ? (hint.targetHemWorldY + heightM)
    : (dims.hipY + dims.span * 0.10)
  const zScale = (hasExplicitHem && hint?.isFlaredSkirtHem) ? 0.94 : (dims.female ? 0.72 : 0.78)
  const cx = bboxCenterX(positions2D)
  return positions2D.map(([xCm, yCm]) => {
    const worldY = hasExplicitHem ? Math.max(0.025, topWorldY - cm(yCm - minY)) : (topWorldY - cm(yCm))
    const hemRScale = hasExplicitHem
      ? (hint?.isFlaredSkirtHem ? 1.24 : 1.08)
      : 1.16
    const hemFacingOffset = hint?.isHorsehairFacing ? -0.004 : 0
    const rOut = Math.max(dims.waistR * 1.02, radiusAtHeight(dims, worldY)) * hemRScale + hemFacingOffset
    const rEff = rOut * (1 + zScale) * 0.5
    const phi = cm(xCm - cx) / Math.max(0.05, rEff)
    const x = rOut * Math.sin(phi)
    const z = rOut * zScale * Math.cos(phi)
    return applySeatedSkirtDrape(x, worldY, z, dims, Math.cos(phi) >= 0 ? 1 : -1, pose)
  })
}

export function placeAttachBust(positions2D, dims, side = 0) {
  const cx = bboxCenterX(positions2D)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  const halfW = Math.max(1, 0.5 * (maxX - minX))
  const spanY = Math.max(1, maxY - minY)
  const underbustY = dims.hipY + dims.span * 0.60
  if (side === 0) {
    const topWorldY = dims.hipY + dims.span * 0.705
    const zScale = dims.female ? 0.74 : 0.78
    return positions2D.map(([xCm, yCm]) => {
      const uY = clamp((yCm - minY) / spanY, 0, 1)
      const worldY = lerp(topWorldY, underbustY, uY)
      const baseR = radiusAtHeight(dims, worldY) * 0.998
      const rEff = baseR * (1 + zScale) * 0.5
      const phi = cm(xCm - cx) / Math.max(0.05, rEff)
      return [baseR * Math.sin(phi), worldY, baseR * zScale * Math.cos(phi)]
    })
  }
  const topWorldY = Math.min(dims.hipY + dims.span * 0.795, underbustY + cm(spanY) * 0.85)
  const zScale = dims.female ? 0.77 : 0.80
  const thetaCenter = side * 0.40
  return positions2D.map(([xCm, yCm]) => {
    const uY = clamp((yCm - minY) / spanY, 0, 1)
    const worldY = lerp(topWorldY, underbustY - 0.002, uY)
    const uX = clamp((xCm - cx) / halfW, -1, 1)
    const cupDome = Math.sin(uY * Math.PI) * Math.cos(uX * Math.PI * 0.5)
    const baseR = radiusAtHeight(dims, worldY) * 1.004 + (dims.female ? (dims.kid ? 0.002 + 0.004 * cupDome : 0.004 + 0.009 * cupDome) : 0.002)
    const rEff = baseR * (1 + zScale) * 0.5
    const phi = thetaCenter + clamp(cm(xCm - cx) / Math.max(0.05, rEff), -0.45, 0.45)
    return [baseR * Math.sin(phi), worldY, baseR * zScale * Math.cos(phi)]
  })
}

export function placeAttachUnderbust(positions2D, dims, side = 0, hint = null) {
  const zScale = dims.female ? 0.73 : 0.77
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of positions2D) {
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  const widthCm = Math.max(1e-4, maxX - minX)
  const spanY = Math.max(1, maxY - minY)
  if (hint?.sewnSportBand) {
    const bandTopY = dims.hipY + dims.span * 0.575
    return positions2D.map(([xCm, yCm]) => {
      const u = clamp((xCm - minX) / widthCm, 0, 1)
      const phi = (u - 0.25) * 2 * Math.PI
      const worldY = bandTopY - cm(yCm - minY) * 0.85
      const baseR = Math.max(dims.waistR * 0.99, radiusAtHeight(dims, worldY)) * 1.004
      return [baseR * Math.sin(phi), worldY, baseR * zScale * Math.cos(phi)]
    })
  }
  const topWorldY = dims.hipY + dims.span * (side === 0 ? 0.625 : 0.655)
  const cx = 0.5 * (minX + maxX)
  const thetaCenter = side === 0 ? 0 : side * Math.PI * 0.64
  const vertScale = spanY > 9 ? 0.82 : 0.90
  return positions2D.map(([xCm, yCm]) => {
    const worldY = topWorldY - cm(yCm - minY) * vertScale
    const baseR = Math.max(dims.waistR * 0.99, radiusAtHeight(dims, worldY)) * 1.004
    const rEff = baseR * (1 + zScale) * 0.5
    const phi = thetaCenter + clamp(cm(xCm - cx) / Math.max(0.05, rEff), -0.62 * Math.PI, 0.62 * Math.PI)
    return [baseR * Math.sin(phi), worldY, baseR * zScale * Math.cos(phi)]
  })
}

export function placeAttachStrap(positions2D, dims, side = 1) {
  const s = side === 0 ? 1 : side
  const cx = bboxCenterX(positions2D)
  let minY = Infinity, maxY = -Infinity
  for (const [, y] of positions2D) { if (y < minY) minY = y; if (y > maxY) maxY = y }
  const h = Math.max(1e-4, maxY - minY)
  const frontY = dims.hipY + dims.span * 0.765
  const topY = dims.shoulderY + dims.span * (dims.kid ? 0.022 : 0.008)
  const backY = dims.hipY + dims.span * 0.640
  const strapXBase = s * clamp(dims.neckR * 1.55, dims.neckR * 1.35, dims.chestR * 0.52)
  return positions2D.map(([xCm, yCm]) => {
    const u = (yCm - minY) / h // 0 = front cup apex -> 0.5 = shoulder crest -> 1 = back band
    let y, z
    if (u <= 0.5) {
      const f = u / 0.5
      y = lerp(frontY, topY, f)
      z = lerp(dims.chestR * (dims.female ? 0.70 : 0.74), 0.004, Math.pow(f, 1.3))
    } else {
      const f = (u - 0.5) / 0.5
      y = lerp(topY, backY, f)
      z = lerp(0.004, -dims.chestR * 0.64, Math.pow(f, 0.77))
    }
    return [strapXBase + cm(xCm - cx), y, z]
  })
}

export function placePiece(triangulated, dims, pose = 'standing', poseOpts = null) {
  const { pieceId, role, positions2D, placementHint } = triangulated
  const side = placementHint?.side ?? ((pieceId.endsWith('L') || pieceId.endsWith('_l')) ? -1 : 1)
  const attachSide = (pieceId.endsWith('L') || pieceId.endsWith('_l')) ? -1
    : (pieceId.endsWith('R') || pieceId.endsWith('_r')) ? 1 : 0
  const siblingEase = (placementHint && typeof placementHint.index === 'number') ? placementHint.index * 0.095 : 0
  const splitSide = placementHint?.splitSide || 0
  const princessSide = placementHint?.princessSide || 0
  const isSecondSkin = Boolean(placementHint?.isFittedIntimate || placementHint?.isSportBra)
  const isFitted = !isSecondSkin && Boolean(placementHint?.isStretchFitted && !placementHint?.isLooseGarment)
  const isTailored = !isSecondSkin && !isFitted && Boolean(placementHint?.isTailoredBodice && !placementHint?.isLooseGarment)
  const fitTier = isSecondSkin ? 'second-skin' : ((isFitted || isTailored) ? 'fitted' : 'regular')
  const torsoEase = (isSecondSkin ? 1.028 : (isFitted ? 1.058 : (isTailored ? 1.046 : (placementHint?.isLooseGarment ? 1.13 : 1.085)))) + siblingEase
  const hipEase = (isSecondSkin ? 1.032 : (isFitted ? 1.055 : 1.16)) + siblingEase
  const sleeveEase = isSecondSkin ? 1.055 : (isFitted ? 1.085 : 1.15)
  const legFrontEase = isSecondSkin ? 1.025 : (isFitted ? 1.07 : 1.16)
  const legBackEase = isSecondSkin ? 1.035 : (isFitted ? 1.09 : 1.20)
  if (role === 'frontPanel') return placeTorsoPanel(positions2D, dims, { zSign: 1, easeFactor: torsoEase, pose, splitSide, princessSide, hint: placementHint })
  if (role === 'backPanel') return placeTorsoPanel(positions2D, dims, { zSign: -1, easeFactor: torsoEase, pose, splitSide, princessSide, hint: placementHint })
  if (role === 'sleeve') return placeSleeve(positions2D, dims, side, sleeveEase, pose, placementHint?.tubeHalf || null, placementHint?.capOffsetCm || 0, fitTier, poseOpts)
  if (role === 'hipPanelFront') return placeHipPanel(positions2D, dims, { zSign: 1, easeFactor: hipEase, pose, hint: placementHint, poseOpts })
  if (role === 'hipPanelBack') return placeHipPanel(positions2D, dims, { zSign: -1, easeFactor: hipEase, pose, hint: placementHint, poseOpts })
  if (role === 'legFront') return placeLegPanel(positions2D, dims, { side, zSign: 1, easeFactor: legFrontEase, pose, hint: placementHint, poseOpts })
  if (role === 'legBack') return placeLegPanel(positions2D, dims, { side, zSign: -1, easeFactor: legBackEase, pose, hint: placementHint, poseOpts })
  if (role === 'goreFront') return placeGorePanel(positions2D, dims, placementHint?.goreAngle ?? 0, pose, placementHint?.goreSpan || GORE_ANGLE, placementHint)
  if (role === 'goreBack') return placeGorePanel(positions2D, dims, placementHint?.goreAngle ?? Math.PI, pose, placementHint?.goreSpan || GORE_ANGLE, placementHint)
  if (role === 'goreSideLeft') return placeGorePanel(positions2D, dims, placementHint?.goreAngle ?? (-Math.PI / 2), pose, placementHint?.goreSpan || GORE_ANGLE, placementHint)
  if (role === 'goreSideRight') return placeGorePanel(positions2D, dims, placementHint?.goreAngle ?? (Math.PI / 2), pose, placementHint?.goreSpan || GORE_ANGLE, placementHint)
  if (role === 'attachNeck') return placeAttachNeck(positions2D, dims, attachSide, placementHint?.neckKind || null, placementHint, torsoEase)
  if (role === 'attachWaist') return placeAttachWaist(positions2D, dims, 1, pose, Boolean(placementHint?.foldAtBack), placementHint)
  if (role === 'attachWaistBack') return placeAttachWaist(positions2D, dims, -1, pose, Boolean(placementHint?.foldAtBack), placementHint)
  if (role === 'attachHem') return placeAttachHem(positions2D, dims, attachSide, pose, placementHint, poseOpts)
  if (role === 'attachHemBand') return placeAttachHemBand(positions2D, dims, pose, placementHint)
  if (role === 'attachCrotch') return placeAttachCrotch(positions2D, dims, placementHint)
  if (role === 'attachWrist') return placeAttachWrist(positions2D, dims, attachSide || 1, pose, poseOpts, placementHint)
  if (role === 'attachBust') return placeAttachBust(positions2D, dims, attachSide)
  if (role === 'attachUnderbust') return placeAttachUnderbust(positions2D, dims, attachSide, placementHint)
  if (role === 'attachStrap') return placeAttachStrap(positions2D, dims, attachSide || 1)
  if (role === 'attachBody') return placeAttachBody(positions2D, dims, 1, attachSide, placementHint)
  if (role === 'attachBodyBack') return placeAttachBody(positions2D, dims, -1, attachSide, placementHint)
  throw new Error(`placePiece: no placement heuristic for role "${role}"`)
}
