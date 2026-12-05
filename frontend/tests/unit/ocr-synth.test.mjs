import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OCR_FONT, compose, multiplyMatrix, ocrItems } from '../../src/ocr/synth.ts'
import { textBlocks } from '../../src/reader/core/text-index.mjs'

/** 按 pdf.js PageViewport 公式构造 0 / 90 / 180 / 270 度旋转（及 CropBox 偏移）下的 scale=1 viewport。 */
function makeViewport(viewBox, rotation) {
  const [vx0, vy0, vx1, vy1] = viewBox
  const vw = vx1 - vx0
  const vh = vy1 - vy0
  if (rotation === 0) {
    return { width: vw, height: vh, transform: [1, 0, 0, -1, -vx0, vy1] }
  }
  if (rotation === 90) {
    return { width: vh, height: vw, transform: [0, 1, 1, 0, -vy0, -vx0] }
  }
  if (rotation === 180) {
    return { width: vw, height: vh, transform: [-1, 0, 0, 1, vx1, -vy0] }
  }
  if (rotation === 270) {
    return { width: vh, height: vw, transform: [0, -1, -1, 0, vy1, vx1] }
  }
  throw new Error(`Unsupported rotation ${rotation}`)
}

function applyPoint(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

function makeOcrPage(lines, status = 'ok') {
  return {
    docId: 'd1',
    page: 1,
    engine: 'winrt',
    lang: 'zh-Hans-CN',
    status,
    chars: lines.reduce((n, l) => n + l.text.length, 0),
    quality: 0.9,
    lowQuality: false,
    lines,
    text: lines.map(l => l.text).join('\n'),
    tookMs: 120,
    cached: true,
    error: '',
  }
}

test('ocr-synth: 0 / 90 / 180 / 270 rotations & CropBox round-trip within 0.5 pt', () => {
  const line = { x0: 0.15, y0: 0.2, x1: 0.72, y1: 0.24, text: '线性代数 Matrix' }
  const ocrPage = makeOcrPage([line])

  for (const [viewBox, rotation] of [
    [[0, 0, 595, 842], 0],
    [[72, 100, 500, 700], 0],
    [[0, 0, 595, 842], 90],
    [[0, 0, 595, 842], 180],
    [[0, 0, 595, 842], 270],
  ]) {
    const vp = makeViewport(viewBox, rotation)
    const items = ocrItems(ocrPage, vp)
    assert.equal(items.length, 1)
    const item = items[0]
    assert.equal(item.fontName, OCR_FONT)
    assert.equal(item.hasEOL, true)

    // 1) TextLayer transform = multiply(vp.transform, item.transform) recovers upright screen matrix S
    const sx0 = line.x0 * vp.width
    const sy0 = line.y0 * vp.height
    const sx1 = line.x1 * vp.width
    const sy1 = line.y1 * vp.height
    const h = sy1 - sy0
    const w = sx1 - sx0
    const back = multiplyMatrix(vp.transform, item.transform)
    assert.ok(Math.abs(back[0] - h) < 0.5, `rot=${rotation} scaleX`)
    assert.ok(Math.abs(back[3] + h) < 0.5, `rot=${rotation} scaleY`)
    assert.ok(Math.abs(back[4] - sx0) < 0.5, `rot=${rotation} x0`)
    assert.ok(Math.abs(back[5] - (sy1 - 0.2 * h)) < 0.5, `rot=${rotation} baselineY`)
    assert.ok(Math.abs(item.width - w) < 0.5, `rot=${rotation} width`)

    // 2) textBlocks() preserves exact PDF origin; transforming back to viewport matches < 0.5 pt
    const blocks = textBlocks({ items }, 1, vp.width)
    assert.equal(blocks.length, 1)
    const rect = blocks[0].rect
    const [bx, by] = applyPoint(vp.transform, rect.x, rect.y + rect.height * 0.2)
    assert.ok(Math.abs(bx - sx0) < 0.5, `rot=${rotation} block origin x`)
    assert.ok(Math.abs(by - (sy1 - 0.2 * h)) < 0.5, `rot=${rotation} block origin y`)

    if (rotation === 0) {
      const [p0x, p0y] = applyPoint(vp.transform, rect.x, rect.y)
      const [p1x, p1y] = applyPoint(vp.transform, rect.x + rect.width, rect.y + rect.height)
      assert.ok(Math.abs(Math.min(p0x, p1x) - sx0) < 0.5)
      assert.ok(Math.abs(Math.max(p0x, p1x) - sx1) < 0.5)
      assert.ok(Math.abs(Math.min(p0y, p1y) - sy0) < 0.5)
      assert.ok(Math.abs(Math.max(p0y, p1y) - sy1) < 0.5)
    }
  }
})

test('ocr-synth: compose keeps real items first and skips when text exists or status != ok', () => {
  const vp = makeViewport([0, 0, 595, 842], 0)
  const ocrOk = makeOcrPage([{ x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.14, text: '识别文字' }])
  const watermark = [{ str: '页码 1', transform: [10, 0, 0, 10, 20, 20], width: 30, height: 10 }]

  // <= 16 visible chars -> real items first, OCR items appended
  const merged = compose(watermark, ocrOk, vp)
  assert.equal(merged.substituted, true)
  assert.equal(merged.items.length, 2)
  assert.equal(merged.items[0], watermark[0])
  assert.equal(merged.items[1].str, '识别文字')
  assert.equal(merged.items[1].fontName, OCR_FONT)
  assert.equal(merged.items[1].hasEOL, true)

  // > 16 visible chars -> no substitution
  const denseReal = [{ str: '这是一段超过十六个可见字符的正常电子版正文文字内容' }]
  const untouched = compose(denseReal, ocrOk, vp)
  assert.equal(untouched.substituted, false)
  assert.deepEqual(untouched.items, denseReal)

  // status !== 'ok' -> no substitution
  for (const st of ['empty', 'failed']) {
    const res = compose(watermark, makeOcrPage([], st), vp)
    assert.equal(res.substituted, false)
    assert.deepEqual(res.items, watermark)
  }
})
