import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { ensure, isObject } from './files.mts'

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

/** @param {number} width @param {number} height */
export function checkSize(width, height) {
  ensure(Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width > 0 && height > 0 && width <= 16384 && height <= 16384
    && width * height <= 16777216, 'PNG 尺寸或总像素数超出范围')
}

/** @param {string} type @param {Uint8Array} bytes */
function chunk(type, bytes) {
  const block = Buffer.alloc(12 + bytes.length)
  block.writeUInt32BE(bytes.length)
  block.write(type, 4, 4, 'ascii')
  block.set(bytes, 8)
  block.writeUInt32BE(crc32(block.subarray(4, -4)), bytes.length + 8)
  return block
}

/** @param {number} width @param {number} height @param {Uint8Array} rgba */
export function encodePng(width, height, rgba) {
  checkSize(width, height)
  const stride = 4 * width
  ensure(rgba instanceof Uint8Array && rgba.length === height * stride, 'PNG RGBA 字节长度不符')
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const rows = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    rows.set(rgba.subarray(y * stride, (y + 1) * stride), 1 + y * (stride + 1))
  }
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** @param {number} a @param {number} b @param {number} c */
function paeth(a, b, c) {
  const estimate = a + b - c
  const da = Math.abs(estimate - a), db = Math.abs(estimate - b), dc = Math.abs(estimate - c)
  return da <= db && da <= dc ? a : db <= dc ? b : c
}

/** 只接受 RGBA8 非隔行图。逐块校验校验和，并限制解压量，拒绝动画与尾随数据。
 * @param {Uint8Array} bytes @param {string} [path] */
export function decodePng(bytes, path = 'PNG') {
  try {
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    ensure(data.length >= 45 && data.length <= 67108864 && signature.equals(data.subarray(0, 8)), 'PNG 头或长度异常')
    let offset = 8, width = 0, height = 0, ended = false, closed = false
    /** @type {Buffer[]} */
    const fragments = []
    while (offset < data.length) {
      const length = data.readUInt32BE(offset)
      const next = offset + length + 12
      ensure(next <= data.length && !ended, 'PNG 块越界或尾随数据')
      const type = data.toString('latin1', offset + 4, offset + 8)
      const value = data.subarray(offset + 8, next - 4)
      ensure(crc32(data.subarray(offset + 4, next - 4)) === data.readUInt32BE(next - 4), type + ' CRC 不符')
      if (offset === 8) {
        ensure(type === 'IHDR' && length === 13 && value.subarray(8).equals(Buffer.from([8,6,0,0,0])), '须为 RGBA8 非隔行图')
        width = value.readUInt32BE()
        height = value.readUInt32BE(4)
        checkSize(width, height)
      } else if (type === 'IDAT') {
        ensure(!closed && fragments.length < 8192, 'IDAT 不连续或过多')
        fragments.push(value)
      } else if (type === 'IEND') {
        ensure(length === 0 && fragments.length > 0, 'IEND 异常')
        ended = true
      } else {
        ensure(/^[a-z][a-zA-Z][A-Z][a-zA-Z]$/.test(type) && !['acTL','fcTL','fdAT','tRNS'].includes(type),
          '不支持的 PNG 块 ' + type)
        if (fragments.length) closed = true
      }
      offset = next
    }
    ensure(ended, '缺少 IEND')
    const stride = width * 4
    const compressed = Buffer.concat(fragments)
    const expected = (stride + 1) * height
    /** @type {unknown} */
    const output = inflateSync(compressed, { maxOutputLength: expected, info: true })
    ensure(isObject(output) && Buffer.isBuffer(output.buffer) && output.buffer.length === expected
      && isObject(output.engine) && output.engine.bytesWritten === compressed.length, 'PNG 解压长度不符')
    const rows = output.buffer
    const pixels = Buffer.alloc(width * height * 4)
    for (let row = 0; row < height; row++) {
      const start = (stride + 1) * row, line = row * stride
      const filter = rows.readUInt8(start)
      ensure(filter <= 4, '非法 PNG 滤波行 ' + row)
      if (filter === 0) {
        rows.copy(pixels, line, start + 1, start + 1 + stride)
        continue
      }
      for (let col = 0; col < stride; col++) {
        const index = line + col
        const left = col >= 4 ? pixels.readUInt8(index - 4) : 0
        const up = row ? pixels.readUInt8(index - stride) : 0
        const corner = row && col >= 4 ? pixels.readUInt8(index - stride - 4) : 0
        const correction = filter === 1 ? left : filter === 2 ? up
          : filter === 3 ? (left + up) >> 1 : paeth(left, up, corner)
        pixels[index] = rows.readUInt8(start + col + 1) + correction
      }
    }
    return { width, height, pixels }
  } catch (error) {
    throw new Error(path + ' ' + String(error), { cause: error })
  }
}
