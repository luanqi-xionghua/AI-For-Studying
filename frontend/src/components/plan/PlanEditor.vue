<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import type { Plan, PlanDoc, PlanDocInput, PlanDocRole } from '../../plan/types.ts'
import { PLAN_LIMITS, ROLE_LABELS } from '../../plan/types.ts'
import type { CreatePlanInput } from '../../plan/state.ts'
import { daysLeft } from '../../plan/rules.ts'
import { localDay } from '../../plan/normalize.ts'

const props = defineProps<{
  mode: 'create' | 'edit'
  plan: Plan | null
  documents: PlanDocInput[]
  saving: boolean
}>()

const emit = defineEmits<{
  save: [payload: CreatePlanInput]
  close: []
}>()

const titleInput = ref<HTMLInputElement>()
const title = ref(props.mode === 'edit' && props.plan ? props.plan.title : '')
const course = ref(props.mode === 'edit' && props.plan ? props.plan.course : '')
const examDate = ref(props.mode === 'edit' && props.plan ? props.plan.examDate : '')
const dailyMinutes = ref(props.mode === 'edit' && props.plan ? props.plan.dailyMinutes : PLAN_LIMITS.dailyMinutesDefault)
const note = ref(props.mode === 'edit' && props.plan ? props.plan.note : '')
const docQuery = ref('')
const error = ref('')

const selected = ref<PlanDoc[]>(
  props.mode === 'edit' && props.plan ? props.plan.docs.map(d => ({ ...d })) : [],
)

const QUICK_MINUTES = [45, 90, 120, 180]
const ROLES: PlanDocRole[] = ['main', 'reference', 'exercise']

const selectedIds = computed(() => new Set(selected.value.map(d => d.docId)))
const previewDays = computed(() => daysLeft(examDate.value, localDay(Date.now())))

const filteredDocs = computed(() => {
  const needle = docQuery.value.trim().toLowerCase()
  if (!needle) return props.documents
  return props.documents.filter(d => d.name.toLowerCase().includes(needle))
})

function toggleDoc(doc: PlanDocInput): void {
  const idx = selected.value.findIndex(item => item.docId === doc.id)
  if (idx >= 0) {
    selected.value.splice(idx, 1)
    return
  }
  if (selected.value.length >= PLAN_LIMITS.docs) {
    error.value = `每份计划最多绑定 ${PLAN_LIMITS.docs} 本书。`
    return
  }
  error.value = ''
  selected.value.push({ docId: doc.id, title: doc.name, role: selected.value.length === 0 ? 'main' : 'reference' })
}

function setRole(docId: string, role: PlanDocRole): void {
  const target = selected.value.find(item => item.docId === docId)
  if (target) target.role = role
}

function removeBound(docId: string): void {
  selected.value = selected.value.filter(item => item.docId !== docId)
}

function submit(): void {
  const cleanTitle = title.value.trim()
  if (!cleanTitle) {
    error.value = '请填写计划名称。'
    titleInput.value?.focus()
    return
  }
  const mins = Number(dailyMinutes.value)
  if (!Number.isFinite(mins) || mins < PLAN_LIMITS.dailyMinutesMin || mins > PLAN_LIMITS.dailyMinutesMax) {
    error.value = `每日可用时长须在 ${PLAN_LIMITS.dailyMinutesMin}–${PLAN_LIMITS.dailyMinutesMax} 分钟之间。`
    return
  }
  error.value = ''
  emit('save', {
    title: cleanTitle,
    course: course.value.trim(),
    examDate: examDate.value.trim(),
    dailyMinutes: Math.round(mins),
    note: note.value.trim(),
    docs: selected.value.map(item => ({ ...item })),
  })
}

onMounted(() => {
  titleInput.value?.focus()
})
</script>

<template>
  <div class="dialog-backdrop" @click.self="emit('close')">
    <section
      class="confirm-dialog plan-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="'plan-editor-title'"
      @keydown.esc.stop.prevent="emit('close')"
    >
      <header class="plan-dialog-head">
        <h2 id="plan-editor-title">{{ mode === 'edit' ? '编辑学习规划' : '新建学习规划' }}</h2>
        <button type="button" class="icon-button" aria-label="关闭" @click="emit('close')">
          <AppIcon name="close" :size="16" />
        </button>
      </header>

      <div class="plan-dialog-body">
        <div class="plan-field">
          <label for="plan-title">计划名称 *</label>
          <input
            id="plan-title"
            ref="titleInput"
            v-model="title"
            type="text"
            :maxlength="PLAN_LIMITS.title"
            placeholder="例如：高等数学期末冲刺"
            @keydown.enter.prevent="submit"
          />
        </div>

        <div class="plan-field-row">
          <div class="plan-field">
            <label for="plan-course">课程名称（选填，用于搜往年题）</label>
            <input
              id="plan-course"
              v-model="course"
              type="text"
              :maxlength="PLAN_LIMITS.course"
              placeholder="例如：高等数学 / 线性代数"
            />
          </div>
          <div class="plan-field">
            <label for="plan-date">
              目标考试日期
              <span v-if="previewDays !== null" class="plan-date-hint">
                （{{ previewDays === 0 ? '就是今天' : previewDays > 0 ? `还有 ${previewDays} 天` : `已过 ${Math.abs(previewDays)} 天` }}）
              </span>
            </label>
            <input id="plan-date" v-model="examDate" type="date" />
          </div>
        </div>

        <div class="plan-field">
          <label for="plan-minutes">每日可用学习时长（分钟）</label>
          <div class="plan-minutes-row">
            <input
              id="plan-minutes"
              v-model.number="dailyMinutes"
              type="number"
              :min="PLAN_LIMITS.dailyMinutesMin"
              :max="PLAN_LIMITS.dailyMinutesMax"
              step="15"
            />
            <div class="plan-quick-mins">
              <button
                v-for="m in QUICK_MINUTES"
                :key="m"
                type="button"
                class="plan-chip"
                :class="{ selected: dailyMinutes === m }"
                @click="dailyMinutes = m"
              >
                {{ m }} 分钟
              </button>
            </div>
          </div>
        </div>

        <div class="plan-field">
          <div class="plan-field-head">
            <label for="plan-doc-search">绑定书目（{{ selected.length }} / {{ PLAN_LIMITS.docs }}）</label>
          </div>

          <ul v-if="selected.length" class="plan-bound-list">
            <li v-for="item in selected" :key="item.docId" class="plan-bound-item">
              <span class="plan-bound-name">{{ item.title }}</span>
              <select
                :value="item.role"
                :aria-label="`${item.title} 的书目角色`"
                @change="setRole(item.docId, ($event.target as HTMLSelectElement).value as PlanDocRole)"
              >
                <option v-for="r in ROLES" :key="r" :value="r">{{ ROLE_LABELS[r] }}</option>
              </select>
              <button
                type="button"
                class="icon-button plan-bound-del"
                :aria-label="`取消绑定 ${item.title}`"
                @click="removeBound(item.docId)"
              >
                <AppIcon name="close" :size="13" />
              </button>
            </li>
          </ul>

          <input
            id="plan-doc-search"
            v-model="docQuery"
            type="search"
            placeholder="搜索文档库里的书以绑定…"
          />

          <p v-if="!documents.length" class="plan-field-hint">文档库还是空的，可以先创建计划，导入教材后再来绑定。</p>
          <ul v-else class="plan-doc-picker">
            <li v-for="doc in filteredDocs" :key="doc.id">
              <button
                type="button"
                class="plan-doc-option"
                :class="{ selected: selectedIds.has(doc.id) }"
                :aria-pressed="selectedIds.has(doc.id)"
                @click="toggleDoc(doc)"
              >
                <span class="plan-doc-check" aria-hidden="true">
                  <AppIcon v-if="selectedIds.has(doc.id)" name="check" :size="12" />
                </span>
                <span class="plan-doc-name">{{ doc.name }}</span>
                <span class="plan-doc-meta">
                  {{ doc.pageCount ? `${doc.pageCount} 页` : '' }}
                  <template v-if="doc.sourceMissing"> · 原文件已移动</template>
                </span>
              </button>
            </li>
          </ul>
        </div>

        <div class="plan-field">
          <label for="plan-note">备考备注（选填）</label>
          <textarea
            id="plan-note"
            v-model="note"
            rows="3"
            :maxlength="PLAN_LIMITS.note"
            placeholder="例如：重点复习第 3–6 章，计算题容易粗心…"
          />
          <span class="plan-counter">{{ note.length }} / {{ PLAN_LIMITS.note }}</span>
        </div>

        <p v-if="error" class="error-message plan-form-error" role="alert">{{ error }}</p>
      </div>

      <footer class="plan-dialog-foot">
        <button type="button" :disabled="saving" @click="emit('close')">取消</button>
        <button type="button" class="primary-button" :disabled="saving" @click="submit">
          {{ saving ? '保存中…' : mode === 'edit' ? '保存修改' : '创建计划' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.plan-dialog {
  width: min(620px, calc(100vw - 24px));
  max-width: none;
  max-height: min(760px, calc(100vh - 32px));
  padding: 0;
  text-align: left;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.plan-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 22px 14px;
  border-bottom: 1px solid var(--hairline);
}
.plan-dialog-head h2 {
  margin: 0;
  font-size: 17px;
}
.plan-dialog-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 16px 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.plan-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.plan-field label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--secondary);
}
.plan-date-hint {
  font-weight: 500;
  color: var(--accent);
}
.plan-field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.plan-minutes-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.plan-minutes-row input {
  width: 96px;
}
.plan-quick-mins {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.plan-chip {
  padding: 5px 10px;
  font-size: 12px;
  border-radius: var(--r-full);
  box-shadow: none;
  border-color: var(--hairline);
  background: var(--frost, var(--fill-3));
}
.plan-chip.selected {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}
.plan-bound-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.plan-bound-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 10px;
  border-radius: var(--r-sm);
  border: 1px solid var(--hairline);
  background: var(--frost, var(--fill-4));
}
.plan-bound-name {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plan-bound-item select {
  padding: 4px 26px 4px 8px;
  font-size: 12px;
}
.plan-bound-del {
  padding: 4px;
  box-shadow: none;
  border-color: transparent;
  background: transparent;
}
.plan-doc-picker {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 160px;
  overflow-y: auto;
  border: 1px solid var(--hairline);
  border-radius: var(--r-md);
  display: flex;
  flex-direction: column;
}
.plan-doc-option {
  width: 100%;
  justify-content: flex-start;
  border: 0;
  border-bottom: 1px solid var(--line-soft);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  padding: 8px 10px;
  font-size: 12.5px;
  text-align: left;
}
.plan-doc-picker li:last-child .plan-doc-option {
  border-bottom: 0;
}
.plan-doc-option.selected {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.plan-doc-check {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  border: 1px solid var(--line-strong);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  color: var(--accent-on);
}
.plan-doc-option.selected .plan-doc-check {
  background: var(--accent);
  border-color: var(--accent);
}
.plan-doc-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink);
}
.plan-doc-meta {
  flex: none;
  font-size: 11.5px;
  color: var(--muted);
}
.plan-field-hint {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.plan-counter {
  align-self: flex-end;
  font-size: 11px;
  color: var(--muted);
}
.plan-form-error {
  margin: 0;
  font-size: 12.5px;
}
.plan-dialog-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 22px 18px;
  border-top: 1px solid var(--hairline);
}
@media (max-width: 560px) {
  .plan-field-row { grid-template-columns: 1fr; }
}
</style>
