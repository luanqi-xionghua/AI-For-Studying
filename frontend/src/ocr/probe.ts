/** 无文字页、空白页与文档级扫描判定的纯函数（与 backend/services/ocr_core.py 同阈值）。 */

import { OCR_LIMITS } from './types.ts'
import type { OcrVerdict } from './types.ts'

export function visibleChars(items: readonly { str?: unknown }[] | null | undefined): number {
  if (!Array.isArray(items)) return 0
  let count = 0
  for (const item of items) {
    if (typeof item?.str !== 'string') continue
    for (let i = 0; i < item.str.length; i++) {
      if (!/\s/.test(item.str[i])) count++
    }
  }
  return count
}

export function pageKind(chars: number, ink: number | null): 'text' | 'textless' | 'blank' | 'unknown' {
  if (!Number.isFinite(chars) || chars < 0) return 'unknown'
  if (chars > OCR_LIMITS.textlessMaxChars) return 'text'
  if (ink === null || !Number.isFinite(ink)) return 'textless'
  return ink < OCR_LIMITS.blankInk ? 'blank' : 'textless'
}

export function verdict(samples: readonly { chars: number; ink: number | null }[]): OcrVerdict {
  if (!Array.isArray(samples) || samples.length === 0) return 'unknown'
  let blank = 0
  let textless = 0
  for (const sample of samples) {
    const kind = pageKind(sample.chars, sample.ink)
    if (kind === 'blank') blank++
    else if (kind === 'textless') textless++
  }
  const nonBlank = samples.length - blank
  if (nonBlank <= 0) return 'unknown'
  const ratio = textless / nonBlank
  if (ratio >= OCR_LIMITS.scannedRatio) return 'scanned'
  if (ratio >= OCR_LIMITS.mixedRatio) return 'mixed'
  return 'text'
}
