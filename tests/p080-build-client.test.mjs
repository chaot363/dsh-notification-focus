// origin: gemlatch-worker/w1-a-smart | 2026-12-30 | 0.8.0 W1-A-Smart client bundler/extractor tests
//
// 说明：本文件会随 tests/ 镜像进公开仓，公开仓不含 tools/build-client.mjs，
// 因此工具缺失时自动跳过。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(HERE, '..')
const REAL_CLIENT_PATH = path.join(PLUGIN_DIR, 'client.js')
const BUILD_CLIENT_PATH = path.resolve(HERE, '../../../tools/build-client.mjs')

const hasBuildClient = existsSync(BUILD_CLIENT_PATH)
const SKIP_BUILD = hasBuildClient ? false : 'tools/build-client.mjs 不存在（公开镜像环境），跳过'

const {
  CLIENT_MANIFEST,
  extractClientModules,
  buildClientBundle,
  checkClientBundle,
} = hasBuildClient ? await import(pathToFileURL(BUILD_CLIENT_PATH).href) : {}

function normalizeLf(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function makeTempPluginFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-build-client-'))
  copyFileSync(REAL_CLIENT_PATH, path.join(dir, 'client.js'))
  return dir
}

test('extractClientModules -> buildClientBundle round-trip matches real client.js byte-for-byte', { skip: SKIP_BUILD }, () => {
  const tmpPlugin = makeTempPluginFixture()
  try {
    const realNormalized = normalizeLf(readFileSync(REAL_CLIENT_PATH, 'utf8'))
    const realSha = sha256Hex(realNormalized)

    const extracted = extractClientModules({ pluginDir: tmpPlugin })
    assert.equal(extracted.ok, true)
    assert.equal(extracted.sha256, realSha)
    assert.ok(Array.isArray(CLIENT_MANIFEST) && CLIENT_MANIFEST.length >= 13)
    assert.ok(Array.isArray(extracted.modules) && extracted.modules.length === 20)

    const built = buildClientBundle({ pluginDir: tmpPlugin })
    assert.equal(built.ok, true)
    assert.equal(built.sha256, realSha)
    assert.equal(built.code, realNormalized)
    assert.ok(built.code.includes('// === I18N STRINGS BEGIN ==='))
    assert.ok(built.code.includes('// === I18N STRINGS END ==='))
  } finally {
    rmSync(tmpPlugin, { recursive: true, force: true })
  }
})

test('extracted modules are non-empty, i18n/*.js < 700 lines, and styles.css is pure CSS', { skip: SKIP_BUILD }, () => {
  const tmpPlugin = makeTempPluginFixture()
  try {
    const extracted = extractClientModules({ pluginDir: tmpPlugin })
    const srcDir = path.join(tmpPlugin, 'src', 'client')

    for (const rel of extracted.modules) {
      const full = path.join(srcDir, rel)
      assert.ok(existsSync(full), `expected module to exist: ${rel}`)
      const content = readFileSync(full, 'utf8')
      assert.ok(content.trim().length > 0, `expected non-empty module: ${rel}`)
    }

    const localeFiles = [
      'i18n/index.js',
      'i18n/zh.js',
      'i18n/en.js',
      'i18n/zh-Hant.js',
      'i18n/ja.js',
      'i18n/ru.js',
      'i18n/ko.js',
    ]
    for (const rel of localeFiles) {
      const content = readFileSync(path.join(srcDir, rel), 'utf8')
      const lineCount = content.split('\n').length
      assert.ok(lineCount < 700, `expected ${rel} < 700 lines, got ${lineCount}`)
    }

    const css = readFileSync(path.join(srcDir, 'styles.css'), 'utf8')
    assert.ok(css.includes('.dshnotify-wrap'), 'styles.css should contain .dshnotify-wrap')
    assert.ok(!css.includes('style.textContent'), 'styles.css must not include JS wrapper')
    assert.ok(!css.includes('function injectSettingsCss'), 'styles.css must not include JS function')
    assert.ok(!css.includes('`'), 'styles.css must not include template literal backticks')

    const shell = readFileSync(path.join(srcDir, 'views/settings-shell.js'), 'utf8')
    assert.ok(
      shell.includes('font-family:"Microsoft YaHei UI","Microsoft YaHei"'),
      'settings-shell.js should preserve legacy font comment marker',
    )
  } finally {
    rmSync(tmpPlugin, { recursive: true, force: true })
  }
})

test('checkClientBundle passes when fresh and detects drift cleanly when mutated', { skip: SKIP_BUILD }, () => {
  const tmpPlugin = makeTempPluginFixture()
  try {
    extractClientModules({ pluginDir: tmpPlugin })

    const fresh = checkClientBundle({ pluginDir: tmpPlugin })
    assert.equal(fresh.ok, true)
    assert.equal(fresh.expectedSha256, fresh.actualSha256)
    assert.equal(fresh.error, undefined)

    // Drift via targetText override
    const driftedText = checkClientBundle({
      pluginDir: tmpPlugin,
      targetText: readFileSync(path.join(tmpPlugin, 'client.js'), 'utf8') + '\n// drift\n',
    })
    assert.equal(driftedText.ok, false)
    assert.notEqual(driftedText.expectedSha256, driftedText.actualSha256)
    assert.ok(typeof driftedText.error === 'string' && driftedText.error.length > 0)

    // Drift via mutating a source module on disk
    const headerPath = path.join(tmpPlugin, 'src', 'client', 'header.js')
    writeFileSync(headerPath, readFileSync(headerPath, 'utf8') + '// mutated\n', 'utf8')
    const driftedModule = checkClientBundle({ pluginDir: tmpPlugin })
    assert.equal(driftedModule.ok, false)
    assert.notEqual(driftedModule.expectedSha256, driftedModule.actualSha256)
    assert.ok(typeof driftedModule.error === 'string' && driftedModule.error.length > 0)
  } finally {
    rmSync(tmpPlugin, { recursive: true, force: true })
  }
})

test('buildClientBundle is deterministic across consecutive runs', { skip: SKIP_BUILD }, () => {
  const tmpPlugin = makeTempPluginFixture()
  try {
    extractClientModules({ pluginDir: tmpPlugin })
    const run1 = buildClientBundle({ pluginDir: tmpPlugin })
    const run2 = buildClientBundle({ pluginDir: tmpPlugin })
    assert.equal(run1.ok, true)
    assert.equal(run2.ok, true)
    assert.equal(run1.sha256, run2.sha256)
    assert.equal(run1.code, run2.code)
    assert.deepEqual(run1.modules, run2.modules)
  } finally {
    rmSync(tmpPlugin, { recursive: true, force: true })
  }
})

test('CLI flags --extract, build, and --check work end-to-end', { skip: SKIP_BUILD }, () => {
  const tmpPlugin = makeTempPluginFixture()
  try {
    const ext = spawnSync(process.execPath, [BUILD_CLIENT_PATH, '--extract', '--plugin-dir', tmpPlugin], {
      encoding: 'utf8',
    })
    assert.equal(ext.status, 0, `extract failed: ${ext.stderr}`)

    const chk1 = spawnSync(process.execPath, [BUILD_CLIENT_PATH, '--check', '--plugin-dir', tmpPlugin], {
      encoding: 'utf8',
    })
    assert.equal(chk1.status, 0, `check failed: ${chk1.stderr}`)

    // Mutate client.js and verify --check exits 1
    const clientPath = path.join(tmpPlugin, 'client.js')
    writeFileSync(clientPath, readFileSync(clientPath, 'utf8') + '\n// drift\n', 'utf8')
    const chk2 = spawnSync(process.execPath, [BUILD_CLIENT_PATH, '--check', '--plugin-dir', tmpPlugin], {
      encoding: 'utf8',
    })
    assert.equal(chk2.status, 1, 'expected --check to fail on drifted client.js')

    // Rebuild and verify --check exits 0 again
    const bld = spawnSync(process.execPath, [BUILD_CLIENT_PATH, '--plugin-dir', tmpPlugin], {
      encoding: 'utf8',
    })
    assert.equal(bld.status, 0, `build failed: ${bld.stderr}`)

    const chk3 = spawnSync(process.execPath, [BUILD_CLIENT_PATH, '--check', '--plugin-dir', tmpPlugin], {
      encoding: 'utf8',
    })
    assert.equal(chk3.status, 0, `post-build check failed: ${chk3.stderr}`)
  } finally {
    rmSync(tmpPlugin, { recursive: true, force: true })
  }
})
