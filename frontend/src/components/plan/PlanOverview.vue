<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import type { Plan, PlanAction, PlanSnapshot } from '../../plan/types.ts'
import { ROLE_LABELS, URGENCY_LABELS } from '../../plan/types.ts'

const props = defineProps<{
  plan: Plan
  snapshot: PlanSnapshot
}>()

const emit = defineEmits<{
  action: [action: PlanAction]
}>()

const readingPct = computed(() => Math.round(props.snapshot.reading.ratio * 100))
const tasksPct = computed(() => {
  const { done, total } = props.snapshot.tasks
  return total > 0 ? Math.round((done / total) * 100) : 0
})
const milestonesPct = computed(() => {
  const { done, total } = props.snapshot.milestones
  return total > 0 ? Math.round((done / total) * 100) : 0
})

const countdownMain = computed(() => {
  const d = props.snapshot.daysLeft
  if (d === null) return '未定'
  if (d === 0) return '今天'
  if (d < 0) return `${Math.abs(d)}`
  return `${d}`
})

const countdownSub = computed(() => {
  const d = props.snapshot.daysLeft
  if (d === null) return '编辑计划可设定考试日期'
  if (d === 0) return `目标日期 ${props.plan.examDate}`
  if (d < 0) return `考试日（${props.plan.examDate}）已过`
  return `天 · 目标 ${props.plan.examDate}`
})

const trendPoints = computed(() => {
  const vals = props.snapshot.trend
  if (!vals.length) return []
  const w = 160
  const h = 36
  const padX = 10
  const padY = 6
  const step = vals.length > 1 ? (w - padX * 2) / (vals.length - 1) : 0
  return vals.map((ratio, idx) => ({
    x: vals.length > 1 ? Math.round((padX + idx * step) * 10) / 10 : w / 2,
    y: Math.round((padY + (1 - Math.max(0, Math.min(1, ratio))) * (h - padY * 2)) * 10) / 10,
    pct: Math.round(ratio * 100),
  }))
})

const trendPolyline = computed(() => trendPoints.value.map(p => `${p.x},${p.y}`).join(' '))
const latestScorePct = computed(() => {
  const latest = props.snapshot.exams[0]
  return latest ? Math.round(latest.ratio * 100) : null
})
</script>

<template>
  <section class="page-card plan-overview" aria-label="备考总览">
    <div class="plan-overview-top">
      <div class="plan-countdown" :data-urgency="snapshot.urgency">
        <div class="plan-countdown-num">{{ countdownMain }}</div>
        <div class="plan-countdown-meta">
          <span class="plan-urgency-tag">{{ URGENCY_LABELS[snapshot.urgency] }}</span>
          <span class="plan-countdown-sub">{{ countdownSub }}</span>
        </div>
      </div>

      <div class="plan-pacing">
        <div class="plan-pacing-row">
          <span class="plan-pacing-label">每日预算 {{ plan.dailyMinutes }} 分钟</span>
          <span class="plan-track-pill" :class="snapshot.pacing.onTrack ? 'ok' : 'tight'">
            {{ snapshot.pacing.onTrack ? '节奏可控' : '时间偏紧' }}
          </span>
        </div>
        <p class="plan-pacing-detail">
          <template v-if="snapshot.pacing.pagesLeft > 0">
            剩余 <strong>{{ snapshot.pacing.pagesLeft }}</strong> 页，建议每天约 <strong>{{ snapshot.pacing.pagesPerDay }}</strong> 页
            <template v-if="snapshot.pacing.reviewDays > 0">（预留 {{ snapshot.pacing.reviewDays }} 天总复习）</template>
          </template>
          <template v-else-if="snapshot.docs.length">
            已绑定书目阅读已达标，可集中做模拟测试与错题复盘。
          </template>
          <template v-else>
            尚未绑定书目，点击上方「编辑」关联教材。
          </template>
        </p>
      </div>
    </div>

    <div class="plan-bars">
      <div class="plan-bar-row">
        <div class="plan-bar-label">
          <span>阅读进度</span>
          <span>
            <template v-if="snapshot.reading.pagesTotal > 0">
              {{ snapshot.reading.pagesRead }} / {{ snapshot.reading.pagesTotal }} 页（{{ readingPct }}%）
            </template>
            <template v-else>—</template>
          </span>
        </div>
        <div
          class="plan-progress"
          role="progressbar"
          aria-label="阅读进度"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="readingPct"
        >
          <i :style="{ width: `${readingPct}%` }" />
        </div>
      </div>

      <div class="plan-bar-row">
        <div class="plan-bar-label">
          <span>阶段任务</span>
          <span>{{ snapshot.tasks.done }} / {{ snapshot.tasks.total }}</span>
        </div>
        <div
          class="plan-progress"
          role="progressbar"
          aria-label="阶段任务进度"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="tasksPct"
        >
          <i :style="{ width: `${tasksPct}%` }" />
        </div>
      </div>

      <div class="plan-bar-row">
        <div class="plan-bar-label">
          <span>
            里程碑
            <template v-if="snapshot.milestones.next">
              · 下一节点：{{ snapshot.milestones.next.title }}
              <template v-if="snapshot.milestones.next.due">（{{ snapshot.milestones.next.due }}）</template>
            </template>
          </span>
          <span>{{ snapshot.milestones.done }} / {{ snapshot.milestones.total }}</span>
        </div>
        <div
          class="plan-progress"
          role="progressbar"
          aria-label="里程碑进度"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="milestonesPct"
        >
          <i :style="{ width: `${milestonesPct}%` }" />
        </div>
      </div>
    </div>

    <div class="plan-trend" aria-label="模拟测试成绩趋势">
      <div class="plan-trend-info">
        <span class="plan-trend-title">模拟测试成绩</span>
        <span v-if="latestScorePct !== null" class="plan-trend-meta">
          最近 {{ latestScorePct }}% · 共 {{ snapshot.exams.length }} 次
        </span>
        <span v-else class="plan-trend-meta">完成模拟测试后这里会自动记录成绩折线</span>
      </div>
      <svg
        v-if="trendPoints.length"
        class="plan-trend-svg"
        viewBox="0 0 160 36"
        width="160"
        height="36"
        role="img"
        :aria-label="`最近 ${trendPoints.length} 次测试得分率：${trendPoints.map(p => p.pct + '%').join('、')}`"
      >
        <polyline
          v-if="trendPoints.length > 1"
          :points="trendPolyline"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle
          v-for="(pt, i) in trendPoints"
          :key="i"
          :cx="pt.x"
          :cy="pt.y"
          r="3"
          fill="currentColor"
        />
      </svg>
    </div>

    <div v-if="snapshot.docs.length" class="plan-books" aria-label="绑定书目进度">
      <h3>绑定书目</h3>
      <ul class="plan-book-list">
        <li
          v-for="doc in snapshot.docs"
          :key="doc.docId"
          class="plan-book-row"
          :class="{ unavailable: doc.missing || doc.sourceMissing }"
        >
          <div class="plan-book-main">
            <div class="plan-book-title-line">
              <span class="plan-role-pill">{{ ROLE_LABELS[doc.role] }}</span>
              <strong class="plan-book-name">{{ doc.title }}</strong>
              <span v-if="doc.missing" class="plan-state-badge">已移除</span>
              <span v-else-if="doc.sourceMissing" class="plan-state-badge">原文件丢失</span>
              <span v-else class="plan-book-pct">
                {{ Math.round(doc.maxProgress * 100) }}%
                <template v-if="doc.pageCount > 0"> · 第 {{ doc.page || 1 }}/{{ doc.pageCount }} 页</template>
              </span>
            </div>
            <p v-if="doc.goal" class="plan-book-goal">目标：{{ doc.goal }}</p>
          </div>
          <button
            v-if="!doc.missing && !doc.sourceMissing"
            type="button"
            class="plan-book-open"
            @click="emit('action', { kind: 'read', docId: doc.docId, page: doc.page })"
          >
            <AppIcon name="book" :size="13" />继续阅读
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.plan-overview {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.plan-overview-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.plan-countdown {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 10px 14px;
  border-radius: var(--r-md);
  background: var(--frost, var(--fill-4));
  border: 1px solid var(--hairline);
  --cd-color: var(--accent);
}
.plan-countdown[data-urgency='critical'] { --cd-color: var(--danger); }
.plan-countdown[data-urgency='high'] { --cd-color: var(--warning); }
.plan-countdown[data-urgency='overdue'] { --cd-color: var(--muted); }
.plan-countdown-num {
  font-family: var(--font-display);
  font-size: 36px;
  line-height: 1;
  font-weight: 700;
  color: var(--cd-color);
  font-variant-numeric: tabular-nums;
}
.plan-countdown-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.plan-urgency-tag {
  align-self: flex-start;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--cd-color) 16%, transparent);
  color: var(--cd-color);
}
.plan-countdown-sub {
  font-size: 12px;
  color: var(--muted);
}
.plan-pacing {
  flex: 1 1 220px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.plan-pacing-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.plan-pacing-label {
  font-size: 12.5px;
  color: var(--secondary);
  font-weight: 600;
}
.plan-track-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--r-full);
}
.plan-track-pill.ok {
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
}
.plan-track-pill.tight {
  background: color-mix(in srgb, var(--warning) 18%, transparent);
  color: var(--warning);
}
.plan-pacing-detail {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.6;
}
.plan-pacing-detail strong {
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.plan-bars {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.plan-bar-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.plan-bar-label {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--secondary);
}
.plan-bar-label span:last-child {
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  white-space: nowrap;
}
.plan-progress {
  height: 7px;
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--ink) 10%, transparent);
  overflow: hidden;
}
.plan-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width var(--dur-2) var(--ease-out);
}
.plan-trend {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--r-md);
  border: 1px solid var(--hairline);
  background: var(--frost, var(--fill-4));
}
.plan-trend-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.plan-trend-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}
.plan-trend-meta {
  font-size: 12px;
  color: var(--muted);
}
.plan-trend-svg {
  color: var(--accent);
  flex: none;
}
.plan-books {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--line-soft);
}
.plan-books h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--secondary);
}
.plan-book-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.plan-book-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  border: 1px solid var(--hairline);
  background: var(--frost, var(--fill-4));
}
.plan-book-row.unavailable {
  opacity: .62;
}
.plan-book-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.plan-book-title-line {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.plan-role-pill {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: var(--r-xs);
  background: var(--fill-2);
  color: var(--secondary);
  flex: none;
}
.plan-book-name {
  font-size: 13px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 260px;
}
.plan-book-pct {
  font: 500 11.5px/1 var(--font-mono);
  color: var(--muted);
}
.plan-state-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: var(--r-xs);
  background: var(--danger-soft);
  color: var(--danger);
}
.plan-book-goal {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plan-book-open {
  flex: none;
  padding: 5px 10px;
  font-size: 12px;
  box-shadow: none;
}
</style>
