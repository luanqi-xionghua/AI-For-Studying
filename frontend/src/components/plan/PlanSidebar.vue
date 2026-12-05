<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import { vLiquidSelection } from '../../ui/liquid-selection'
import type { PlanIndexEntry } from '../../plan/types.ts'
import { daysLeft } from '../../plan/rules.ts'
import { localDay } from '../../plan/normalize.ts'

const props = defineProps<{
  entries: PlanIndexEntry[]
  activeId: string
  showArchived: boolean
  readonly: boolean
  frozen: boolean
}>()

const emit = defineEmits<{
  select: [id: string]
  create: []
  edit: []
  archive: [id: string]
  restore: [id: string]
  remove: [id: string]
  'toggle-archived': [show: boolean]
}>()

const today = computed(() => localDay(Date.now()))
const archivedCount = computed(() => props.entries.filter(e => e.status === 'archived').length)
const visible = computed(() => (props.showArchived ? props.entries : props.entries.filter(e => e.status === 'active')))
const current = computed(() => props.entries.find(e => e.id === props.activeId) || null)
const disabled = computed(() => props.readonly || props.frozen)

function badgeOf(entry: PlanIndexEntry): string {
  if (entry.status === 'archived') return '已归档'
  const d = daysLeft(entry.examDate, today.value)
  if (d === null) return ''
  if (d === 0) return '今天'
  if (d < 0) return `已过 ${Math.abs(d)} 天`
  return `${d} 天`
}
</script>

<template>
  <div class="plan-switcher" role="region" aria-label="学习规划切换与操作">
    <nav v-if="visible.length" v-liquid-selection="{ radius: 'var(--r-control)' }" class="plan-tabs" aria-label="学习规划列表">
      <button
        v-for="entry in visible"
        :key="entry.id"
        type="button"
        class="plan-tab"
        :class="{ selected: entry.id === activeId, archived: entry.status === 'archived' }"
        :aria-current="entry.id === activeId ? 'true' : undefined"
        @click="emit('select', entry.id)"
      >
        <span class="plan-tab-title">{{ entry.title }}</span>
        <span v-if="badgeOf(entry)" class="plan-tab-badge">{{ badgeOf(entry) }}</span>
      </button>
    </nav>

    <div class="plan-toolbar-actions">
      <button
        v-if="archivedCount > 0"
        type="button"
        class="plan-ghost-btn"
        :aria-pressed="showArchived"
        @click="emit('toggle-archived', !showArchived)"
      >
        {{ showArchived ? '隐藏归档' : `归档（${archivedCount}）` }}
      </button>
      <button v-if="current" type="button" class="plan-tool-btn" :disabled="disabled" @click="emit('edit')">
        <AppIcon name="edit" :size="14" />编辑
      </button>
      <button
        v-if="current && current.status === 'active'"
        type="button"
        class="plan-tool-btn"
        :disabled="disabled"
        @click="emit('archive', current.id)"
      >
        归档
      </button>
      <button
        v-else-if="current && current.status === 'archived'"
        type="button"
        class="plan-tool-btn"
        :disabled="disabled"
        @click="emit('restore', current.id)"
      >
        恢复
      </button>
      <button
        v-if="current"
        type="button"
        class="plan-tool-btn plan-tool-danger"
        :disabled="disabled"
        data-tip="删除当前计划"
        aria-label="删除当前计划"
        @click="emit('remove', current.id)"
      >
        <AppIcon name="trash" :size="14" />
      </button>
      <button type="button" class="primary-button plan-new-btn" :disabled="disabled" @click="emit('create')">
        <AppIcon name="plus" :size="14" />新建计划
      </button>
    </div>
  </div>
</template>

<style scoped>
.plan-switcher {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  flex-wrap: wrap;
}
.plan-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  flex: 1 1 auto;
}
.plan-tab {
  position: relative;
  padding: 6px 12px;
  font-size: 13px;
  font-weight: 500;
  border-color: var(--hairline);
  background: var(--frost, var(--fill-4));
  box-shadow: none;
  color: var(--secondary);
}
.plan-tab.selected {
  color: var(--ink);
  font-weight: 600;
  border-color: color-mix(in srgb, var(--accent) 45%, var(--hairline));
  background: var(--control-selected);
}
.plan-tab.archived {
  opacity: .75;
}
.plan-tab-title {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plan-tab-badge {
  font: 600 11px/1 var(--font-mono);
  padding: 2px 6px;
  border-radius: var(--r-full);
  background: var(--accent-soft);
  color: var(--accent);
}
.plan-tab.archived .plan-tab-badge {
  background: var(--fill-2);
  color: var(--muted);
}
.plan-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.plan-tool-btn,
.plan-ghost-btn {
  padding: 6px 11px;
  font-size: 12.5px;
  box-shadow: none;
}
.plan-ghost-btn {
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}
.plan-ghost-btn:hover:not(:disabled) {
  background: var(--frost-hover, var(--fill-3));
  color: var(--ink);
}
.plan-tool-danger {
  color: var(--danger);
}
.plan-new-btn {
  padding: 7px 13px;
  font-size: 12.5px;
}
</style>
