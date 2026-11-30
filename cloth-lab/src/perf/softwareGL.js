const SOFTWARE_GL_RE = /swiftshader|llvmpipe|software|basic render driver/i

export function isSoftwareWebGL(gl) {
  try {
    const ctx = gl?.getContext ? gl.getContext() : gl
    if (!ctx || typeof ctx.getParameter !== 'function') return false
    const ext = typeof ctx.getExtension === 'function' ? ctx.getExtension('WEBGL_debug_renderer_info') : null
    const unmasked = ext ? String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : ''
    const renderer = String(ctx.getParameter(ctx.RENDERER) || '')
    return SOFTWARE_GL_RE.test(unmasked) || SOFTWARE_GL_RE.test(renderer)
  } catch {
    return false
  }
}
