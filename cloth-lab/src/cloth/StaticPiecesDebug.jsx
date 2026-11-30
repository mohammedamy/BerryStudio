import { useMemo } from 'react'
import * as THREE from 'three'
import { TSHIRT_PIECES, TSHIRT_SEAMS } from '../pattern/tshirt'
import { triangulateAll } from '../pattern/triangulate'
import { placePiece } from '../pattern/placement'

const PIECE_COLORS = { front: '#6d5efc', back: '#00c2a8', sleeveR: '#ff5d8f', sleeveL: '#e2a52b' }
// Fallback for non-T-shirt (bridged) pieces, whose ids won't match the table
// above — color by role instead so an imported garment's debug view is still
// informative rather than flat gray.
const ROLE_COLORS = { frontPanel: '#6d5efc', backPanel: '#00c2a8', sleeve: '#ff5d8f', hipPanelFront: '#e2a52b', hipPanelBack: '#4c8dff' }

// Build-order steps 3-4: render every piece in its initial placed position
// with ZERO physics running, so placement/winding/triangulation bugs are
// caught before motion is even involved.
export default function StaticPiecesDebug({ dims, pose = 'standing', limbPose = null, pieces: pieceDefs = TSHIRT_PIECES, seams = TSHIRT_SEAMS }) {
  const pieces = useMemo(() => {
    const triangulated = triangulateAll(pieceDefs, seams, 2)
    return triangulated.map((tp) => {
      const positions3D = placePiece(tp, dims, pose, { limbPose })
      const geometry = new THREE.BufferGeometry()
      const posArray = new Float32Array(positions3D.length * 3)
      positions3D.forEach(([x, y, z], i) => { posArray[i * 3] = x; posArray[i * 3 + 1] = y; posArray[i * 3 + 2] = z })
      geometry.setAttribute('position', new THREE.BufferAttribute(posArray, 3))
      geometry.setIndex(new THREE.BufferAttribute(tp.triangles, 1))
      geometry.computeVertexNormals()
      return { id: tp.pieceId, role: tp.role, color: tp.color, geometry }
    })
  }, [dims, pose, limbPose, pieceDefs, seams])

  return (
    <group name="static-pieces-debug">
      {pieces.map((p) => (
        <mesh key={p.id} geometry={p.geometry}>
          {/* Real 2D-canvas piece color first (bridged imports), falling back
              to the old fixed lookup tables only for a piece with no color
              at all (e.g. the default T-shirt path bypassing the bridge). */}
          <meshStandardMaterial color={p.color || PIECE_COLORS[p.id] || ROLE_COLORS[p.role] || '#888'} side={THREE.DoubleSide} roughness={0.8} />
        </mesh>
      ))}
    </group>
  )
}
