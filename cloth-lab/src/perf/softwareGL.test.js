import { describe, it, expect } from 'vitest'
import { isSoftwareWebGL } from './softwareGL.js'

function mockGL({ renderer = 'WebKit WebGL', unmasked = '' } = {}) {
  const UNMASKED_RENDERER_WEBGL = 0x9246
  const RENDERER = 0x1F01
  return {
    RENDERER,
    getExtension: (name) => (name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL } : null),
    getParameter: (param) => (param === UNMASKED_RENDERER_WEBGL ? unmasked : param === RENDERER ? renderer : ''),
  }
}

describe('isSoftwareWebGL', () => {
  it('returns true for SwiftShader and llvmpipe unmasked or fallback renderers', () => {
    expect(isSoftwareWebGL(mockGL({ unmasked: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)))' }))).toBe(true)
    expect(isSoftwareWebGL({ getContext: () => mockGL({ renderer: 'llvmpipe (LLVM 15.0.7)' }) })).toBe(true)
  })

  it('returns false for hardware GPUs or null contexts', () => {
    expect(isSoftwareWebGL(mockGL({ unmasked: 'Apple M3 Max', renderer: 'WebKit WebGL' }))).toBe(false)
    expect(isSoftwareWebGL(null)).toBe(false)
  })
})
