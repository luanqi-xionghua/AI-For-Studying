<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import PlanEmpty from './PlanEmpty.vue'
import PlanSidebar from './PlanSidebar.vue'
import PlanEditor from './PlanEditor.vue'
import PlanOverview from './PlanOverview.vue'
import PlanToday from './PlanToday.vue'
import PlanTasks from './PlanTasks.vue'
import PlanWeakCard from './PlanWeakCard.vue'
import { planState, setPlanDocuments, planAiEffortView, setPlanAiEffort } from '../../plan/index.ts'
import type { PlanAction, PlanDocInput, PlanEffortView } from '../../plan/types.ts'
import type { AddMilestoneInput, AddTaskInput, CreatePlanInput } from '../../plan/state.ts'

const props = defineProps<{
  documents: PlanDocInput[]
  settingsVersion: number
}>()

const emit = defineEmits<{
  action: [action: PlanAction]
  import: []
  settings: []
  notify: [text: string]
}>()

const state = planState.state
const tasksRef = ref<{ focusSearch?: () => void }>()
const editor = ref<null | { mode: 'create' | 'edit' }>(null)
const confirmDelete = ref<null | { id: string; title: string }>(null)
const memoryModule = shallowRef<typeof import('../../memory') | null>(null)
const effortView = shallowRef<PlanEffortView>(planAiEffortView())
function refreshEffort(): void { effortView.value = planAiEffortView() }

const frozen = computed(() => state.saving === 'frozen')
const hasArchived = computed(() => state.index.list.some(item => item.status === 'archived'))
const warningMessage = computed(() => {
  if (frozen.value) return '正在恢复备份，已暂停保存学习规划。'
  if (state.readonly && state.view === 'ready') return state.error || '这份计划由更新版本创建，当前版本仅支持只读查看。'
  if (state.snapshot?.partial.length) return '部分关联数据未能读取，看板已展示当前可用内容。'
  if (state.saving === 'error' && state.error) return `保存失败：${state.error}`
  return ''
})

function onVisible(): void {
  if (document.visibilityState === 'visible') {
    refreshEffort()
    if (state.view === 'ready') void planState.refreshSnapshot('visible')
  }
}

onMounted(async () => {
  refreshEffort()
  setPlanDocuments(props.documents)
  if (state.view === 'loading') await planState.load()
  else await planState.refreshSnapshot('mount', { immediate: true })
  document.addEventListener('visibilitychange', onVisible)
  try {
    memoryModule.value = await import('../../memory')
  } catch {
    // 记忆模块读取失败不影响看板主体
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisible)
  planState.cancelAi()
})

watch(() => props.documents, list => {
  setPlanDocuments(list)
  if (state.view === 'ready') void planState.refreshSnapshot('documents')
}, { deep: true })

watch(() => props.settingsVersion, () => {
  refreshEffort()
  planState.refreshAiAvailability()
})

watch(() => memoryModule.value?.memoryState.docsVersion, () => {
  if (state.view === 'ready') void planState.refreshSnapshot('memory')
})

async function saveEditor(payload: CreatePlanInput): Promise<void> {
  const mode = editor.value?.mode
  if (!mode) return
  try {
    if (mode === 'create') {
      const created = await planState.createPlan(payload)
      if (created) {
        editor.value = null
        emit('notify', `已创建计划「${created.title}」。`)
      }
    } else {
      const ok = await planState.updatePlan(payload)
      if (ok) {
        editor.value = null
        emit('notify', '已保存计划修改。')
      }
    }
  } catch (error) {
    emit('notify', error instanceof Error ? error.message : String(error))
  }
}

async function handleArchive(id: string): Promise<void> {
  const ok = await planState.archivePlan(id)
  if (ok) emit('notify', '已归档该计划。')
}

async function handleRestore(id: string): Promise<void> {
  const ok = await planState.restorePlan(id)
  if (ok) emit('notify', '已恢复该计划。')
}

function askDelete(id: string): void {
  const entry = state.index.list.find(e => e.id === id)
  confirmDelete.value = { id, title: entry?.title || '该计划' }
}

async function runDelete(): Promise<void> {
  const target = confirmDelete.value
  confirmDelete.value = null
  if (!target) return
  try {
    const ok = await planState.deletePlan(target.id)
    if (ok) emit('notify', `已删除计划「${target.title}」。`)
  } catch (error) {
    emit('notify', error instanceof Error ? error.message : String(error))
  }
}

function handleAddTask(input: AddTaskInput): void { void planState.addTask(input) }
function handleToggleTask(id: string): void { void planState.toggleTask(id) }
function handleRemoveTask(id: string): void { void planState.removeTask(id) }
function handleAddMilestone(input: AddMilestoneInput): void { void planState.addMilestone(input) }
function handleToggleMilestone(id: string): void { void planState.toggleMilestone(id) }
function handleRemoveMilestone(id: string): void { void planState.removeMilestone(id) }
function handleToggleSuggestion(id: string): void { void planState.toggleSuggestionDone(id) }
function handleSetEffort(value: string): void {
  setPlanAiEffort(value)
  refreshEffort()
  planState.refreshAiAvailability()
}
function handleGenerate(): void {
  refreshEffort()
  void planState.generateAi()
}
async function handleAdoptMilestones(): Promise<void> {
  const added = await planState.adoptAiMilestones()
  emit('notify', added > 0 ? `已采纳 ${added} 个建议里程碑。` : '建议里程碑已在列表中。')
}

function focusSearch(): void {
  tasksRef.value?.focusSearch?.()
}

defineExpose({ focusSearch })
</script>

<template>
  <section class="page-view plan-page" aria-label="学习规划">
    <header class="page-heading plan-heading">
      <div>
        <h1>学习规划</h1>
        <p class="page-note">按考试日期、阅读进度、学习记忆与模拟测试成绩，安排每天的复习清单。计划保存在本机文档库。</p>
      </div>
    </header>

    <PlanSidebar
      v-if="state.view === 'ready' || state.index.list.length > 0"
      :entries="state.index.list"
      :active-id="state.plan?.id || state.index.activeId"
      :show-archived="state.showArchived"
      :readonly="state.readonly || state.view === 'newer'"
      :frozen="frozen"
      @select="planState.selectPlan($event)"
      @create="editor = { mode: 'create' }"
      @edit="editor = { mode: 'edit' }"
      @archive="handleArchive"
      @restore="handleRestore"
      @remove="askDelete"
      @toggle-archived="planState.setShowArchived($event)"
    />

    <p v-if="warningMessage" class="page-warning plan-warning-banner" role="status">{{ warningMessage }}</p>

    <div v-if="state.view === 'loading'" class="page-card plan-state-card">
      <span class="spinner" /> 正在读取学习规划…
    </div>

    <div v-else-if="state.view === 'newer'" class="page-card plan-state-card">
      <p class="page-warning" role="alert">学习规划数据由更新版本的阅迁星穹保存，当前版本无法修改，请升级后再编辑。</p>
    </div>

    <div v-else-if="state.view === 'broken'" class="page-card plan-state-card">
      <p class="page-warning" role="alert">学习规划索引数据已损坏（原始数据已保留为备份键，不会丢失）。</p>
      <button type="button" class="primary-button" :disabled="frozen" @click="planState.resetAfterBroken()">
        重新开始
      </button>
    </div>

    <PlanEmpty
      v-else-if="state.view === 'empty'"
      :documents-empty="!documents.length"
      :has-archived="hasArchived && !state.showArchived"
      :readonly="frozen"
      @create="editor = { mode: 'create' }"
      @import="emit('import')"
      @show-archived="planState.setShowArchived(true)"
    />

    <div v-else-if="state.plan && state.snapshot" class="plan-grid">
      <div class="plan-col">
        <PlanOverview
          :plan="state.plan"
          :snapshot="state.snapshot"
          @action="emit('action', $event)"
        />
        <PlanToday
          :suggestions="state.suggestions"
          :ai="state.plan.ai"
          :ai-state="state.ai"
          :effort="effortView"
          :show-ai="true"
          :readonly="state.readonly"
          :frozen="frozen"
          @action="emit('action', $event)"
          @toggle-done="handleToggleSuggestion"
          @generate-ai="handleGenerate"
          @cancel-ai="planState.cancelAi()"
          @set-effort="handleSetEffort"
          @adopt-milestones="handleAdoptMilestones"
          @settings="emit('settings')"
        />
      </div>

      <div class="plan-col">
        <PlanWeakCard
          :weak="state.snapshot.weak"
          :docs="state.snapshot.docs"
          @action="emit('action', $event)"
        />
        <PlanTasks
          ref="tasksRef"
          :plan="state.plan"
          :is-daily-done="planState.isDailyDone"
          :readonly="state.readonly"
          :frozen="frozen"
          @add-task="handleAddTask"
          @toggle-task="handleToggleTask"
          @remove-task="handleRemoveTask"
          @add-milestone="handleAddMilestone"
          @toggle-milestone="handleToggleMilestone"
          @remove-milestone="handleRemoveMilestone"
        />
      </div>
    </div>

    <PlanEditor
      v-if="editor"
      :mode="editor.mode"
      :plan="editor.mode === 'edit' ? state.plan : null"
      :documents="documents"
      :saving="state.saving === 'saving'"
      @save="saveEditor"
      @close="editor = null"
    />

    <ConfirmDialog
      v-if="confirmDelete"
      title="删除学习规划？"
      :message="`将删除「${confirmDelete.title}」的里程碑、任务与打卡记录。文档库里的书、学习记忆和模拟测试成绩不会受影响。`"
      confirm-label="删除"
      danger
      @confirm="runDelete"
      @cancel="confirmDelete = null"
    />
  </section>
</template>

<style scoped>
.plan-page > .plan-heading,
.plan-page > .plan-switcher,
.plan-page > .plan-warning-banner,
.plan-page > .plan-state-card,
.plan-page > .plan-grid {
  width: 100%;
  max-width: 1120px;
  margin-inline: auto;
}
.plan-state-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.plan-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  gap: 16px;
  align-items: start;
}
.plan-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
@media (max-width: 960px) {
  .plan-grid {
    grid-template-columns: 1fr;
  }
}
</style>
