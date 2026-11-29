import { describe, expect, test } from 'vitest'
import { getMannequinFor } from '../../../js/mannequin-catalog.js'
import {
  createWovenBasicShirtConfiguration,
  configurationToWovenBasicShirtProgram,
} from '../../../js/shirt-configurator.js'
import { executePatternProgram } from '../../../js/pattern-program.js'
import { convertAppPattern } from './importFromApp.js'
import { createDraftPiece, addEdge, finalizeDraftPiece } from './seamAuthoring.js'
import { triangulateAll } from './triangulate.js'
import { assembleCloth } from '../cloth/assemble.js'
import { computeBodyDims } from '../body/computeBodyDims.js'
import { computeMannequinPoseJoints, deriveCollisionRig } from '../body/collisionRig.js'
import { POSES } from '../ui/AvatarPanel.jsx'

function toPayloadPiece(p, i) {
  return {
    id: (p.key || 'piece') + '_' + i,
    label: p.name,
    outline: p.outline,
    darts: p.darts,
    notches: p.notches,
    grain: p.grain,
    role: p.role,
    cutOnFold: p.cutOnFold,
    foldEdgeIndex: p.foldEdgeIndex,
    bilateral: p.bilateral,
    edges: p.edges,
    grainline: p.grainline,
    color: p.color,
  }
}

describe('woven-basic-shirt program & runway pose Cloth Lab integration', () => {
  test.each([
    { category: 'men', size: 'M', length: 'regular', sleeve: 'long', pose: 'standing' },
    { category: 'women', size: 'M', length: 'regular', sleeve: 'short', pose: 'editorial' },
    { category: 'women', size: 'L', length: 'long', sleeve: 'long', pose: 'arms_up' },
  ])('imports, triangulates, and assembles $category/$size ($length, $sleeve, $pose)', ({ category, size, length, sleeve, pose }) => {
    const mq = getMannequinFor(category, size)
    const config = createWovenBasicShirtConfiguration({ length, sleeve })
    const generated = executePatternProgram(configurationToWovenBasicShirtProgram(config), mq.measurements)
    const result = convertAppPattern({
      pieces: generated.pieces.map(toPayloadPiece),
      measurements: mq.measurements,
      category,
      fabricId: null,
      avatarGLB: {},
    })
    expect(result.skipped).toEqual([])
    const drafts = result.rawPieces.map((rp) => createDraftPiece(rp, result.roles[rp.id]))
    const byId = Object.fromEntries(drafts.map((d) => [d.id, d]))
    for (const { pieceId, edgeName, fromIdx, toIdx } of result.edgeInstructions) {
      const d = byId[pieceId]
      if (d) try { addEdge(d, edgeName, fromIdx, toIdx) } catch {}
    }
    const validSeams = result.seamInstructions.filter((s) => [s.a, s.b].every((e) => byId[e.piece]?.edges[e.edge]))
    expect(validSeams.length).toBeGreaterThanOrEqual(4)
    const finalPieces = drafts.map((d) => finalizeDraftPiece({ id: d.id, role: d.role, outline: d.outline, edges: { ...d.edges } }))
    const dims = computeBodyDims(mq.measurements, category)
    const tri = triangulateAll(finalPieces, validSeams)
    const assembled = assembleCloth(tri, dims, validSeams, pose)
    expect(assembled.simParticleCount).toBeGreaterThan(40)
    expect(assembled.renderTriangles.length).toBeGreaterThan(20)
  })

  test('collisionRig supports editorial, showcase, and arms_up poses synced with AvatarPanel', () => {
    const ids = POSES.map((p) => p.id)
    expect(ids).toEqual(expect.arrayContaining(['editorial', 'showcase', 'arms_up']))
    const dims = computeBodyDims(getMannequinFor('women', 'M').measurements, 'women')
    for (const pose of ['editorial', 'showcase', 'arms_up']) {
      const joints = computeMannequinPoseJoints(dims, pose)
      expect(joints.arms[1].wrist[1]).toBeDefined()
      const rig = deriveCollisionRig(dims, pose, joints)
      expect(Array.isArray(rig)).toBe(true)
      expect(rig.length).toBeGreaterThan(15)
    }
    const standing = computeMannequinPoseJoints(dims, 'standing')
    const armsUp = computeMannequinPoseJoints(dims, 'arms_up')
    expect(armsUp.arms[1].elbow[1]).toBeGreaterThan(standing.arms[1].elbow[1])
  })
})
