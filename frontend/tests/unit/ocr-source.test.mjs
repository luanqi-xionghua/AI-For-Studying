import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOcrSource } from '../../src/ocr/source.ts'
import { OCR_FONT } from '../../src/ocr/synth.ts'
import { OCR_LIMITS, defaultOcrPrefs } from '../../src/ocr/types.ts'

function okPage(page, text = `第${page}页内容`) {
  return {
    docId: 'doc-1',
    page,
    engine: 'winrt',
    lang: 'zh-Hans-CN',
    status: 'ok',
    chars: text.length,
    quality: 0.9,
    lowQuality: false,
    lines: [{ x0: 0.1, y0: 0.1, x1: 0.8, y1: 0.14, text }],
    text,
    tookMs: 50,
    cached: false,
    error: '',
  }
}

test('ocr-source: LRU 64 eviction, concurrent dedupe, 10-min failed cooldown and unavailable guard', async () => {
  let nowMs = 1_000_000
  let avail = true
  let pageCalls = 0
  let failNext = false
  const updated = []

  const client = {
    async page(_docId, page) {
      pageCalls++
      await new Promise(r => setTimeout(r, 5))
      if (failNext) throw new Error('OCR_TIMEOUT：识别超时')
      return okPage(page)
    },
    async pages() {
      return { pages: [], next: 101 }
    },
  }

  const src = createOcrSource({
    client,
    docId: 'doc-1',
    prefs: () => defaultOcrPrefs(),
    available: () => avail,
    now: () => nowMs,
  })
  src.onUpdate(p => updated.push(p))

  // Concurrent recognize for the same page only sends 1 RPC
  const [a, b] = await Promise.all([src.recognize(1), src.recognize(1)])
  assert.equal(pageCalls, 1)
  assert.equal(a?.text, '第1页内容')
  assert.equal(b?.text, '第1页内容')
  assert.deepEqual(updated, [1])

  // LRU 64 eviction: fill pages 1..65 -> page 1 evicted
  for (let p = 2; p <= 65; p++) {
    await src.recognize(p)
  }
  assert.equal(src.peek(1), null)
  assert.ok(src.peek(65))

  // Failed page not retried within 10 minutes
  failNext = true
  const f1 = await src.recognize(70)
  assert.equal(f1?.status, 'failed')
  assert.equal(f1?.error, 'OCR_TIMEOUT')
  const callsAfterFail = pageCalls
  failNext = false
  const f2 = await src.recognize(70)
  assert.equal(f2?.status, 'failed')
  assert.equal(pageCalls, callsAfterFail, 'must not retry within 10 minutes')

  // After 10 minutes -> retries automatically
  nowMs += OCR_LIMITS.autoRetryMs + 1
  const recovered = await src.recognize(70)
  assert.equal(recovered?.status, 'ok')
  assert.equal(pageCalls, callsAfterFail + 1)

  // Unavailable -> sends 0 requests and returns null
  avail = false
  const callsBeforeOff = pageCalls
  assert.equal(await src.recognize(99), null)
  assert.equal(pageCalls, callsBeforeOff)
})

test('ocr-source: textContentFor emits single chunk with kaizhi-ocr style and composed items', async () => {
  const client = {
    async page(_docId, page) { return okPage(page, '合成文字层') },
    async pages() { return { pages: [], next: 2 } },
  }
  const src = createOcrSource({
    client,
    docId: 'doc-1',
    prefs: () => defaultOcrPrefs(),
    available: () => true,
    now: () => 1000,
  })
  await src.recognize(3)

  const fakePdfPage = {
    pageNumber: 3,
    getViewport: () => ({ width: 595, height: 842, transform: [1, 0, 0, -1, 0, 842] }),
    streamTextContent: () => new ReadableStream({
      start(c) {
        c.enqueue({ items: [{ str: '3', transform: [10, 0, 0, 10, 290, 20], width: 10, height: 10 }], styles: { f1: { fontFamily: 'serif' } } })
        c.close()
      },
    }),
  }

  const reader = src.textContentFor(fakePdfPage).getReader()
  const chunks = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
  }
  assert.equal(chunks.length, 1)
  assert.ok(chunks[0].styles[OCR_FONT])
  assert.ok(chunks[0].styles.f1)
  assert.equal(chunks[0].items.length, 2)
  assert.equal(chunks[0].items[0].str, '3')
  assert.equal(chunks[0].items[1].str, '合成文字层')
  assert.equal(chunks[0].items[1].fontName, OCR_FONT)
  assert.equal(src.textOf(3), '合成文字层')
})

test('ocr-source: 路线 C vision 优先用于 cached()/textOf()，透明文字层 textContentFor 仍严格使用 winrt', async () => {
  const winrtPage = okPage(5, '本机粗识别')
  const visionPage = {
    ...okPage(5, 'AI 高精度转写\n带公式 $E=mc^2$'),
    engine: 'vision',
    lang: 'vision',
    lines: [{ x0: 0, y0: 0, x1: 1, y1: 1, text: 'AI 高精度转写 带公式 $E=mc^2$' }],
  }
  const client = {
    async page(_docId, page) { return page === 5 ? winrtPage : okPage(page) },
    async pages() { return { pages: [visionPage, winrtPage], next: 6 } },
    async putText(_docId, page, text) {
      return { ...visionPage, page, text, lines: [{ x0: 0, y0: 0, x1: 1, y1: 1, text }] }
    },
  }
  const src = createOcrSource({
    client,
    docId: 'doc-1',
    prefs: () => defaultOcrPrefs(),
    available: () => true,
    now: () => 2000,
  })

  // 从后端拉取双引擎结果：cached() / peek() / textOf() 优先返回 vision
  const hit = await src.cached(5)
  assert.equal(hit?.engine, 'vision')
  assert.equal(src.peek(5)?.engine, 'vision')
  assert.equal(src.textOf(5), 'AI 高精度转写\n带公式 $E=mc^2$')
  // 覆盖层严格取 winrt（有行框坐标）
  assert.equal(src.peekOverlay(5)?.engine, 'winrt')

  const fakePdfPage = {
    pageNumber: 5,
    getViewport: () => ({ width: 595, height: 842, transform: [1, 0, 0, -1, 0, 842] }),
    getTextContent: async () => ({ items: [], styles: {} }),
  }
  const reader = src.textContentFor(fakePdfPage).getReader()
  const { value } = await reader.read()
  assert.equal(value.items.length, 1)
  assert.equal(value.items[0].str, '本机粗识别')

  // saveVisionText 更新内存缓存并通知订阅者，不破坏 winrt 覆盖层
  const updated = []
  src.onUpdate(p => updated.push(p))
  const saved = await src.saveVisionText(5, '二次高精度修正结果')
  assert.equal(saved?.engine, 'vision')
  assert.equal(src.textOf(5), '二次高精度修正结果')
  assert.equal(src.peekOverlay(5)?.text, '本机粗识别')
  assert.deepEqual(updated, [5])
})
