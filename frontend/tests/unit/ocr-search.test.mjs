import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanPdfMatches } from '../../src/reader/search.mjs'
import { compose } from '../../src/ocr/synth.ts'

test('ocr-search: scanPdfMatches without augment preserves exact original behavior', async () => {
  const pdf = {
    numPages: 2,
    async getPage(number) {
      return {
        getViewport: () => ({ width: 595, height: 842, transform: [1, 0, 0, -1, 0, 842] }),
        async getTextContent() {
          return { items: [{ str: number === 1 ? 'alpha beta' : 'gamma' }] }
        },
      }
    },
  }
  const hits = []
  const res = await scanPdfMatches(pdf, 'alpha', {
    onPage: (number, matches) => hits.push({ number, matches }),
  })
  assert.deepEqual(res, { total: 1, limited: false })
  assert.equal(hits.length, 2)
  assert.equal(hits[0].matches.length, 1)
  assert.equal(hits[1].matches.length, 0)
})

test('ocr-search: augment enables matching on scanned pages with segment index >= realItems.length', async () => {
  const realWatermark = [{ str: 'P1', transform: [10, 0, 0, 10, 10, 10], width: 14, height: 10 }]
  const pdf = {
    numPages: 1,
    async getPage() {
      return {
        getViewport: () => ({ width: 595, height: 842, transform: [1, 0, 0, -1, 0, 842] }),
        async getTextContent() {
          return { items: realWatermark }
        },
      }
    },
  }
  const ocrPage = {
    docId: 'd1',
    page: 1,
    engine: 'winrt',
    lang: 'zh-Hans-CN',
    status: 'ok',
    chars: 12,
    quality: 0.9,
    lowQuality: false,
    lines: [{ x0: 0.1, y0: 0.2, x1: 0.6, y1: 0.24, text: '特征值分解与谱定理' }],
    text: '特征值分解与谱定理',
    tookMs: 80,
    cached: true,
    error: '',
  }

  const hits = []
  const res = await scanPdfMatches(pdf, '特征值', {
    augment: async (_number, items, page) => compose(items, ocrPage, page.getViewport({ scale: 1 })),
    onPage: (number, matches) => hits.push({ number, matches }),
  })
  assert.deepEqual(res, { total: 1, limited: false })
  assert.equal(hits[0].matches.length, 1)
  const seg = hits[0].matches[0].segments[0]
  assert.ok(seg.item >= realWatermark.length, `expected segment item >= ${realWatermark.length}, got ${seg.item}`)
})
