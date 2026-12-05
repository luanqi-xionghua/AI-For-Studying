<script setup lang="ts">
import { computed } from 'vue'
import type { DocProgress, PlanAction, WeakPoint } from '../../plan/types.ts'

const props = defineProps<{
  weak: WeakPoint[]
  docs: DocProgress[]
}>()

const emit = defineEmits<{
  action: [action: PlanAction]
}>()

const maxWeight = computed(() => Math.max(1, ...props.weak.map(w => w.weight)))
const usableIds = computed(() => new Set(props.docs.filter(d => !d.missing && !d.sourceMissing).map(d => d.docId)))

function targetDocId(item: WeakPoint): string {
  return item.docIds.find(id => usableIds.value.has(id)) || ''
}

function reviewPrompt(item: WeakPoint): string {
  return item.lost > 0
    ? `我在「${item.tag}」上失分较多（丢 ${item.lost} 分 / ${item.count} 题），请结合这本书讲清楚要点，再出 3 道小题检验我。`
    : `我对「${item.tag}」掌握还不够扎实，请结合这本书讲清楚要点，再出 3 道小题检验我。`
}
</script>

<template>
  <section class="page-card plan-weak" aria-label="薄弱知识点">
    <header class="plan-section-head">
      <h2>薄弱知识点</h2>
      <span class="plan-count-meta">综合模拟测试与学习记忆</span>
    </header>

    <p v-if="!weak.length" class="plan-empty-mini">
      暂无薄弱点记录。完成模拟测试或通过阅读助手提问形成学习记忆后，这里会自动汇总并按近期失分排序。
    </p>

    <ul v-else class="plan-weak-list">
      <li v-for="item in weak" :key="item.tag" class="plan-weak-row">
        <div class="plan-weak-top">
          <strong class="plan-weak-tag">{{ item.tag }}</strong>
          <div class="plan-weak-badges">
            <span v-if="item.lost > 0" class="plan-weak-pill exam">失 {{ item.lost }} 分</span>
            <span v-if="item.sources.includes('memory')" class="plan-weak-pill mem">记忆</span>
          </div>
        </div>
        <div class="plan-weak-bar" aria-hidden="true">
          <i :style="{ width: `${Math.min(100, Math.round((item.weight / maxWeight) * 100))}%` }" />
        </div>
        <div v-if="targetDocId(item)" class="plan-weak-actions">
          <button
            type="button"
            class="plan-weak-btn"
            @click="emit('action', { kind: 'chat', docId: targetDocId(item), prompt: reviewPrompt(item) })"
          >
            对话复盘
          </button>
          <button
            type="button"
            class="plan-weak-btn"
            @click="emit('action', { kind: 'exam', docId: targetDocId(item), focus: `重点考查：${item.tag}` })"
          >
            针对出题
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.plan-weak {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.plan-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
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
.plan-empty-mini {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--muted);
}
.plan-weak-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.plan-weak-row {
  padding: 9px 11px;
  border-radius: var(--r-sm);
  border: 1px solid var(--hairline);
  background: var(--frost, var(--fill-4));
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.plan-weak-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.plan-weak-tag {
  font-size: 13px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plan-weak-badges {
  display: flex;
  gap: 5px;
  flex: none;
}
.plan-weak-pill {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: var(--r-full);
}
.plan-weak-pill.exam {
  background: color-mix(in srgb, var(--warning) 18%, transparent);
  color: var(--warning);
}
.plan-weak-pill.mem {
  background: var(--accent-soft);
  color: var(--accent);
}
.plan-weak-bar {
  height: 4px;
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--ink) 10%, transparent);
  overflow: hidden;
}
.plan-weak-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--warning);
}
.plan-weak-actions {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}
.plan-weak-btn {
  padding: 4px 9px;
  font-size: 11.5px;
  box-shadow: none;
  border-color: var(--hairline);
  background: transparent;
  color: var(--accent);
}
.plan-weak-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border-color: var(--accent);
}
</style>
