// origin: worker/w2-1 | 2026-12-30 | 0.7.4 W2-1 regression tests: NO_TOAST zero-spawn fast-path, macos-notify classification, native i18n-packs symmetry, inline rgba redline, and privacy contract gates.
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(here, '..')
const repoRoot = resolve(pluginRoot, '..', '..')
const stateDir = mkdtempSync(join(tmpdir(), 'dsh-w2-1-gates-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
after(() => { try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ } })

const classifyPath = resolve(repoRoot, 'tools', 'test-classify.mjs')
const releaseCheckPath = resolve(repoRoot, 'tools', 'release-check.mjs')
const hasClassify = existsSync(classifyPath)
const hasReleaseCheck = existsSync(releaseCheckPath)

const pluginMod = await import(pathToFileURL(resolve(pluginRoot, 'index.js')).href)
const classifyMod = hasClassify ? await import(pathToFileURL(classifyPath).href) : null
const releaseCheckMod = hasReleaseCheck ? await import(pathToFileURL(releaseCheckPath).href) : null

function makeCtx() {
  const routes = new Map()
  const disposers = []
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
    },
    on() {},
    route(method, path, handler) {
      routes.set(`${method} ${path}`, handler)
    },
    client: { addEntry() {} },
  }
  return { ctx, routes, dispose: () => { for (const d of disposers) d() } }
}

test('W2-1: NO_TOAST=1 apply() skips resolve-identity.ps1 spawn on winrt', async () => {
  const spawned = []
  const { ctx, dispose } = makeCtx()
  const fakeSpawn = (cmd, args) => {
    spawned.push({ cmd, args })
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    queueMicrotask(() => child.emit('close', 0))
    return child
  }
  const started = Date.now()
  pluginMod.apply(ctx, { platform: 'win32', channel: 'winrt', spawn: fakeSpawn })
  try {
    await new Promise((r) => setTimeout(r, 30))
    const elapsed = Date.now() - started
    const identitySpawns = spawned.filter((s) =>
      Array.isArray(s.args) && s.args.some((a) => String(a).includes('resolve-identity.ps1')),
    )
    assert.equal(identitySpawns.length, 0, 'NO_TOAST=1 must not spawn resolve-identity.ps1')
    assert.ok(elapsed < 2000, `NO_TOAST=1 startup should be fast, took ${elapsed}ms`)
  } finally {
    dispose()
  }
})

test('W2-1: test-classify.mjs classifies macos-notify Host tests as cross-platform', { skip: !hasClassify }, () => {
  const sampleSrc = [
    "import { apply } from '../index.js'",
    "import { resolveMacosBin } from '../macos-notify.js'",
    'apply(ctx)',
  ].join('\n')
  const classified = classifyMod.classifyTestSource(sampleSrc)
  assert.equal(classified.requiresWindows, false, 'macos-notify Host test must not require Windows')
  assert.equal(classified.crossPlatform, true, 'macos-notify Host test must be classified as crossPlatform')
  assert.ok(classifyMod.CROSS_PLATFORM_RE.test('macos-notify'), 'CROSS_PLATFORM_RE must include macos-notify')
})

test('W2-1: release-check native i18n-packs.js symmetry catches runtime-patched missing key and passes on repo', { skip: !hasReleaseCheck }, () => {
  const clientSource = readFileSync(resolve(pluginRoot, 'client.js'), 'utf8')
  const i18nSource = readFileSync(resolve(pluginRoot, 'i18n.js'), 'utf8')
  const packsSource = readFileSync(resolve(pluginRoot, 'i18n-packs.js'), 'utf8')

  const realRes = releaseCheckMod.checkI18nSymmetry({ clientSource, i18nSource, packsSource })
  assert.equal(realRes.ok, true, 'repo i18n symmetry should pass: ' + realRes.errors.join('; '))

  // Fault injection: delete a key from ja in i18n-packs.js while monkey-patching it back in i18n.js
  const targetKey = 'host.approval.title'
  const brokenPacks = packsSource + `\ndelete PACKS.ja[${JSON.stringify(targetKey)}]\n`
  const patchedI18n = i18nSource + `\nPACKS.ja[${JSON.stringify(targetKey)}] = 'patched {tool}'\nSTRINGS.ja[${JSON.stringify(targetKey)}] = 'patched {tool}'\n`
  const faultRes = releaseCheckMod.checkI18nSymmetry({
    clientSource,
    i18nSource: patchedI18n,
    packsSource: brokenPacks,
  })
  assert.equal(faultRes.ok, false, 'native i18n-packs check must catch missing key even if i18n.js patches it at runtime')
  assert.ok(
    faultRes.errors.some((e) => e.includes('PACKS[ja]') && e.includes(targetKey)),
    'error should mention missing native key in PACKS[ja]: ' + faultRes.errors.join('; '),
  )
})

test('W2-1: checkClientCssRedlines catches raw inline rgba while allowing var(--dsw-..., rgba(...)) and color-mix()', { skip: !hasReleaseCheck }, () => {
  const clientSource = readFileSync(resolve(pluginRoot, 'client.js'), 'utf8')
  const realRes = releaseCheckMod.checkClientCssRedlines({ clientSource })
  assert.equal(realRes.ok, true, 'real client.js should pass CSS redlines: ' + realRes.errors.join('; '))

  const badInline = clientSource + "\nconst badStyle = { background: 'rgba(1, 2, 3, 0.5)' }\n"
  const badRes = releaseCheckMod.checkClientCssRedlines({ clientSource: badInline })
  assert.equal(badRes.ok, false, 'raw inline rgba must fail CSS redlines')
  assert.ok(badRes.rgbaViolations.length > 0, 'rgbaViolations should be populated')

  const allowedInline = clientSource + "\nconst ok1 = { background: 'var(--dsw-alias-bg-base, rgba(1, 2, 3, 0.5))', color: 'color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent)' }\n"
  const okRes = releaseCheckMod.checkClientCssRedlines({ clientSource: allowedInline })
  assert.equal(okRes.ok, true, 'var(--dsw-..., rgba(...)) and color-mix() must be allowed: ' + okRes.errors.join('; '))
})

test('W2-1: release-check checkPrivacyContracts passes (including redactSecrets and webhook boundary redaction)', { skip: !hasReleaseCheck }, async () => {
  const res = await releaseCheckMod.checkPrivacyContracts({ pluginDir: pluginRoot })
  assert.equal(res.ok, true, 'checkPrivacyContracts should pass: ' + res.errors.join('; '))
})
