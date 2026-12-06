import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const source = relative => readFileSync(new URL('../../src/' + relative, import.meta.url), 'utf8')
const planSources = readdirSync(new URL('../../src/plan/', import.meta.url)).filter(name => name.endsWith('.ts'))
const planComponents = readdirSync(new URL('../../src/components/plan/', import.meta.url)).filter(name => name.endsWith('.vue'))

test('plan surfaces: App.vue 已接上学习规划页、侧栏首位入口与不含 path 的 planDocuments', () => {
  const app = source('App.vue')
  assert.ok(app.includes("'plan'"))
  assert.ok(app.includes("showPage('plan')"))
  assert.ok(app.includes("lazy(() => import('./components/plan/PlanPage.vue')"))
  assert.ok(app.includes("plan: '学习规划'"))
  assert.ok(app.includes('planPage.value?.focusSearch?.()'))
  assert.ok(app.includes("case 'plan':"))

  // mode-nav 中「学习规划」是第一个按钮
  const navStart = app.indexOf('class="workspace-nav mode-nav"')
  assert.ok(navStart >= 0, '未找到 mode-nav')
  const navEnd = app.indexOf('</nav>', navStart)
  const navHtml = app.slice(navStart, navEnd)
  const firstBtn = navHtml.match(/<button[\s\S]*?<\/button>/)?.[0] || ''
  assert.ok(firstBtn.includes("showPage('plan')") && firstBtn.includes('学习规划'), 'mode-nav 第一个按钮必须是学习规划')

  // planDocuments 不包含 path 字段
  const pdMatch = app.match(/const planDocuments = computed\(\(\) =>[\s\S]*?\)\)/)?.[0] || ''
  assert.ok(pdMatch.length > 0, '未找到 planDocuments')
  assert.ok(!/\bpath\b/.test(pdMatch), 'planDocuments 不能包含本机 path')
})

test('plan surfaces: components/plan/*.vue 不含 fetch / v-html / <a> / :global(x) .y', () => {
  assert.ok(planComponents.length >= 8)
  for (const name of planComponents) {
    const text = source(`components/plan/${name}`)
    for (const forbidden of ['fetch(', 'XMLHttpRequest', 'new WebSocket', 'window.open', 'location.href', 'v-html', '<a ']) {
      assert.ok(!text.includes(forbidden), `components/plan/${name} 不应包含 ${forbidden}`)
    }
    assert.doesNotMatch(text, /:global\([^)]*\)\s*[.#:[a-z]/i, `components/plan/${name} 禁止 :global(x) .y 写法`)
  }
})

test('plan surfaces: plan/*.ts 纯层不 import sdk，且整个 plan 目录不订阅 onLearningEvent', () => {
  for (const name of planSources) {
    const text = source(`plan/${name}`)
    assert.ok(!text.includes('onLearningEvent'), `plan/${name} 不得订阅 onLearningEvent`)
    assert.ok(!text.includes('fetch('), `plan/${name} 不应包含 fetch(`)
    if (name !== 'index.ts') {
      for (const forbidden of ["from '../sdk", "from '../ai/complete", "from '../ai/settings", "from '../settings"]) {
        assert.ok(!text.includes(forbidden), `plan/${name} 不应 import ${forbidden}`)
      }
    }
  }
  assert.ok(source('plan/index.ts').includes('joinStorageGate'), 'plan/index.ts 必须接入 joinStorageGate')
})

test('plan surfaces: 图标、快捷键与 AI 用量分类已登记', () => {
  assert.ok(source('components/ui/AppIcon.vue').includes('plan:'))
  const settingsModel = source('settings/model.ts')
  assert.ok(settingsModel.includes("plan: 'Ctrl+Shift+KeyP'"))
  assert.ok(settingsModel.includes("{ action: 'plan', label: '打开学习规划' }"))
  assert.ok(source('ai/usage.ts').includes("plan: '学习规划'"))
  const aiPlan = source('ai/plan.ts')
  for (const forbidden of ['fetch(', "from '../sdk", "from './complete", "from './settings", "from './materials"]) {
    assert.ok(!aiPlan.includes(forbidden), `ai/plan.ts 不应包含 ${forbidden}`)
  }
})

test('plan surfaces: 一键直达阅读、模拟测试、对话与资料检索已正确接线', () => {
  const app = source('App.vue')
  assert.ok(app.includes('async function openDocumentAt('))
  assert.ok(app.includes('pendingJump'))
  assert.ok(app.includes(':initial-prompt="planChatPrompt"'))
  assert.ok(app.includes(':initial-query="materialsQuery"'))
  assert.ok(app.includes(':initial-doc-id="examFocus?.docId"'))
  assert.ok(app.includes(':initial-requirement="examFocus?.focus"'))

  const examPage = source('components/exam/ExamPage.vue')
  assert.ok(examPage.includes('initialDocId?: string'))
  assert.ok(examPage.includes('initialRequirement?: string'))
  assert.ok(examPage.includes('examBusy()'))
  assert.ok(examPage.includes("'focus-applied'"))
  assert.ok(examPage.includes('模拟测试进行中，已保留当前试卷'))

  const materialsPage = source('components/materials/MaterialsPage.vue')
  assert.ok(materialsPage.includes('initialQuery?: string'))
  assert.ok(materialsPage.includes("'query-applied'"))
  assert.ok(materialsPage.includes('materials.submit(q)'))
  assert.ok(materialsPage.includes('defineExpose({ focusSearch })'))

  const chatPage = source('components/chat/ChatModePage.vue')
  assert.ok(chatPage.includes('initialPrompt?: string'))
  assert.ok(chatPage.includes("'prompt-applied'"))
  const promptBody = /function applyInitialPrompt\(\)\s*\{([\s\S]*?)\n\}/.exec(chatPage)?.[1] || ''
  assert.ok(promptBody.includes('updateDraft(props.initialPrompt)'), '对话页必须预填草稿')
  assert.ok(!promptBody.includes('send('), '对话页只能预填，不能自动发送')
})

test('plan surfaces: 学习规划 AI 不设前端时限', async () => {
  const aiPlan = source('ai/plan.ts')
  for (const forbidden of ['setTimeout', 'setTimer', 'aiTimeoutMs', '响应超时', "from './materials"]) {
    assert.ok(!aiPlan.includes(forbidden), `ai/plan.ts 不应包含 ${forbidden}`)
  }
  const { PLAN_LIMITS } = await import('../../src/plan/types.ts')
  assert.equal('aiTimeoutMs' in PLAN_LIMITS, false)
  assert.equal(PLAN_LIMITS.aiOutputChars, 6000)
  assert.equal(PLAN_LIMITS.aiCooldownMs, 60_000)
})

test('plan surfaces: 「生成 AI 规划」左边是思考强度选择', () => {
  const today = source('components/plan/PlanToday.vue')
  assert.ok(today.includes('aria-label="学习规划的思考强度"'))
  assert.ok(today.includes("'set-effort'"))
  const actionsStart = today.indexOf('class="plan-ai-actions"')
  assert.ok(actionsStart >= 0, '未找到 plan-ai-actions')
  const btnAt = today.indexOf('生成 AI 规划', actionsStart)
  assert.ok(btnAt > actionsStart, '未找到「生成 AI 规划」按钮')
  const beforeBtn = today.slice(actionsStart, btnAt)
  assert.ok(beforeBtn.includes('<select'), '思考强度下拉框必须在「生成 AI 规划」之前')

  const page = source('components/plan/PlanPage.vue')
  assert.ok(page.includes(':effort="effortView"'))
  assert.ok(page.includes('@set-effort="handleSetEffort"'))

  const index = source('plan/index.ts')
  assert.ok(index.includes('planEffortChoice('))
  assert.ok(index.includes('aiEffort: prefs.aiEffort'))
  assert.ok(index.includes('PLAN_UI_KEY'))
})
