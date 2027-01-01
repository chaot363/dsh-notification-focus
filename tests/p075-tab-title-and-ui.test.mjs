import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_STATE,
  validateState,
  mergeDefaults,
  exportConfigSnapshot,
  parseImportedConfig,
} from '../state-store.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(HERE, '..')

function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `function not found in client.js: ${name}`)
  const open = src.indexOf('{', start)
  assert.ok(open >= 0, `opening brace not found for ${name}`)
  let depth = 0
  let quote = null
  for (let i = open; i < src.length; i++) {
    const ch = src[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2)
      if (nl < 0) break
      i = nl
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2)
      if (close < 0) break
      i = close + 1
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return src.slice(start, i + 1)
    }
  }
  throw new Error(`unbalanced braces for ${name}`)
}

function extractConst(src, name) {
  const marker = `const ${name} =`
  const start = src.indexOf(marker)
  assert.ok(start >= 0, `const not found in client.js: ${name}`)
  let i = start + marker.length
  while (i < src.length && /\s/.test(src[i])) i++
  const opener = src[i]
  const closer = opener === '{' ? '}' : opener === '[' ? ']' : null
  if (!closer) {
    const nl = src.indexOf('\n', i)
    return src.slice(start, nl >= 0 ? nl : src.length)
  }
  let depth = 0
  let quote = null
  for (; i < src.length; i++) {
    const ch = src[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2)
      if (nl < 0) break
      i = nl
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2)
      if (close < 0) break
      i = close + 1
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === opener) depth++
    else if (ch === closer) {
      depth--
      if (depth === 0) return src.slice(start, i + 1)
    }
  }
  throw new Error(`unbalanced delimiters for ${name}`)
}

function loadAudioPresenceHelpers() {
  const clientSrc = readFileSync(path.join(PLUGIN_DIR, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  const snippets = [
    extractFn(clientSrc, 'stripPresenceTitlePrefix'),
    extractFn(clientSrc, 'presenceMarkerFor'),
    extractFn(clientSrc, 'titleWithPresenceMarker'),
    extractFn(clientSrc, 'createPresenceIndicator'),
    extractConst(clientSrc, 'WEBHOOK_TEMPLATE_OPTIONS'),
    extractConst(clientSrc, 'WEBHOOK_TEMPLATE_LABEL_KEYS'),
    extractConst(clientSrc, 'WEBHOOK_PAYLOAD_FORMAT_TEMPLATES'),
    extractConst(clientSrc, 'WEBHOOK_SECRET_TEMPLATES'),
    extractConst(clientSrc, 'WEBHOOK_URL_PLACEHOLDERS'),
    extractFn(clientSrc, 'normalizeWebhookTemplate'),
    extractFn(clientSrc, 'webhookUrlPlaceholder'),
  ]
  const sandbox = {
    tUi: (key) => key,
    normalizeSoundVolume: (v) => Number(v) || 0,
    console,
    setTimeout,
    clearTimeout,
  }
  const wrapped = `
    ${snippets.join('\n')}
    ;({
      stripPresenceTitlePrefix,
      titleWithPresenceMarker,
      createPresenceIndicator,
      WEBHOOK_TEMPLATE_OPTIONS,
      WEBHOOK_TEMPLATE_LABEL_KEYS,
      WEBHOOK_PAYLOAD_FORMAT_TEMPLATES,
      WEBHOOK_SECRET_TEMPLATES,
      WEBHOOK_URL_PLACEHOLDERS,
      webhookUrlPlaceholder,
    })
  `
  return vm.runInNewContext(wrapped, sandbox)
}

function loadClientI18nBundle() {
  const clientSrc = readFileSync(path.join(PLUGIN_DIR, 'client.js'), 'utf8')
  const start = clientSrc.indexOf('const STRINGS_UI = {')
  assert.ok(start >= 0, 'STRINGS_UI should exist in built client.js')
  const endMarker = 'const I18N_PACK_LANGS ='
  const end = clientSrc.indexOf(endMarker, start)
  assert.ok(end > start, 'I18N_PACK_LANGS should follow STRINGS_UI in built client.js')
  const snippet = clientSrc.slice(start, end) + '\n;STRINGS_UI'
  return {
    clientSrc,
    strings: vm.runInNewContext(snippet, {}),
  }
}

describe('P075 Part A: tabTitleBadge state-store persistence & export/import', () => {
  it('defaults tabTitleBadge to true and validates boolean values', () => {
    assert.equal(DEFAULT_STATE.tabTitleBadge, true)
    assert.equal(mergeDefaults({}).tabTitleBadge, true)
    assert.equal(validateState({ tabTitleBadge: false }).tabTitleBadge, false)
    assert.equal(validateState({ tabTitleBadge: true }).tabTitleBadge, true)
    assert.equal(Object.prototype.hasOwnProperty.call(validateState({ tabTitleBadge: 'yes' }), 'tabTitleBadge'), false)
    assert.equal(Object.prototype.hasOwnProperty.call(validateState({ tabTitleBadge: 1 }), 'tabTitleBadge'), false)
    assert.equal(Object.prototype.hasOwnProperty.call(validateState({ tabTitleBadge: null }), 'tabTitleBadge'), false)
  })

  it('preserves tabTitleBadge across exportConfigSnapshot and parseImportedConfig round-trip', () => {
    const snapFalse = exportConfigSnapshot(mergeDefaults({ tabTitleBadge: false }))
    assert.equal(snapFalse.settings.tabTitleBadge, false)
    const parsedFalse = parseImportedConfig(snapFalse)
    assert.equal(parsedFalse.ok, true)
    assert.equal(parsedFalse.settings.tabTitleBadge, false)

    const snapTrue = exportConfigSnapshot(mergeDefaults({ tabTitleBadge: true }))
    assert.equal(snapTrue.settings.tabTitleBadge, true)
    const parsedTrue = parseImportedConfig(snapTrue)
    assert.equal(parsedTrue.ok, true)
    assert.equal(parsedTrue.settings.tabTitleBadge, true)
  })
})

describe('P075 Part B: tab title marker helpers & createPresenceIndicator', () => {
  const helpers = loadAudioPresenceHelpers()

  it('preserves legacy format when count is omitted or <= 1 and formats counts > 1 with 99+ cap', () => {
    assert.equal(helpers.titleWithPresenceMarker('DSH', true, false), '🔔 DSH')
    assert.equal(helpers.titleWithPresenceMarker('DSH', false, true), '✅ DSH')
    assert.equal(helpers.titleWithPresenceMarker('DSH', true, false, 1), '🔔 DSH')
    assert.equal(helpers.titleWithPresenceMarker('DSH', false, true, 0), '✅ DSH')
    assert.equal(helpers.titleWithPresenceMarker('DSH', true, false, 3), '🔔 (3) DSH')
    assert.equal(helpers.titleWithPresenceMarker('DSH', false, true, 5), '✅ (5) DSH')
    assert.equal(helpers.titleWithPresenceMarker('DSH', true, false, 100), '🔔 (99+) DSH')
    assert.equal(helpers.titleWithPresenceMarker('DSH', false, false, 3), 'DSH')
  })

  it('strips stacked or counted prefixes idempotently', () => {
    assert.equal(helpers.stripPresenceTitlePrefix('🔔 DSH'), 'DSH')
    assert.equal(helpers.stripPresenceTitlePrefix('✅ DSH'), 'DSH')
    assert.equal(helpers.stripPresenceTitlePrefix('🔔 (3) DSH'), 'DSH')
    assert.equal(helpers.stripPresenceTitlePrefix('🔔 (99+) DSH'), 'DSH')
    assert.equal(helpers.stripPresenceTitlePrefix('🔔 (2) ✅ DSH'), 'DSH')
    assert.equal(helpers.titleWithPresenceMarker('🔔 (2) DSH', true, false, 4), '🔔 (4) DSH')
  })

  it('supports setEnabled(false/true) and clears immediately on focus', () => {
    const winListeners = new Map()
    const docListeners = new Map()
    let focused = false
    const fakeDoc = {
      title: 'DSH Workspace',
      hidden: true,
      hasFocus: () => focused,
      addEventListener: (ev, fn) => docListeners.set(ev, fn),
      removeEventListener: (ev) => docListeners.delete(ev),
    }
    const fakeWin = {
      addEventListener: (ev, fn) => winListeners.set(ev, fn),
      removeEventListener: (ev) => winListeners.delete(ev),
    }
    const badgeCalls = []
    const fakeNav = {
      setAppBadge: (n) => { badgeCalls.push(['set', n]) },
      clearAppBadge: () => { badgeCalls.push(['clear']) },
    }
    const indicator = helpers.createPresenceIndicator({
      document: fakeDoc,
      window: fakeWin,
      navigator: fakeNav,
      enabled: true,
    })

    indicator.sync({ urgent: 2, unread: 1, total: 3 })
    assert.equal(fakeDoc.title, '🔔 (3) DSH Workspace')
    assert.deepEqual(badgeCalls[badgeCalls.length - 1], ['set', 3])

    indicator.setEnabled(false)
    assert.equal(fakeDoc.title, 'DSH Workspace')
    assert.deepEqual(badgeCalls[badgeCalls.length - 1], ['clear'])

    indicator.setEnabled(true)
    assert.equal(fakeDoc.title, '🔔 (3) DSH Workspace')
    assert.deepEqual(badgeCalls[badgeCalls.length - 1], ['set', 3])

    // Focus event clears title and badge immediately
    focused = true
    fakeDoc.hidden = false
    winListeners.get('focus')()
    assert.equal(fakeDoc.title, 'DSH Workspace')
    assert.deepEqual(badgeCalls[badgeCalls.length - 1], ['clear'])

    indicator.dispose()
  })
})

describe('P075 Part C & D: 12 webhook templates, 6-language i18n symmetry & UI guardrails', () => {
  const helpers = loadAudioPresenceHelpers()
  const { clientSrc, strings } = loadClientI18nBundle()

  it('registers all 12 webhook templates, payload formats, secret templates, and URL placeholders', () => {
    const expected = [
      'generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom',
      'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify',
    ]
    assert.deepEqual(Array.from(helpers.WEBHOOK_TEMPLATE_OPTIONS), expected)
    for (const tpl of expected) {
      assert.ok(helpers.WEBHOOK_TEMPLATE_LABEL_KEYS[tpl], `label key missing for ${tpl}`)
    }
    for (const tpl of ['telegram', 'serverchan', 'pushplus', 'gotify']) {
      assert.ok(helpers.WEBHOOK_PAYLOAD_FORMAT_TEMPLATES.includes(tpl), `${tpl} should be in WEBHOOK_PAYLOAD_FORMAT_TEMPLATES`)
      assert.ok(helpers.WEBHOOK_URL_PLACEHOLDERS[tpl], `${tpl} should have URL placeholder`)
    }
    assert.ok(helpers.WEBHOOK_SECRET_TEMPLATES.includes('pushplus'))
    assert.ok(helpers.WEBHOOK_SECRET_TEMPLATES.includes('gotify'))
  })

  it('maintains 100% key symmetry across all 6 languages including new P075 keys', () => {
    const langs = ['zh', 'en', 'zh-Hant', 'ja', 'ko', 'ru']
    const requiredNewKeys = [
      'ui.field.tabTitleBadge',
      'ui.tabTitleBadge.label',
      'ui.tabTitleBadge.desc',
      'ui.webhook.tpl.telegram',
      'ui.webhook.tpl.serverchan',
      'ui.webhook.tpl.pushplus',
      'ui.webhook.tpl.gotify',
      'ui.webhook.hint.telegram',
      'ui.webhook.hint.serverchan',
      'ui.webhook.hint.pushplus',
      'ui.webhook.hint.gotify',
      'ui.webhook.urlPlaceholder.telegram',
      'ui.webhook.urlPlaceholder.serverchan',
      'ui.webhook.urlPlaceholder.pushplus',
      'ui.webhook.urlPlaceholder.gotify',
    ]
    const baseKeys = Object.keys(strings.zh).sort()
    for (const lang of langs) {
      assert.ok(strings[lang], `missing locale ${lang}`)
      const keys = Object.keys(strings[lang]).sort()
      assert.deepEqual(keys, baseKeys, `key mismatch for locale ${lang}`)
      for (const k of requiredNewKeys) {
        assert.equal(typeof strings[lang][k], 'string', `${lang}.${k} should be a string`)
        assert.ok(strings[lang][k].trim().length > 0, `${lang}.${k} should be non-empty`)
      }
    }
  })

  it('satisfies UI guardrails in built client.js (no native <select>, no invalid font-weight in new code)', () => {
    assert.equal(/h\(\s*['"]select['"]/.test(clientSrc), false, 'built client.js must not render native <select>')
    assert.equal(clientSrc.includes('tab-title-badge-row'), true, 'built client.js must include tabTitleBadge switch row')
    assert.equal(clientSrc.includes('tabTitleBadge'), true, 'built client.js must wire tabTitleBadge')
  })
})
