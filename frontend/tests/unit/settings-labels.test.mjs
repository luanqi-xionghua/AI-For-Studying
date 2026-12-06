import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = relative => readFileSync(new URL('../../src/' + relative, import.meta.url), 'utf8')

test('settings labels: 各处默认预设改名，key 不变', () => {
  const aiSettings = source('components/settings/AiSettings.vue')
  assert.ok(aiSettings.includes("key: 'assistant', label: '阅读助手与学习规划', aria: '阅读助手与学习规划用的预设'"))
  assert.ok(aiSettings.includes("key: 'memory', label: '记忆管理与AI辅助资料排序', aria: '记忆管理与AI辅助资料排序用的预设'"))
  assert.ok(aiSettings.includes('aria-label="记忆管理与AI辅助资料排序的思考强度"'))
  assert.ok(aiSettings.includes("TASKS.map(task => task.label).join('、')"))
  assert.ok(!aiSettings.includes("label: '阅读助手',"))
  assert.ok(!aiSettings.includes("label: '记忆管理',"))

  const summarize = source('memory/summarize.ts')
  assert.ok(summarize.includes('为「记忆管理与AI辅助资料排序」选择一个预设'))

  const dialog = source('components/settings/SettingsDialog.vue')
  assert.ok(dialog.includes('「记忆管理与AI辅助资料排序」用哪个预设'))
})
