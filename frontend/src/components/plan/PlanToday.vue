<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import type { PlanAction, PlanActionKind, PlanAiResult, PlanEffortView, PlanSuggestion } from '../../plan/types.ts'
import type { PlanStateApi } from '../../plan/state.ts'

const props = withDefaults(defineProps<{
  suggestions: { picked: PlanSuggestion[]; doneToday: PlanSuggestion[] }
  ai: PlanAiResult | null
  aiState: PlanStateApi['state']['ai']
  effort?: PlanEffortView | null
  showAi?: boolean
  readonly: boolean
  frozen: boolean
}>(), { showAi: false, effort: null })

const emit = defineEmits<{
  action: [action: PlanAction]
  'toggle-done': [id: string]
  'generate-ai': []
  'cancel-ai': []
  'set-effort': [effort: string]
  'adopt-milestones': []
  settings: []
}>()

const disabled = computed(() => props.readonly || props.frozen)
const totalMinutes = computed(() => props.suggestions.picked.reduce((sum, item) => sum + item.minutes, 0))
const effortDisabled = computed(() => {
  const view = props.effort
  return disabled.value || !view?.available || !view.options.length
    || props.aiState.status === 'running' || props.aiState.status === 'unavailable'
})
const effortTip = computed(() => {
  const view = props.effort
  if (!view) return ''
  if (!view.available) return '在设置中配置 AI 模型后可选'
  if (!view.options.length) return '这个模型没有可选的思考强度，按模型默认'
  if (view.inherited) return '未单独选择：沿用阅读助手在输入栏选的强度'
  return '只影响学习规划；思考强度越高越慢、消耗越多'
})
function pickEffort(event: Event): void {
  emit('set-effort', (event.target as HTMLSelectElement).value)
}

const KIND_ICON: Record<PlanActionKind, string> = {
  read: 'book',
  exam: 'exam',
  chat: 'chat-more',
  materials: 'discover',
  ocr: 'sparkle',
}

const KIND_CTA: Record<PlanActionKind, string> = {
  read: '去阅读',
  exam: '去测试',
  chat: '去复盘',
  materials: '去搜题',
  ocr: '去识别',
}

function formatAiTime(at: number): string {
  if (!at) return ''
  const d = new Date(at)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`
}
</script>

<template>
  <section class="page-card plan-today" aria-label="今日复习建议">
    <header class="plan-section-head">
      <div>
        <h2>今日复习建议</h2>
        <p class="plan-sub-note">
          <template v-if="suggestions.picked.length">
            按当前进度、考试倒计时与薄弱点自动排定 · 共约 {{ totalMinutes }} 分钟
          </template>
          <template v-else-if="suggestions.doneToday.length">
            今天排定的复习建议已全部打卡完成！
          </template>
          <template v-else>
            绑定教材后，这里每天会自动生成可执行的复习清单。
          </template>
        </p>
      </div>
    </header>

    <ul v-if="suggestions.picked.length" class="plan-sugg-list">
      <li v-for="item in suggestions.picked" :key="item.id" class="plan-sugg-row">
        <button
          type="button"
          role="checkbox"
          class="plan-check"
          aria-checked="false"
          :aria-label="`打卡完成：${item.title}`"
          :disabled="disabled"
          @click="emit('toggle-done', item.id)"
        />
        <div class="plan-sugg-body">
          <div class="plan-sugg-head">
            <AppIcon :name="KIND_ICON[item.action.kind]" :size="15" class="plan-sugg-icon" />
            <strong class="plan-sugg-title">{{ item.title }}</strong>
            <span class="plan-sugg-mins">约 {{ item.minutes }} 分钟</span>
          </div>
          <p v-if="item.reason" class="plan-sugg-reason">{{ item.reason }}</p>
        </div>
        <button
          type="button"
          class="plan-sugg-cta"
          @click="emit('action', item.action)"
        >
          {{ KIND_CTA[item.action.kind] }}
        </button>
      </li>
    </ul>

    <div v-if="suggestions.doneToday.length" class="plan-done-block">
      <h3>今日已打卡（{{ suggestions.doneToday.length }}）</h3>
      <ul class="plan-sugg-list done">
        <li v-for="item in suggestions.doneToday" :key="item.id" class="plan-sugg-row is-done">
          <button
            type="button"
            role="checkbox"
            class="plan-check checked"
            aria-checked="true"
            :aria-label="`取消打卡：${item.title}`"
            :disabled="disabled"
            @click="emit('toggle-done', item.id)"
          >
            <AppIcon name="check" :size="11" />
          </button>
          <div class="plan-sugg-body">
            <div class="plan-sugg-head">
              <strong class="plan-sugg-title">{{ item.title }}</strong>
              <span class="plan-sugg-mins">{{ item.minutes }} 分钟</span>
            </div>
          </div>
        </li>
      </ul>
    </div>

    <div v-if="showAi" class="plan-ai-box" aria-label="AI 智能体复习建议">
      <div class="plan-ai-head">
        <div>
          <h3><AppIcon name="sparkle" :size="14" />AI 规划建议</h3>
          <p v-if="ai?.at" class="plan-ai-meta">
            生成于 {{ formatAiTime(ai.at) }}<template v-if="ai.model"> · {{ ai.model }}</template><template v-if="ai.effort"> · 思考强度 {{ effort?.names[ai.effort] ?? ai.effort }}</template>
          </p>
        </div>
        <div class="plan-ai-actions">
          <label v-if="effort" class="plan-ai-effort" :data-tip="effortTip">
            <span class="plan-ai-effort-text">思考强度</span>
            <select
              :value="effort.value"
              aria-label="学习规划的思考强度"
              :aria-describedby="effort.degraded ? 'plan-ai-effort-note' : undefined"
              :disabled="effortDisabled"
              @change="pickEffort"
            >
              <option value="">{{ effort.names[''] }}</option>
              <option v-for="item in effort.options" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </label>
          <button
            v-if="aiState.status === 'running'"
            type="button"
            class="plan-sugg-cta"
            @click="emit('cancel-ai')"
          >
            停止生成
          </button>
          <button
            v-else
            type="button"
            class="primary-button plan-ai-btn"
            :disabled="disabled || aiState.status === 'unavailable' || aiState.status === 'cooldown'"
            @click="emit('generate-ai')"
          >
            <AppIcon name="sparkle" :size="13" />{{ ai ? '重新生成 AI 规划' : '生成 AI 规划' }}
          </button>
          <button
            v-if="aiState.status === 'unavailable'"
            type="button"
            class="plan-link-btn"
            @click="emit('settings')"
          >
            去配置模型
          </button>
        </div>
      </div>

      <p v-if="effort?.degraded" id="plan-ai-effort-note" class="plan-ai-note">
        已选的「{{ effort.names[effort.wanted] ?? effort.wanted }}」当前模型不支持，这次按「{{ effort.names[''] }}」生成；换回支持它的模型后会自动恢复。
      </p>

      <p v-if="aiState.message" class="plan-ai-note" role="status">{{ aiState.message }}</p>

      <template v-if="ai">
        <p v-if="ai.summary" class="plan-ai-summary">{{ ai.summary }}</p>

        <ul v-if="ai.actions.length" class="plan-sugg-list">
          <li v-for="item in ai.actions" :key="item.id" class="plan-sugg-row">
            <div class="plan-sugg-body">
              <div class="plan-sugg-head">
                <AppIcon :name="KIND_ICON[item.action.kind]" :size="15" class="plan-sugg-icon" />
                <strong class="plan-sugg-title">{{ item.title }}</strong>
                <span class="plan-sugg-mins">约 {{ item.minutes }} 分钟</span>
              </div>
              <p v-if="item.reason" class="plan-sugg-reason">{{ item.reason }}</p>
            </div>
            <button type="button" class="plan-sugg-cta" @click="emit('action', item.action)">
              {{ KIND_CTA[item.action.kind] }}
            </button>
          </li>
        </ul>

        <div v-if="ai.milestones.length" class="plan-ai-milestones">
          <div class="plan-ai-ms-head">
            <span>建议阶段里程碑（{{ ai.milestones.length }}）</span>
            <button type="button" class="plan-sugg-cta" :disabled="disabled" @click="emit('adopt-milestones')">
              采纳全部里程碑
            </button>
          </div>
          <ul>
            <li v-for="(ms, idx) in ai.milestones" :key="idx">
              <span>{{ ms.title }}</span>
              <span class="plan-sugg-mins">{{ ms.due }}</span>
            </li>
          </ul>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.plan-today {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.plan-section-head h2 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
}
.plan-sub-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}
.plan-sugg-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.plan-sugg-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--r-md);
  border: 1px solid var(--hairline);
  background: var(--frost, var(--fill-4));
}
.plan-sugg-row.is-done {
  opacity: .68;
  padding-block: 7px;
}
.plan-sugg-row.is-done .plan-sugg-title {
  text-decoration: line-through;
  color: var(--muted);
}
.plan-check {
  flex: none;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 6px;
  border: 1.5px solid var(--line-strong);
  background: transparent;
  box-shadow: none;
  color: var(--accent-on);
}
.plan-check.checked {
  border-color: var(--accent);
  background: var(--accent);
}
.plan-sugg-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.plan-sugg-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.plan-sugg-icon {
  color: var(--accent);
  flex: none;
}
.plan-sugg-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
}
.plan-sugg-mins {
  font: 500 11.5px/1 var(--font-mono);
  color: var(--muted);
  padding: 2px 6px;
  border-radius: var(--r-full);
  background: var(--fill-3);
}
.plan-sugg-reason {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted);
}
.plan-sugg-cta {
  flex: none;
  padding: 6px 12px;
  font-size: 12.5px;
  font-weight: 600;
  border-color: color-mix(in srgb, var(--accent) 45%, var(--hairline));
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
  box-shadow: none;
}
.plan-sugg-cta:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  border-color: var(--accent);
}
.plan-done-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line-soft);
}
.plan-done-block h3 {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  font-weight: 600;
}
.plan-ai-box {
  padding-top: 12px;
  border-top: 1px solid var(--line-soft);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.plan-ai-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.plan-ai-head h3 {
  margin: 0;
  font-size: 14px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.plan-ai-meta,
.plan-ai-note {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.plan-ai-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.plan-ai-effort {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}
.plan-ai-effort select {
  height: 32px;
  min-width: 96px;
  padding: 4px 28px 4px 10px;
  font-size: 12.5px;
  background-position: right 9px center;
}
.plan-ai-effort select:disabled {
  opacity: .55;
  cursor: default;
}
@media (max-width: 560px) {
  .plan-ai-actions {
    width: 100%;
    justify-content: space-between;
  }
}
.plan-ai-btn {
  padding: 6px 12px;
  font-size: 12.5px;
}
.plan-link-btn {
  border-color: transparent;
  background: transparent;
  box-shadow: none;
  color: var(--accent);
  font-size: 12px;
  padding: 4px 8px;
}
.plan-ai-summary {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--r-sm);
  background: var(--frost, var(--fill-4));
  border-left: 3px solid var(--accent);
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--secondary);
}
.plan-ai-milestones {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--r-sm);
  border: 1px dashed var(--hairline);
}
.plan-ai-ms-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--secondary);
}
.plan-ai-milestones ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.plan-ai-milestones li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}
</style>
