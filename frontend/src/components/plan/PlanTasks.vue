<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import type { Plan } from '../../plan/types.ts'
import { PLAN_LIMITS } from '../../plan/types.ts'
import type { AddMilestoneInput, AddTaskInput } from '../../plan/state.ts'

const props = defineProps<{
  plan: Plan
  isDailyDone: (id: string) => boolean
  readonly: boolean
  frozen: boolean
}>()

const emit = defineEmits<{
  'add-task': [input: AddTaskInput]
  'toggle-task': [id: string]
  'remove-task': [id: string]
  'add-milestone': [input: AddMilestoneInput]
  'toggle-milestone': [id: string]
  'remove-milestone': [id: string]
}>()

const taskInput = ref<HTMLInputElement>()
const taskTitle = ref('')
const taskKind = ref<'stage' | 'daily'>('stage')
const taskMinutes = ref(30)
const taskMilestone = ref('')

const msTitle = ref('')
const msDue = ref('')

const disabled = computed(() => props.readonly || props.frozen)
const dailyTasks = computed(() => props.plan.tasks.filter(t => t.kind === 'daily'))
const stageTasks = computed(() => props.plan.tasks.filter(t => t.kind === 'stage'))
const milestoneMap = computed(() => new Map(props.plan.milestones.map(m => [m.id, m.title])))

function submitTask(): void {
  const title = taskTitle.value.trim()
  if (!title || disabled.value) return
  emit('add-task', {
    title,
    kind: taskKind.value,
    minutes: Number(taskMinutes.value) || 30,
    milestoneId: taskKind.value === 'stage' ? taskMilestone.value : '',
  })
  taskTitle.value = ''
}

function submitMilestone(): void {
  const title = msTitle.value.trim()
  if (!title || disabled.value) return
  emit('add-milestone', { title, due: msDue.value })
  msTitle.value = ''
  msDue.value = ''
}

function focusSearch(): void {
  taskInput.value?.focus()
  taskInput.value?.select()
}

defineExpose({ focusSearch })
</script>

<template>
  <section class="page-card plan-tasks" aria-label="任务与里程碑">
    <header class="plan-section-head">
      <h2>任务与里程碑</h2>
      <span class="plan-count-meta">
        任务 {{ plan.tasks.length }}/{{ PLAN_LIMITS.tasks }} · 里程碑 {{ plan.milestones.length }}/{{ PLAN_LIMITS.milestones }}
      </span>
    </header>

    <form class="plan-add-task" @submit.prevent="submitTask">
      <div class="plan-add-row">
        <input
          ref="taskInput"
          v-model="taskTitle"
          type="text"
          :maxlength="PLAN_LIMITS.taskTitle"
          :disabled="disabled || plan.tasks.length >= PLAN_LIMITS.tasks"
          placeholder="添加阶段或每日任务，回车保存…"
          aria-label="新增任务标题"
        />
        <button
          type="submit"
          class="primary-button plan-add-btn"
          :disabled="disabled || !taskTitle.trim() || plan.tasks.length >= PLAN_LIMITS.tasks"
        >
          <AppIcon name="plus" :size="14" />添加
        </button>
      </div>
      <div class="plan-add-opts">
        <div class="plan-kind-seg" role="group" aria-label="任务类型">
          <button
            type="button"
            class="plan-seg-btn"
            :class="{ selected: taskKind === 'stage' }"
            :aria-pressed="taskKind === 'stage'"
            @click="taskKind = 'stage'"
          >
            阶段任务
          </button>
          <button
            type="button"
            class="plan-seg-btn"
            :class="{ selected: taskKind === 'daily' }"
            :aria-pressed="taskKind === 'daily'"
            @click="taskKind = 'daily'"
          >
            每日任务
          </button>
        </div>

        <label class="plan-inline-mins">
          <span>预计</span>
          <input
            v-model.number="taskMinutes"
            type="number"
            :min="PLAN_LIMITS.taskMinutesMin"
            :max="PLAN_LIMITS.taskMinutesMax"
            step="5"
            aria-label="预计用时（分钟）"
          />
          <span>分钟</span>
        </label>

        <select
          v-if="taskKind === 'stage' && plan.milestones.length"
          v-model="taskMilestone"
          class="plan-ms-select"
          aria-label="关联里程碑"
        >
          <option value="">不挂里程碑</option>
          <option v-for="m in plan.milestones" :key="m.id" :value="m.id">{{ m.title }}</option>
        </select>
      </div>
    </form>

    <div class="plan-task-group">
      <div class="plan-group-head">
        <h3>每日任务</h3>
        <span>每天零点自动复位</span>
      </div>
      <p v-if="!dailyTasks.length" class="plan-empty-mini">暂无每日任务（如：每天背 20 分钟公式）。</p>
      <ul v-else class="plan-item-list">
        <li
          v-for="task in dailyTasks"
          :key="task.id"
          class="plan-item-row"
          :class="{ done: isDailyDone(task.id) }"
        >
          <button
            type="button"
            role="checkbox"
            class="plan-check"
            :class="{ checked: isDailyDone(task.id) }"
            :aria-checked="isDailyDone(task.id)"
            :aria-label="`切换每日任务：${task.title}`"
            :disabled="disabled"
            @click="emit('toggle-task', task.id)"
          >
            <AppIcon v-if="isDailyDone(task.id)" name="check" :size="11" />
          </button>
          <span class="plan-item-title">{{ task.title }}</span>
          <span class="plan-item-meta">{{ task.minutes }}m</span>
          <button
            type="button"
            class="plan-item-del"
            :disabled="disabled"
            :aria-label="`删除任务 ${task.title}`"
            @click="emit('remove-task', task.id)"
          >
            <AppIcon name="close" :size="12" />
          </button>
        </li>
      </ul>
    </div>

    <div class="plan-task-group">
      <div class="plan-group-head">
        <h3>阶段任务</h3>
        <span>{{ stageTasks.filter(t => t.done).length }} / {{ stageTasks.length }} 已完成</span>
      </div>
      <p v-if="!stageTasks.length" class="plan-empty-mini">暂无阶段任务（如：刷完第三章课后习题）。</p>
      <ul v-else class="plan-item-list">
        <li
          v-for="task in stageTasks"
          :key="task.id"
          class="plan-item-row"
          :class="{ done: task.done }"
        >
          <button
            type="button"
            role="checkbox"
            class="plan-check"
            :class="{ checked: task.done }"
            :aria-checked="task.done"
            :aria-label="`切换阶段任务：${task.title}`"
            :disabled="disabled"
            @click="emit('toggle-task', task.id)"
          >
            <AppIcon v-if="task.done" name="check" :size="11" />
          </button>
          <div class="plan-item-main">
            <span class="plan-item-title">{{ task.title }}</span>
            <span v-if="task.milestoneId && milestoneMap.get(task.milestoneId)" class="plan-ms-tag">
              {{ milestoneMap.get(task.milestoneId) }}
            </span>
          </div>
          <span class="plan-item-meta">{{ task.minutes }}m</span>
          <button
            type="button"
            class="plan-item-del"
            :disabled="disabled"
            :aria-label="`删除任务 ${task.title}`"
            @click="emit('remove-task', task.id)"
          >
            <AppIcon name="close" :size="12" />
          </button>
        </li>
      </ul>
    </div>

    <div class="plan-task-group">
      <div class="plan-group-head">
        <h3>里程碑</h3>
        <span>不晚于考试日期</span>
      </div>
      <ul v-if="plan.milestones.length" class="plan-item-list">
        <li
          v-for="ms in plan.milestones"
          :key="ms.id"
          class="plan-item-row"
          :class="{ done: ms.done }"
        >
          <button
            type="button"
            role="checkbox"
            class="plan-check"
            :class="{ checked: ms.done }"
            :aria-checked="ms.done"
            :aria-label="`切换里程碑：${ms.title}`"
            :disabled="disabled"
            @click="emit('toggle-milestone', ms.id)"
          >
            <AppIcon v-if="ms.done" name="check" :size="11" />
          </button>
          <span class="plan-item-title">{{ ms.title }}</span>
          <span v-if="ms.due" class="plan-item-meta">{{ ms.due }}</span>
          <button
            type="button"
            class="plan-item-del"
            :disabled="disabled"
            :aria-label="`删除里程碑 ${ms.title}`"
            @click="emit('remove-milestone', ms.id)"
          >
            <AppIcon name="close" :size="12" />
          </button>
        </li>
      </ul>

      <form class="plan-add-ms" @submit.prevent="submitMilestone">
        <input
          v-model="msTitle"
          type="text"
          :maxlength="PLAN_LIMITS.milestoneTitle"
          :disabled="disabled || plan.milestones.length >= PLAN_LIMITS.milestones"
          placeholder="新增里程碑，如：完成一轮通读"
          aria-label="新增里程碑标题"
        />
        <input
          v-model="msDue"
          type="date"
          :max="plan.examDate || undefined"
          :disabled="disabled || plan.milestones.length >= PLAN_LIMITS.milestones"
          aria-label="里程碑截止日期"
        />
        <button
          type="submit"
          class="plan-ms-add-btn"
          :disabled="disabled || !msTitle.trim() || plan.milestones.length >= PLAN_LIMITS.milestones"
        >
          添加
        </button>
      </form>
    </div>
  </section>
</template>

<style scoped>
.plan-tasks {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.plan-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.plan-section-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.plan-count-meta {
  font-size: 11.5px;
  color: var(--muted);
}
.plan-add-task {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.plan-add-row {
  display: flex;
  gap: 8px;
}
.plan-add-row input {
  flex: 1;
  min-width: 0;
}
.plan-add-btn {
  padding: 7px 12px;
  font-size: 12.5px;
  flex: none;
}
.plan-add-opts {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.plan-kind-seg {
  display: inline-flex;
  border-radius: var(--r-control);
  border: 1px solid var(--hairline);
  padding: 2px;
  background: var(--fill-4);
}
.plan-seg-btn {
  padding: 4px 9px;
  font-size: 11.5px;
  border: 0;
  box-shadow: none;
  background: transparent;
  color: var(--muted);
}
.plan-seg-btn.selected {
  background: var(--control-selected);
  color: var(--ink);
  font-weight: 600;
}
.plan-inline-mins {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}
.plan-inline-mins input {
  width: 60px;
  padding: 4px 6px;
  font-size: 12px;
}
.plan-ms-select {
  padding: 4px 26px 4px 8px;
  font-size: 12px;
  max-width: 160px;
}
.plan-task-group {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 10px;
  border-top: 1px solid var(--line-soft);
}
.plan-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.plan-group-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--secondary);
}
.plan-group-head span {
  font-size: 11.5px;
  color: var(--muted);
}
.plan-empty-mini {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.plan-item-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.plan-item-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: var(--r-sm);
  border: 1px solid var(--hairline);
  background: var(--frost, var(--fill-4));
}
.plan-item-row.done {
  opacity: .65;
}
.plan-item-row.done .plan-item-title {
  text-decoration: line-through;
  color: var(--muted);
}
.plan-check {
  flex: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 5px;
  border: 1.5px solid var(--line-strong);
  background: transparent;
  box-shadow: none;
  color: var(--accent-on);
}
.plan-check.checked {
  border-color: var(--accent);
  background: var(--accent);
}
.plan-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.plan-item-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.plan-ms-tag {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: var(--r-xs);
  background: var(--accent-soft);
  color: var(--accent);
}
.plan-item-meta {
  flex: none;
  font: 500 11.5px/1 var(--font-mono);
  color: var(--muted);
}
.plan-item-del {
  flex: none;
  padding: 3px;
  border-color: transparent;
  background: transparent;
  box-shadow: none;
  color: var(--muted);
}
.plan-item-del:hover:not(:disabled) {
  color: var(--danger);
  background: var(--danger-soft);
}
.plan-add-ms {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 2px;
}
.plan-add-ms input[type='text'] {
  flex: 1 1 140px;
  min-width: 0;
  padding: 6px 10px;
  font-size: 12.5px;
}
.plan-add-ms input[type='date'] {
  padding: 5px 8px;
  font-size: 12px;
}
.plan-ms-add-btn {
  padding: 6px 11px;
  font-size: 12px;
  box-shadow: none;
}
</style>
