/**
 * What Word needs to know about an image, read from its header: the type it
 * can embed (PNG, JPEG, GIF) and the size TeX would print it at.
 */

const PT_PER_INCH = 72.27

/** `{ type, width, height, dpi }` in pixels, or `{ type: 'pdf' | 'eps' | 'svg' }` for what must be rasterised first; null when unknown. */
export function imageInfo(bytes) {
  if (!bytes || bytes.length < 16) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (from, length) => String.fromCharCode(...bytes.subarray(from, from + length))
  if (view.getUint32(0) === 0x89504e47) {
    let dpi = null
    // pHYs: pixels per metre.
    for (let at = 8; at + 12 <= bytes.length;) {
      const length = view.getUint32(at)
      const kind = ascii(at + 4, 4)
      // Pixels per metre, a whole number: 300 dpi is stored as 11811.
      if (kind === 'pHYs' && bytes[at + 16] === 1) dpi = Math.round(view.getUint32(at + 8) * 0.0254 * 100) / 100
      if (kind === 'IDAT' || kind === 'IEND') break
      at += 12 + length
    }
    return { type: 'png', width: view.getUint32(16), height: view.getUint32(20), dpi }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let dpi = null
    for (let at = 2; at + 9 < bytes.length;) {
      if (bytes[at] !== 0xff) { at += 1; continue }
      const marker = bytes[at + 1]
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue }
      const length = view.getUint16(at + 2)
      if (marker === 0xe0 && ascii(at + 4, 4) === 'JFIF') {
        const unit = bytes[at + 11]
        const density = view.getUint16(at + 12)
        if (unit === 1 && density) dpi = density
        if (unit === 2 && density) dpi = density * 2.54
      }
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpeg', width: view.getUint16(at + 7), height: view.getUint16(at + 5), dpi }
      at += 2 + length
    }
    return null
  }
  if (ascii(0, 4) === 'GIF8') return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true), dpi: null }
  if (ascii(0, 5) === '%PDF-') return { type: 'pdf' }
  if (ascii(0, 4) === '%!PS' || view.getUint32(0) === 0xc5d0d3c6) return { type: 'eps' }
  const head = ascii(0, Math.min(bytes.length, 400))
  if (/<svg[\s>]/.test(head) || /^\s*<\?xml/.test(head)) return { type: 'svg' }
  return null
}

/** The size TeX gives an image without options, in TeX points: its pixels at its own resolution (72 dpi when it has none). */
export function naturalSize(info) {
  const dpi = info.dpi && info.dpi > 1 ? info.dpi : 72
  return [info.width / dpi * PT_PER_INCH, info.height / dpi * PT_PER_INCH]
}
