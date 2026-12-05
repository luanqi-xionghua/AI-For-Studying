import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const source = relative => readFileSync(new URL('../../src/' + relative, import.meta.url), 'utf8')
const ocrFiles = readdirSync(new URL('../../src/ocr/', import.meta.url)).filter(name => name.endsWith('.ts'))

test('ocr surfaces: PdfReader.vue 对 ocrSubstituted 页提前返回，防止 OCR 文字泄漏进 indexedText', () => {
  const reader = source('components/reader/PdfReader.vue')
  const readyStart = reader.indexOf('async onPageReady(')
  assert.ok(readyStart >= 0, '未找到 onPageReady')
  const readyEnd = reader.indexOf('onSelect(', readyStart)
  const readyBody = reader.slice(readyStart, readyEnd > readyStart ? readyEnd : readyStart + 3000)
  const guardPos = readyBody.indexOf('if (view.ocrSubstituted) return')
  const indexPos = readyBody.indexOf('indexedText.set(')
  assert.ok(guardPos >= 0, 'onPageReady 必须包含 if (view.ocrSubstituted) return')
  assert.ok(indexPos > guardPos, 'if (view.ocrSubstituted) return 必须在 indexedText.set 之前')
  assert.ok(reader.includes('ocrCopyPage'), 'PdfReader.vue 必须暴露 ocrCopyPage 兜底')
})

test('ocr surfaces: ocr/*.ts 纯层无 fetch，除 client/index 外不 import sdk', () => {
  for (const name of ocrFiles) {
    const text = source(`ocr/${name}`)
    assert.doesNotMatch(text, /\bfetch\s*\(/, `ocr/${name} 不得直接调用 fetch(`)
    if (name !== 'client.ts' && name !== 'index.ts') {
      for (const forbidden of ["from '../sdk", "from '../ai/", "from '../settings"]) {
        assert.ok(!text.includes(forbidden), `ocr/${name} 不得 import ${forbidden}`)
      }
    }
  }
})

test('ocr surfaces: sdk/python.ts 的 PROGRESS_ONLY 包含 ocr_batch', () => {
  const py = source('sdk/python.ts')
  const match = /export const PROGRESS_ONLY = new Set\(\[([^\]]*)\]\)/.exec(py)
  assert.ok(match && match[1].includes("'ocr_batch'"), 'PROGRESS_ONLY 必须包含 ocr_batch')
})

test('ocr surfaces: OcrBanner.vue 遵守安全与样式规范', () => {
  const banner = source('components/reader/OcrBanner.vue')
  for (const forbidden of ['fetch(', 'v-html', '<a ', 'window.open']) {
    assert.ok(!banner.includes(forbidden), `OcrBanner.vue 不得包含 ${forbidden}`)
  }
  assert.doesNotMatch(banner, /:global\([^)]*\)\s*[.#:[a-z]/i, 'OcrBanner.vue 禁止 :global(x) .y 写法')
})

test('ocr surfaces: App.vue 与 plan/index.ts 已接入 ocrEnabled 与右键复制识别文字', () => {
  const app = source('App.vue')
  assert.ok(app.includes(':ocr-enabled="entry.doc.kind === \'pdf\'"'))
  assert.ok(app.includes('复制本页识别文字'))
  const planIndex = source('plan/index.ts')
  assert.ok(planIndex.includes('isOcrAvailable'))
  assert.ok(planIndex.includes('ocr.probe'))
})

test('ocr surfaces: SettingsDialog.vue 文档库页包含扫描版识别分组与清空确认', () => {
  const dlg = source('components/settings/SettingsDialog.vue')
  assert.ok(dlg.includes('扫描版识别（OCR）'))
  assert.ok(dlg.includes('阅读到扫描页时自动识别当前页'))
  assert.ok(dlg.includes('在文档库搜索中包含识别文字'))
  assert.ok(dlg.includes('清空识别缓存'))
  assert.ok(dlg.includes('<ConfirmDialog'))
  assert.ok(dlg.includes('不包含在资料库备份里'))
})

test('ocr surfaces: ai-context.mjs 对临时文档（descriptor.read）不附加 ocr，且接入 session/chat/exam', () => {
  const aiContext = source('document/ai-context.mjs')
  assert.ok(aiContext.includes('!descriptor.read'), 'ai-context.mjs 必须对临时文档跳过 OCR')
  assert.ok(aiContext.includes("descriptor.kind === 'pdf'"), 'ai-context.mjs 只对 PDF 附加 OCR')
  const session = source('document/session.mjs')
  assert.ok(session.includes('ocr: context.ocr'), 'session.mjs 必须把 context.ocr 传入 DocumentService')
  const chat = source('components/chat/ChatModePage.vue')
  assert.ok(chat.includes('ocr.probe'), 'ChatModePage.vue 必须接入 24 页抽样探测')
  assert.ok(chat.includes('将使用本机识别'), 'ChatModePage.vue 必须展示扫描版识别提示')
  const examSetup = source('components/exam/ExamSetupPanel.vue')
  assert.ok(examSetup.includes('ocr.probe'), 'ExamSetupPanel.vue 必须提示扫描版书出题说明')
  const app = source('App.vue')
  assert.ok(app.includes('ocrApi.search'), 'App.vue refresh() 必须合并 ocrApi.search')
  assert.ok(app.includes('识别文字命中'), 'App.vue 文档卡片必须显示识别文字命中页码标签')
  assert.ok(app.includes('allDocuments'), 'App.vue 必须维护 allDocuments 用于补全仅 OCR 命中的文档')
  const usage = source('ai/usage.ts')
  assert.ok(usage.includes("'ocr'") && usage.includes('识图 OCR'), 'ai/usage.ts 必须登记 ocr 用量分类')
})
