import { describe, expect, test } from 'vitest'
import { evaluateCatwalkChoreography } from '../../../js/human-mannequin.js'
import { getMannequinFor } from '../../../js/mannequin-catalog.js'
import { createWovenBasicBodiceConfiguration, configurationToWovenBasicBodiceProgram } from '../../../js/bodice-configurator.js'
import { executePatternProgram } from '../../../js/pattern-program.js'
import { POSES } from '../ui/AvatarPanel.jsx'
import { convertAppPattern } from '../pattern/importFromApp.js'
import { createDraftPiece, addEdge, finalizeDraftPiece } from '../pattern/seamAuthoring.js'
import { triangulateAll } from '../pattern/triangulate.js'
import { assembleCloth } from '../cloth/assemble.js'
import { computeBodyDims } from '../body/computeBodyDims.js'

describe('Cloth Lab catwalk 180° choreography and darted bodice integration', () => {
  test('AvatarPanel exposes catwalk and evaluateCatwalkChoreography covers walk-out, 180° back turn, and return', () => {
    expect(POSES.some((p) => p.id === 'catwalk')).toBe(true)
    const walkOut = evaluateCatwalkChoreography(1.5)
    expect(walkOut.stage).toBe('walk_out')
    expect(walkOut.yawRad).toBe(0)
    const walkBack = evaluateCatwalkChoreography(8.5)
    expect(walkBack.stage).toBe('walk_back')
    expect(walkBack.yawRad).toBeCloseTo(Math.PI, 4)
  })

  test('waist-darted woven bodice imports cleanly and assembles in Cloth Lab', () => {
    const mq = getMannequinFor('women', 'M')
    const cfg = createWovenBasicBodiceConfiguration({ darts: 'waist' })
    const out = executePatternProgram(configurationToWovenBasicBodiceProgram(cfg), mq.measurements)
    expect(out.pieces[0].darts).toHaveLength(1)
    expect(out.pieces[1].darts).toHaveLength(1)

    const converted = convertAppPattern({
      pieces: out.pieces.map((p, i) => ({
        id: (p.key || 'piece') + '_' + i,
        label: p.name,
        outline: p.outline,
        darts: p.darts,
        notches: p.notches,
        grain: p.grain,
        role: p.role,
        cutOnFold: p.cutOnFold,
        edges: p.edges,
        color: p.color,
      })),
      measurements: mq.measurements,
      category: 'women',
      fabricId: null,
      avatarGLB: {},
    })
    expect(converted.skipped).toEqual([])
    const drafts = converted.rawPieces.map((rp) => createDraftPiece(rp, converted.roles[rp.id]))
    const byId = Object.fromEntries(drafts.map((d) => [d.id, d]))
    for (const { pieceId, edgeName, fromIdx, toIdx } of converted.edgeInstructions) {
      const d = byId[pieceId]
      if (d) try { addEdge(d, edgeName, fromIdx, toIdx) } catch {}
    }
    const validSeams = converted.seamInstructions.filter((s) => [s.a, s.b].every((e) => byId[e.piece]?.edges[e.edge]))
    const finalPieces = drafts.map((d) => finalizeDraftPiece({ id: d.id, role: d.role, outline: d.outline, edges: { ...d.edges } }))
    const tri = triangulateAll(finalPieces, validSeams)
    const cloth = assembleCloth(tri, computeBodyDims(mq.measurements, 'women'), validSeams, 'standing')
    expect(cloth.simParticleCount).toBeGreaterThan(20)
  })
})
