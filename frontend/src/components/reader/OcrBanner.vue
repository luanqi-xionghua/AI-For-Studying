<script setup lang="ts">
/** 阅读器内的扫描版 OCR 提示条与批量进度 chip（仅在无文字页或批量进行中展示）。 */
import { computed, ref, watch } from 'vue'
import AppIcon from '../ui/AppIcon.vue'
import type { OcrPage, OcrStatus } from '../../ocr/types.ts'
import type { OcrBatchProgress } from '../../ocr/state.ts'

const props = withDefaults(defineProps<{
  page: number
  totalPages: number
  textless: boolean
  blank: boolean
  encrypted: boolean
  recognizing: boolean
  ocrPage: OcrPage | null
  status: OcrStatus | null
  batch: OcrBatchProgress | null
  copied?: boolean
  showVision?: boolean
  visionBusy?: boolean
  visionError?: string
}>(), { copied: false, showVision: false, visionBusy: false, visionError: '' })

const emit = defineEmits<{
  recognize: []
  rerun: []
  batch: []
  cancel: []
  'cancel-batch': []
  copy: []
  'open-lang': []
  vision: []
  'cancel-vision': []
}>()

const guideOpen = ref(false)
const chipCollapsed = ref(false)
const confirmLarge = ref(false)
const confirmVision = ref(false)

watch(() => props.page, () => {
  confirmVision.value = false
})

const isBatchActive = computed(() => Boolean(props.batch?.running))
const etaText = computed(() => {
  const ms = props.batch?.etaMs || 0
  if (ms < 5_000) return ''
  const sec = Math.ceil(ms / 1000)
  if (sec < 60) return `，约 ${sec} 秒`
  return `，约 ${Math.ceil(sec / 60)} 分钟`
})
const batchSummary = computed(() => {
  const b = props.batch
  if (!b) return ''
  if (b.phase === 'start' || b.phase === 'probe') {
    return b.page > 0 ? `正在扫描文档页型（第 ${b.page} 页）…` : '正在准备全书识别…'
  }
  const total = b.total || props.totalPages || 0
  return total > 0
    ? `正在识别全书 ${b.done} / ${total} 页${etaText.value}`
    : `正在识别全书（已完成 ${b.done} 页）…`
})

const showPageBanner = computed(() => props.textless && !props.blank)
const visible = computed(() => isBatchActive.value || showPageBanner.value)
const missingZhHans = computed(() =>
  props.status !== null && (props.status.reason === 'OCR_NO_LANGUAGE' || (props.status.available && !props.status.zhHans)),
)
const estMinutes = computed(() => Math.max(1, Math.ceil((props.totalPages || 1) / 60)))
const batchBtnLabel = computed(() => {
  if (props.batch && !props.batch.running && props.batch.phase === 'cancelled') return '继续识别全书'
  return `识别全书（约 ${props.totalPages || '?'} 页）`
})

function requestBatch() {
  if (props.totalPages > 500 && !confirmLarge.value) {
    confirmLarge.value = true
    return
  }
  confirmLarge.value = false
  emit('batch')
}
</script>

<template>
  <div v-if="visible" class="ocr-bar-host" role="region" aria-label="扫描版文字识别">
    <!-- 批量进度常驻 chip（可折叠） -->
    <div v-if="isBatchActive" class="ocr-banner ocr-batch-chip" :class="{ collapsed: chipCollapsed }">
      <span class="ocr-dot" aria-hidden="true" />
      <span class="ocr-text">{{ chipCollapsed ? `识别中 ${batch?.done || 0}/${batch?.total || '…'}` : batchSummary }}</span>
      <div class="ocr-actions">
        <button type="button" class="ocr-btn" @click="chipCollapsed = !chipCollapsed">
          {{ chipCollapsed ? '展开' : '收起' }}
        </button>
        <button type="button" class="ocr-btn ocr-danger" @click="emit('cancel-batch')">
          <AppIcon name="stop" :size="13" />取消
        </button>
      </div>
    </div>

    <!-- 当前页状态提示条（仅无文字且非空白页展示） -->
    <div v-if="showPageBanner" class="ocr-banner" :class="{ warn: ocrPage?.lowQuality || missingZhHans }">
      <template v-if="encrypted || ocrPage?.error === 'OCR_ENCRYPTED'">
        <AppIcon name="doc" :size="14" />
        <span class="ocr-text">加密 PDF 暂不支持识别。</span>
      </template>

      <template v-else-if="visionBusy">
        <span class="ocr-dot" aria-hidden="true" />
        <span class="ocr-text">正在用 AI 识图识别第 {{ page }} 页…</span>
        <div class="ocr-actions">
          <button type="button" class="ocr-btn" @click="emit('cancel-vision')">取消</button>
        </div>
      </template>

      <template v-else-if="recognizing">
        <span class="ocr-dot" aria-hidden="true" />
        <span class="ocr-text">正在识别第 {{ page }} 页…</span>
        <div class="ocr-actions">
          <button type="button" class="ocr-btn" @click="emit('cancel')">取消</button>
        </div>
      </template>

      <template v-else-if="ocrPage?.status === 'ok'">
        <AppIcon name="type" :size="14" />
        <span class="ocr-text">
          <template v-if="ocrPage.engine === 'vision'">本页已由 AI 识图高精度识别（可用于复制、问答与模拟测试）</template>
          <template v-else>{{ ocrPage.lowQuality ? '识别质量较低：页面模糊或为手写' : '本页文字来自本机识别（可能有错字）' }}</template>
        </span>
        <div class="ocr-actions">
          <button type="button" class="ocr-btn" @click="emit('copy')">
            <AppIcon name="copy" :size="13" />{{ copied ? '已复制' : '复制本页识别文字' }}
          </button>
          <button type="button" class="ocr-btn" @click="emit('rerun')">
            <AppIcon name="retry" :size="13" />重新识别
          </button>
          <button v-if="!isBatchActive && totalPages > 1" type="button" class="ocr-btn" @click="requestBatch">
            {{ batch?.phase === 'cancelled' && !batch.running ? '继续识别全书' : '识别全书' }}
          </button>
          <button v-if="showVision" type="button" class="ocr-btn ocr-primary" @click="confirmVision = true">
            <AppIcon name="sparkle" :size="13" />{{ ocrPage.engine === 'vision' ? '重新 AI 识图' : '高精度识别（AI）' }}
          </button>
        </div>
      </template>

      <template v-else-if="status && !status.available && status.reason !== 'OCR_NO_LANGUAGE'">
        <AppIcon name="doc" :size="14" />
        <span class="ocr-text">本机无法使用系统文字识别。</span>
        <div v-if="showVision" class="ocr-actions">
          <button type="button" class="ocr-btn ocr-primary" @click="confirmVision = true">
            <AppIcon name="sparkle" :size="13" />高精度识别（AI）
          </button>
        </div>
      </template>

      <template v-else-if="status && !status.available && status.reason === 'OCR_NO_LANGUAGE'">
        <AppIcon name="settings" :size="14" />
        <span class="ocr-text">未找到中文文字识别组件，中文将无法识别。</span>
        <div class="ocr-actions">
          <button type="button" class="ocr-btn ocr-primary" @click="emit('open-lang')">
            <AppIcon name="external" :size="13" />打开 Windows 语言设置
          </button>
          <button type="button" class="ocr-btn" @click="guideOpen = !guideOpen">
            {{ guideOpen ? '收起说明' : '了解如何添加' }}
          </button>
          <button v-if="showVision" type="button" class="ocr-btn" @click="confirmVision = true">
            <AppIcon name="sparkle" :size="13" />高精度识别（AI）
          </button>
        </div>
      </template>

      <template v-else-if="ocrPage?.status === 'empty'">
        <AppIcon name="image" :size="14" />
        <span class="ocr-text">此页未识别到文字（可能是插图页）。</span>
        <div class="ocr-actions">
          <button type="button" class="ocr-btn" @click="emit('rerun')">
            <AppIcon name="retry" :size="13" />重新识别
          </button>
          <button v-if="showVision" type="button" class="ocr-btn ocr-primary" @click="confirmVision = true">
            <AppIcon name="sparkle" :size="13" />高精度识别（AI）
          </button>
        </div>
      </template>

      <template v-else-if="ocrPage?.status === 'failed'">
        <AppIcon name="doc" :size="14" />
        <span class="ocr-text">本页识别失败（{{ ocrPage.error || 'OCR_WORKER' }}）。</span>
        <div class="ocr-actions">
          <button type="button" class="ocr-btn ocr-primary" @click="emit('rerun')">
            <AppIcon name="retry" :size="13" />重试本页
          </button>
          <button v-if="showVision" type="button" class="ocr-btn" @click="confirmVision = true">
            <AppIcon name="sparkle" :size="13" />高精度识别（AI）
          </button>
        </div>
      </template>

      <template v-else>
        <AppIcon name="type" :size="14" />
        <span class="ocr-text">
          此页没有文字层（扫描版）。
          <template v-if="missingZhHans">未找到中文识别组件，中文将无法识别。</template>
        </span>
        <div class="ocr-actions">
          <button type="button" class="ocr-btn ocr-primary" @click="emit('recognize')">识别本页</button>
          <button v-if="!isBatchActive" type="button" class="ocr-btn" @click="requestBatch">
            {{ batchBtnLabel }}
          </button>
          <button v-if="showVision" type="button" class="ocr-btn" @click="confirmVision = true">
            <AppIcon name="sparkle" :size="13" />高精度识别（AI）
          </button>
          <template v-if="missingZhHans">
            <button type="button" class="ocr-btn" @click="emit('open-lang')">打开 Windows 语言设置</button>
            <button type="button" class="ocr-btn" @click="guideOpen = !guideOpen">
              {{ guideOpen ? '收起说明' : '了解如何添加' }}
            </button>
          </template>
        </div>
      </template>
    </div>

    <!-- AI 识图隐私与费用确认（路线 C） -->
    <div v-if="confirmVision && !visionBusy" class="ocr-guide">
      <p>将把第 {{ page }} 页渲染为图片发送给当前所选 AI 模型进行高精度识别（按模型计费），识别结果仅保存在本机缓存。确认发送？</p>
      <div class="ocr-actions">
        <button type="button" class="ocr-btn ocr-primary" @click="confirmVision = false; emit('vision')">确认发送</button>
        <button type="button" class="ocr-btn" @click="confirmVision = false">取消</button>
      </div>
    </div>

    <div v-if="visionError" class="ocr-guide">
      <p>{{ visionError }}</p>
    </div>

    <!-- > 500 页大书全书识别二次确认 -->
    <div v-if="confirmLarge && !isBatchActive" class="ocr-guide">
      <p>这本书共 {{ totalPages }} 页，预计需要约 {{ estMinutes }} 分钟（可随时取消，下次会从已识别页继续）。确认开始？</p>
      <div class="ocr-actions">
        <button type="button" class="ocr-btn ocr-primary" @click="confirmLarge = false; emit('batch')">开始识别全书</button>
        <button type="button" class="ocr-btn" @click="confirmLarge = false">暂不识别</button>
      </div>
    </div>

    <!-- 无中文组件三步引导 -->
    <ol v-if="guideOpen" class="ocr-guide">
      <li>点击「打开 Windows 语言设置」，在「语言和区域」中点「添加语言」并选择「中文（简体）」。</li>
      <li>勾选可选功能里的「光学字符识别」（无需切换系统显示语言），等待下载完成。</li>
      <li>回到阅迁星穹，进入 设置 → 文档库 → 扫描版识别，点击「重新检测」即可使用。</li>
    </ol>
  </div>
</template>

<style scoped>
.ocr-bar-host {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 12px 2px;
  flex-shrink: 0;
}
.ocr-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-height: 32px;
  padding: 5px 10px;
  border: 1px solid var(--line-soft, var(--line));
  border-radius: var(--r-md, 8px);
  background: color-mix(in srgb, var(--surface) 88%, transparent);
  color: var(--ink);
  font-size: 12.5px;
  line-height: 1.4;
}
.ocr-banner.warn {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
}
.ocr-batch-chip {
  background: color-mix(in srgb, var(--accent) 9%, var(--surface));
}
.ocr-batch-chip.collapsed {
  align-self: flex-start;
}
.ocr-text {
  flex: 1;
  min-width: 160px;
  color: var(--secondary);
}
.ocr-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.ocr-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--line-soft, var(--line));
  border-radius: var(--r-sm, 6px);
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  cursor: pointer;
}
.ocr-btn:hover:not(:disabled) {
  border-color: var(--line);
  background: color-mix(in srgb, var(--ink) 6%, var(--surface));
}
.ocr-btn.ocr-primary {
  border-color: transparent;
  background: var(--accent);
  color: var(--accent-on, #fff);
}
.ocr-btn.ocr-primary:hover:not(:disabled) {
  background: var(--accent-hover, var(--accent));
}
.ocr-btn.ocr-danger {
  color: var(--danger, #c43d3d);
}
.ocr-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  animation: ocr-pulse 1.1s ease-in-out infinite;
}
@keyframes ocr-pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.85); }
  50% { opacity: 1; transform: scale(1.1); }
}
.ocr-guide {
  margin: 0;
  padding: 8px 12px 8px 26px;
  border: 1px solid var(--line-soft, var(--line));
  border-radius: var(--r-md, 8px);
  background: var(--surface);
  color: var(--secondary);
  font-size: 12px;
  line-height: 1.6;
}
.ocr-guide p {
  margin: 0 0 6px -14px;
}
</style>
