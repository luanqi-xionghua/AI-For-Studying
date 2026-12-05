<script setup lang="ts">
import AppIcon from '../ui/AppIcon.vue'

defineProps<{
  documentsEmpty: boolean
  hasArchived: boolean
  readonly: boolean
}>()

const emit = defineEmits<{
  create: []
  import: []
  'show-archived': []
}>()
</script>

<template>
  <section class="page-card plan-empty" aria-label="开始学习规划">
    <div class="plan-empty-icon" aria-hidden="true">
      <AppIcon name="plan" :size="30" />
    </div>
    <h2>制定你的第一份学习规划</h2>
    <p class="plan-empty-lead">把考试日期和要读的书告诉我，每天给你一份复习清单。</p>

    <ol class="plan-steps">
      <li>
        <span class="step-num">1</span>
        <div>
          <strong>新建备考计划</strong>
          <p>设好目标考试日期和每天能投入的时间，自动算好倒计时与推进节奏。</p>
        </div>
      </li>
      <li>
        <span class="step-num">2</span>
        <div>
          <strong>绑定教材与习题书</strong>
          <p>直接联动文档库阅读进度、学习记忆目标与模拟测试成绩，无需重复录入。</p>
        </div>
      </li>
      <li>
        <span class="step-num">3</span>
        <div>
          <strong>按「今日建议」推进</strong>
          <p>每天给出可落地的复习清单，一键直达阅读页、模拟测试、复盘对话与往年题检索。</p>
        </div>
      </li>
    </ol>

    <div class="plan-empty-actions">
      <button type="button" class="primary-button" :disabled="readonly" @click="emit('create')">
        <AppIcon name="plus" :size="15" />新建学习规划
      </button>
      <button v-if="documentsEmpty" type="button" @click="emit('import')">
        <AppIcon name="import" :size="15" />先导入教材
      </button>
      <button v-if="hasArchived" type="button" class="plan-link-btn" @click="emit('show-archived')">
        查看已归档计划
      </button>
    </div>
  </section>
</template>

<style scoped>
.plan-empty {
  max-width: 720px;
  margin: 12px auto;
  padding: 28px 28px 26px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 14px;
}
.plan-empty-icon {
  width: 56px;
  height: 56px;
  border-radius: var(--r-lg);
  background: var(--accent-soft);
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.plan-empty h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 20px;
  font-weight: 600;
}
.plan-empty-lead {
  margin: 0;
  font-size: 13.5px;
  color: var(--secondary);
  line-height: 1.7;
}
.plan-steps {
  list-style: none;
  margin: 6px 0 4px;
  padding: 0;
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  text-align: left;
}
.plan-steps li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
  border-radius: var(--r-md);
  border: 1px solid var(--hairline);
  background: var(--frost, var(--fill-4));
}
.step-num {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: var(--r-full);
  background: var(--accent-soft);
  color: var(--accent);
  font: 700 12px/22px var(--font-mono);
  text-align: center;
}
.plan-steps strong {
  display: block;
  font-size: 13px;
  margin-bottom: 4px;
  color: var(--ink);
}
.plan-steps p {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
}
.plan-empty-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 4px;
}
.plan-link-btn {
  border-color: transparent;
  background: transparent;
  box-shadow: none;
  color: var(--accent);
  font-size: 12.5px;
}
.plan-link-btn:hover:not(:disabled) {
  background: var(--frost-hover, var(--fill-3));
}
@media (max-width: 720px) {
  .plan-steps { grid-template-columns: 1fr; }
}
</style>
