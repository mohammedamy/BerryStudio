import { describe, expect, test } from 'vitest'
import { getMannequinFor } from '../../../js/mannequin-catalog.js'
import {
  createWovenBasicBodiceConfiguration,
  configurationToWovenBasicBodiceProgram,
} from '../../../js/bodice-configurator.js'
import {
  createWovenModestAbayaConfiguration,
  configurationToWovenModestAbayaProgram,
} from '../../../js/abaya-configurator.js'
import { executePatternProgram } from '../../../js/pattern-program.js'
import { autoPlan } from '../workflow/autoSetup.js'
import { createDraftPiece, addEdge, finalizeDraftPiece } from './seamAuthoring.js'
import { triangulateAll } from './triangulate.js'
import { assembleCloth } from '../cloth/assemble.js'
import { computeBodyDims } from '../body/computeBodyDims.js'
import { measureApex3DVolume } from './dartCut.js'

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

describe('WP-69 program dart 3D volume & woven-modest-abaya Cloth Lab integration', () => {
  test.each([
    { category: 'women', size: 'XS' },
    { category: 'women', size: 'M' },
    { category: 'women', size: 'XXL' },
  ])('waist-darted woven-basic-bodice sews 4 boundary darts with real 3D apex volume ($category/$size)', ({ category, size }) => {
    const mq = getMannequinFor(category, size)
    const config = createWovenBasicBodiceConfiguration({ darts: 'waist' })
    const generated = executePatternProgram(configurationToWovenBasicBodiceProgram(config), mq.measurements)
    const payload = {
      designId: `bodice-darts-${category}-${size}`,
      pieces: generated.pieces.map(toPayloadPiece),
      measurements: mq.measurements,
      category,
      fabricId: 'cotton',
      avatarGLB: {},
    }

    const { answers, plan } = autoPlan(payload)
    expect(plan.questions).toEqual([])
    expect(plan.problems).toEqual([])
    expect(plan.ready).toBe(true)
    expect(Object.values(answers).every((a) => a.darts === 'close')).toBe(true)

    const dartSeams = plan.imported.seamInstructions.filter((s) => s.id.includes('dart'))
    expect(dartSeams).toHaveLength(4)

    const drafts = plan.imported.rawPieces.map((rp) => createDraftPiece(rp, plan.imported.roles[rp.id]))
    const byId = Object.fromEntries(drafts.map((d) => [d.id, d]))
    for (const e of plan.imported.edgeInstructions) {
      const d = byId[e.pieceId]
      if (d) try { addEdge(d, e.edgeName, e.fromIdx, e.toIdx) } catch {}
    }
    const validSeams = plan.imported.seamInstructions.filter((s) => [s.a, s.b].every((e) => byId[e.piece]?.edges[e.edge]))
    const finalPieces = drafts.map((d) => finalizeDraftPiece({ id: d.id, role: d.role, outline: d.outline, edges: { ...d.edges } }))
    const tri = triangulateAll(finalPieces, validSeams)
    const dims = computeBodyDims(mq.measurements, category)
    const cloth = assembleCloth(tri, dims, validSeams, 'standing')

    let checkedApexes = 0
    for (const triPiece of tri) {
      for (const [edgeName, chain] of Object.entries(triPiece.boundaryChains || {})) {
        if (!/^dart_\d+_a$/.test(edgeName) || !chain?.length) continue
        const apexLocalIdx = chain[chain.length - 1]
        const apexSim = cloth.renderVertexToSimParticle[apexLocalIdx]
        const vol = measureApex3DVolume(cloth, apexSim, { ...triPiece, boundaryChains: { dart_a: chain } })
        expect(vol.hasVolume).toBe(true)
        expect(vol.angularDefectDegrees).toBeGreaterThan(2)
        checkedApexes++
      }
    }
    expect(checkedApexes).toBe(4)
  })

  test.each([
    { category: 'women', size: 'XXS', length: 'short', sleeve: 'wide', pose: 'standing' },
    { category: 'women', size: 'M', length: 'regular', sleeve: 'wide', pose: 'catwalk' },
    { category: 'women', size: '6XL', length: 'long', sleeve: 'fitted', pose: 'standing' },
  ])('woven-modest-abaya auto-plans, triangulates, and assembles cleanly ($category/$size $length/$sleeve $pose)', ({ category, size, length, sleeve, pose }) => {
    const mq = getMannequinFor(category, size)
    const config = createWovenModestAbayaConfiguration({ length, sleeve })
    const generated = executePatternProgram(configurationToWovenModestAbayaProgram(config), mq.measurements)
    const payload = {
      designId: `abaya-${length}-${sleeve}-${size}`,
      pieces: generated.pieces.map(toPayloadPiece),
      measurements: mq.measurements,
      category,
      fabricId: 'silk',
      avatarGLB: {},
    }

    const { plan } = autoPlan(payload)
    expect(plan.questions).toEqual([])
    expect(plan.problems).toEqual([])
    expect(plan.ready).toBe(true)
    expect(plan.imported.skipped).toEqual([])

    const drafts = plan.imported.rawPieces.map((rp) => createDraftPiece(rp, plan.imported.roles[rp.id]))
    const byId = Object.fromEntries(drafts.map((d) => [d.id, d]))
    for (const e of plan.imported.edgeInstructions) {
      const d = byId[e.pieceId]
      if (d) try { addEdge(d, e.edgeName, e.fromIdx, e.toIdx) } catch {}
    }
    const validSeams = plan.imported.seamInstructions.filter((s) => [s.a, s.b].every((e) => byId[e.piece]?.edges[e.edge]))
    expect(validSeams.length).toBeGreaterThanOrEqual(4)

    const finalPieces = drafts.map((d) => finalizeDraftPiece({ id: d.id, role: d.role, outline: d.outline, edges: { ...d.edges } }))
    const tri = triangulateAll(finalPieces, validSeams)
    const dims = computeBodyDims(mq.measurements, category)
    const cloth = assembleCloth(tri, dims, validSeams, pose)
    expect(cloth.simParticleCount).toBeGreaterThan(60)
    expect(cloth.renderTriangles.length).toBeGreaterThan(30)
  })
})
