import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageKind, verdict, visibleChars } from '../../src/ocr/probe.ts'
import { OCR_LIMITS, defaultOcrPrefs, normalizeOcrPrefs } from '../../src/ocr/types.ts'

test('ocr-probe: visibleChars ignores whitespace and respects 16/17 boundary', () => {
  assert.equal(visibleChars([{ str: '  ab \n c\t' }, { str: '线性' }, { str: 123 }]), 5)
  assert.equal(pageKind(16, 0.1), 'textless')
  assert.equal(pageKind(17, 0.1), 'text')
  assert.equal(pageKind(16, null), 'textless')
  assert.equal(pageKind(17, null), 'text')
})

test('ocr-probe: blank threshold at 0.004 ink ratio', () => {
  assert.equal(pageKind(0, 0.0039), 'blank')
  assert.equal(pageKind(16, 0.0039), 'blank')
  assert.equal(pageKind(0, 0.004), 'textless')
  assert.equal(pageKind(20, 0.0), 'text')
})

test('ocr-probe: verdict boundaries 60%, 10% and all-blank unknown', () => {
  assert.equal(verdict([]), 'unknown')
  assert.equal(verdict([
    { chars: 0, ink: 0.001 },
    { chars: 5, ink: 0.002 },
  ]), 'unknown')

  // 60% non-blank textless -> scanned (blank pages excluded from denominator)
  assert.equal(verdict([
    { chars: 0, ink: 0.001 },   // blank
    { chars: 10, ink: 0.05 },   // textless
    { chars: 0, ink: 0.12 },    // textless
    { chars: 16, ink: 0.004 },  // textless
    { chars: 17, ink: 0.2 },    // text
    { chars: 200, ink: 0.2 },   // text
  ]), 'scanned')

  // Exactly 10% -> mixed
  const ten = Array.from({ length: 10 }, (_, i) => ({ chars: i === 0 ? 0 : 100, ink: 0.1 }))
  assert.equal(verdict(ten), 'mixed')

  // < 10% -> text
  const eleven = Array.from({ length: 11 }, (_, i) => ({ chars: i === 0 ? 0 : 100, ink: 0.1 }))
  assert.equal(verdict(eleven), 'text')
})

test('ocr-types: normalizeOcrPrefs clamps fields and preserves defaults', () => {
  assert.deepEqual(normalizeOcrPrefs(null), defaultOcrPrefs())
  const norm = normalizeOcrPrefs({
    autoPage: false,
    searchLibrary: false,
    cpu: 'normal',
    lang: 'en-US',
    hintDismissed: Array.from({ length: 60 }, (_, i) => `doc-${i}`),
  })
  assert.equal(norm.autoPage, false)
  assert.equal(norm.searchLibrary, false)
  assert.equal(norm.cpu, 'normal')
  assert.equal(norm.lang, 'en-US')
  assert.equal(norm.hintDismissed.length, 50)
  assert.equal(OCR_LIMITS.textlessMaxChars, 16)
})
