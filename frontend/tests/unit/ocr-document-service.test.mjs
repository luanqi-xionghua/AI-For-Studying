import test from 'node:test'
import assert from 'node:assert/strict'
import { DocumentService } from '../../src/reader/core/document-service.mjs'
import { createExamCalls } from '../../src/ai/exam.ts'

const SESSION_ID = 'dococr01-1234-1234-1234-123412341234'

function makeViewport(width = 600, height = 800) {
  return { width, height, transform: [1, 0, 0, -1, 0, height] }
}

function makeScannedPdf(numPages = 6, nativePages = new Set()) {
  return {
    numPages,
    getPageLabels: async () => null,
    getOutline: async () => null,
    getPage: async number => ({
      getViewport: () => makeViewport(600, 800),
      getTextContent: async () => ({
        items: nativePages.has(number)
          ? [{ str: `原生文字第 ${number} 页包含完整可检索文本段落内容`, transform: [12, 0, 0, 12, 40, 740], width: 260, height: 12 }]
          : [],
      }),
    }),
  }
}

function makeOcrPage(page, text = `识别出来的第${page}页线性代数特征值定义内容`) {
  return {
    page,
    status: 'ok',
    engine: 'winrt',
    lang: 'zh-Hans-CN',
    rev: 1,
    width: 600,
    height: 800,
    angle: 0,
    quality: 0.9,
    text,
    lines: [{ x0: 0.1, y0: 0.1, x1: 0.7, y1: 0.15, text }],
  }
}

test('DocumentService 4 参数构造与既有行为完全一致', async () => {
  const pdf = makeScannedPdf(3, new Set([1, 2, 3]))
  const service = new DocumentService(pdf, { name: 'plain.pdf' }, () => 1, async () => '')
  try {
    const seed = await service.begin(SESSION_ID, 1, false, null, {})
    assert.ok(seed.seed.evidence.length > 0)
    assert.equal(seed.seed.evidence[0].ocr, false)
    assert.doesNotMatch(seed.info.textNotice, /本机识别/)
  } finally {
    service.close()
  }
})

test('DocumentService read() 对扫描页现场识别，单会话最多 3 页，第 4 页留在 noTextPages', async () => {
  const pdf = makeScannedPdf(6, new Set([6]))
  const cache = new Map()
  const recognized = []
  const ocr = {
    cached: async page => cache.get(page) ?? null,
    recognize: async (page, signal) => {
      signal?.throwIfAborted?.()
      recognized.push(page)
      const res = makeOcrPage(page)
      cache.set(page, res)
      return res
    },
  }
  const service = new DocumentService(pdf, { name: 'scanned.pdf' }, () => 1, async () => '', undefined, { ocr })
  try {
    // begin() 读第 1 页（第 1 次 live OCR）
    const seed = await service.begin(SESSION_ID, 1, false, null, {})
    assert.match(seed.info.textNotice, /本机识别/)
    assert.deepEqual(recognized, [1])
    assert.equal(seed.seed.noTextPages.length, 0)
    assert.ok(seed.seed.evidence.length > 0)
    assert.match(seed.seed.evidence[0].blockId, /^p\d+-b\d+$/)
    assert.equal(seed.seed.evidence[0].ocr, true)

    // 再读第 2–4 页：第 2、3 页现场识别（累计达 3 页上限），第 4 页不再触发识别而留在 noTextPages
    const res = await service.tool(SESSION_ID, 'pdf_read', { start_page: 2, end_page: 4, block_id: null })
    assert.deepEqual(recognized, [1, 2, 3])
    assert.deepEqual(res.noTextPages, [4])
    assert.ok(res.evidence.some(ev => ev.page === 2 && ev.ocr === true && /^p2-b\d+$/.test(ev.blockId)))
    assert.ok(res.evidence.some(ev => ev.page === 3 && ev.ocr === true && /^p3-b\d+$/.test(ev.blockId)))

    // 原生文字页 evidence.ocr 为 false
    const nativeRes = await service.tool(SESSION_ID, 'pdf_read', { start_page: 6, end_page: 6, block_id: null })
    assert.equal(nativeRes.evidence[0].ocr, false)
  } finally {
    service.close()
  }
})

test('DocumentService search() 不触发 live 识别；未识别页不进 TextIndex，随后 read() 可补上', async () => {
  const pdf = makeScannedPdf(4, new Set([1]))
  const cache = new Map([[2, makeOcrPage(2, '预先缓存的傅里叶变换定理')]])
  const recognized = []
  const ocr = {
    cached: async page => cache.get(page) ?? null,
    recognize: async page => {
      recognized.push(page)
      const res = makeOcrPage(page, `第${page}页现场识别的拉普拉斯变换`)
      cache.set(page, res)
      return res
    },
  }
  const service = new DocumentService(pdf, { name: 'mixed.pdf' }, () => 1, async () => '', undefined, { ocr })
  try {
    await service.begin(SESSION_ID, 1, false, null, {})
    assert.deepEqual(recognized, [])

    // search() 扫描第 1-4 页：命中已缓存的第 2 页，但绝不调用 recognize()
    const hit = await service.tool(SESSION_ID, 'pdf_search', { query: '傅里叶变换', start_page: 1, end_page: 4, next_page: null })
    assert.deepEqual(recognized, [])
    assert.ok(hit.evidence.some(ev => ev.page === 2 && ev.ocr === true))

    // 第 3 页此前未被识别，不能写进 TextIndex 缓存成空页
    assert.equal(service.index.get(3), undefined)

    // 之后 read() 读取第 3 页仍能触发 live 识别并返回证据
    const liveRead = await service.tool(SESSION_ID, 'pdf_read', { start_page: 3, end_page: 3, block_id: null })
    assert.deepEqual(recognized, [3])
    assert.equal(liveRead.noTextPages.length, 0)
    assert.ok(liveRead.evidence.some(ev => ev.page === 3 && ev.text.includes('拉普拉斯变换') && ev.ocr === true))
  } finally {
    service.close()
  }
})

test('DocumentService end(id) 中止在途 OCR 识别', async () => {
  const pdf = makeScannedPdf(2, new Set([1]))
  let capturedSignal = null
  let rejectInFlight = null
  const ocr = {
    cached: async () => null,
    recognize: async (_page, signal) => new Promise((_resolve, reject) => {
      capturedSignal = signal
      rejectInFlight = reject
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }),
  }
  const service = new DocumentService(pdf, { name: 'abort.pdf' }, () => 1, async () => '', undefined, { ocr })
  try {
    await service.begin(SESSION_ID, 1, false, null, {})
    const pending = service.tool(SESSION_ID, 'pdf_read', { start_page: 2, end_page: 2, block_id: null })
    // 等待微任务让 recognize 启动
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.ok(capturedSignal && !capturedSignal.aborted)
    service.end(SESSION_ID)
    assert.equal(capturedSignal.aborted, true)
    await assert.rejects(pending, /aborted|AbortError/)
    assert.ok(rejectInFlight)
  } finally {
    service.close()
  }
})

test('exam runPlanCall 在扫描版且 OCR 不可用、非识图模型时直接返回 code=scanned', async () => {
  let calledModel = false
  let timerCleared = false
  const calls = createExamCalls({
    streamDocumentChat: async () => { calledModel = true },
    streamChat: async () => { calledModel = true },
    createSession: async () => { calledModel = true; throw new Error('should not open session') },
    recordUsage: () => {},
    estimateTokens: () => 0,
    now: () => 1000,
    setTimer: () => 42,
    clearTimer: handle => { if (handle === 42) timerCleared = true },
    isScannedWithoutOcr: async docId => docId === 'doc-scan-1',
  })
  const controller = new AbortController()
  const outcome = await calls.runPlanCall({
    doc: { id: 'doc-scan-1', title: '扫描版教材', kind: 'pdf' },
    source: { context: { pdf: {} } },
    requirement: '',
    connection: { provider: 'openai', baseUrl: '', protocol: 'openai', model: 'gpt-4o-mini', effort: 'medium', vision: false },
    memory: '',
    limits: null,
    grounded: true,
    degradedReason: '',
  }, controller.signal, { onProgress() {}, onEvidence() {}, onUsage() {} })

  assert.equal(outcome.ok, false)
  if (!outcome.ok) assert.equal(outcome.code, 'scanned')
  assert.equal(calledModel, false)
  assert.equal(timerCleared, true)
})
