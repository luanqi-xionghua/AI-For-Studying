/** 将 OCR 归一化行框换算回 PDF 用户空间，合成为 pdf.js TextContent 项（纯函数）。 */

import { OCR_LIMITS } from './types.ts'
import type { OcrPage } from './types.ts'
import { visibleChars } from './probe.ts'

export const OCR_FONT = 'kaizhi-ocr'
export const OCR_STYLE = Object.freeze({
  fontFamily: 'sans-serif',
  ascent: 0.8,
  descent: -0.2,
  vertical: false,
})

export type ViewportLike = {
  width: number
  height: number
  transform: readonly number[]
}

export type TextItemLike = {
  str?: string
  dir?: string
  width?: number
  height?: number
  transform?: number[]
  fontName?: string
  hasEOL?: boolean
  [key: string]: unknown
}

export function invertMatrix(m: readonly number[]): number[] {
  const [a, b, c, d, e, f] = m
  const det = a * d - b * c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return [1, 0, 0, 1, 0, 0]
  return [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ]
}

export function multiplyMatrix(m1: readonly number[], m2: readonly number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

/**
 * 将 OcrPage 转换为 pdf.js TextContent 项。
 * viewport 为 page.getViewport({ scale: 1 })（含页面自带 /Rotate 与 CropBox 偏移）。
 */
export function ocrItems(page: OcrPage, viewport: ViewportLike): TextItemLike[] {
  if (!page || page.status !== 'ok' || !Array.isArray(page.lines) || !page.lines.length) return []
  const W = Number(viewport?.width)
  const H = Number(viewport?.height)
  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0) return []
  const inv = invertMatrix(viewport.transform)
  const out: TextItemLike[] = []
  for (const line of page.lines) {
    if (!line || typeof line.text !== 'string' || !line.text.trim()) continue
    const sx0 = line.x0 * W
    const sy0 = line.y0 * H
    const sx1 = line.x1 * W
    const sy1 = line.y1 * H
    const w = Math.max(1, sx1 - sx0)
    const h = Math.max(1, sy1 - sy0)
    // 屏幕坐标文本矩阵 S（基线在框底上方 20%，文本 y 向上故屏幕 y 分量为 -h）
    const S = [h, 0, 0, -h, sx0, sy1 - 0.2 * h]
    const transform = multiplyMatrix(inv, S)
    out.push({
      str: line.text,
      dir: 'ltr',
      width: w,
      height: h,
      transform,
      fontName: OCR_FONT,
      hasEOL: true,
    })
  }
  return out
}

/**
 * 合并真实 TextContent 项与 OCR 合成项。
 * 真实项永远原样保留在前，保证 TextLayer.textDivs 与 scanPdfMatches 下标严格一致。
 */
export function compose(
  realItems: TextItemLike[],
  page: OcrPage | null,
  viewport: ViewportLike,
): { items: TextItemLike[]; substituted: boolean } {
  const base = Array.isArray(realItems) ? realItems : []
  if (visibleChars(base) > OCR_LIMITS.textlessMaxChars) {
    return { items: base, substituted: false }
  }
  if (!page || page.status !== 'ok') {
    return { items: base, substituted: false }
  }
  const synth = ocrItems(page, viewport)
  if (!synth.length) {
    return { items: base, substituted: false }
  }
  return { items: [...base, ...synth], substituted: true }
}
