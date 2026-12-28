import { deflateRawSync, inflateRawSync } from 'node:zlib'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { contentHash, maxProjectBytes, requireValue } from './model.mjs'

export function intact(ok) {
  requireValue(ok, '历史版本数据不完整 / invalid version data', 500)
}

// v1 按字节处理，文本换行、多字节字符和二进制都无损。偶数指令写入原字节，
// 奇数指令从较新版本的指定位置复制。高位为长度，首字节标识格式和压缩方式。
const RAW = 1
const DEFLATED = 2
export function reverseDelta(base, old) {
  if (old.equals(base)) return null
  const out = encoding.createEncoder()
  function copy(offset, length) {
    if (!length) return
    encoding.writeVarUint(out, 2 * length + 1)
    encoding.writeVarUint(out, offset)
  }
  function literal(start, end) {
    if (end <= start) return
    encoding.writeVarUint(out, 2 * (end - start))
    encoding.writeUint8Array(out, old.subarray(start, end))
  }

  let start = 0
  let end = old.length
  let limit = base.length
  while (start < end && start < limit && old[start] === base[start]) start++
  while (end > start && limit > start && old[end - 1] === base[limit - 1]) { end--; limit-- }
  copy(0, start)
  // 分散的修改间也可能有大段未改动的内容。只索引定长块，每个位置至多试一个候选。
  const block = base.length > 1024 * 1024 ? 128 : 32
  if (end - start >= block && limit - start >= block) {
    const blocks = new Map()
    for (let i = start; i + block <= limit; i += block) blocks.set(base.readUInt32LE(i), i)
    for (let i = start; i + block <= end; i++) {
      const offset = blocks.get(old.readUInt32LE(i))
      if (offset === undefined || old.compare(base, offset, offset + block, i, i + block) !== 0) continue
      let length = block
      while (i + length < end && offset + length < limit && old[i + length] === base[offset + length]) length++
      literal(start, i)
      copy(offset, length)
      start = i + length
      i = start - 1
    }
  }
  literal(start, end)
  copy(limit, old.length - end)
  const raw = encoding.toUint8Array(out)
  const zip = raw.length > 128 ? deflateRawSync(raw, { level: 1 }) : null
  return zip && zip.length < raw.length ? Buffer.concat([Buffer.from([DEFLATED]), zip]) : Buffer.concat([Buffer.from([RAW]), raw])
}

export function applyReverse(base, { size, hash, delta }) {
  intact(base && Number.isSafeInteger(size) && size >= 0 && size <= maxProjectBytes)
  let bytes = base
  if (delta != null) {
    intact(delta[0] === RAW || delta[0] === DEFLATED)
    const body = delta.subarray(1)
    const input = decoding.createDecoder(delta[0] === RAW ? body : inflateRawSync(body, { maxOutputLength: size * 2 + 16 }))
    bytes = Buffer.alloc(size)
    let pos = 0
    while (decoding.hasContent(input)) {
      const op = decoding.readVarUint(input)
      const count = Math.floor(op / 2)
      intact(count > 0 && pos + count <= size)
      if (op % 2) {
        const offset = decoding.readVarUint(input)
        intact(offset + count <= base.length)
        base.copy(bytes, pos, offset, offset + count)
      } else {
        bytes.set(decoding.readUint8Array(input, count), pos)
      }
      pos += count
    }
    intact(pos === size)
  }
  intact(bytes.length === size && contentHash(bytes) === hash)
  return bytes
}
