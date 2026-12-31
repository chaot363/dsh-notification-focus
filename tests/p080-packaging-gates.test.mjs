// origin: gemlatch-worker/w1-c | 2026-12-30 | 0.8.0 W1-C 打包门禁单测：嵌套 routes/*.js 语法与导入冒烟、dir-glob 递归私有文件扫描、Client 产物新鲜度与 0.8.0 隐私键护栏
//
// 说明：本文件会随 tests/ 镜像进公开仓，公开仓不含 tools/verify-tarball.mjs 与 tools/release-check.mjs，
// 因此在工具缺失时自动跳过对应测试；测试数据全部运行时拼接，避免公开镜像隐私扫描误报。

import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_SRC = path.resolve(HERE, '..')
const VERIFY_TARBALL_PATH = path.resolve(HERE, '../../../tools/verify-tarball.mjs')
const RELEASE_CHECK_PATH = path.resolve(HERE, '../../../tools/release-check.mjs')

const hasVerify = existsSync(VERIFY_TARBALL_PATH)
const hasReleaseCheck = existsSync(RELEASE_CHECK_PATH)
const SKIP_VERIFY = hasVerify ? false : 'tools/verify-tarball.mjs 不存在（公开镜像环境），跳过'
const SKIP_RELEASE = hasReleaseCheck ? false : 'tools/release-check.mjs 不存在（公开镜像环境），跳过'

const { verifyTarball } = hasVerify ? await import(pathToFileURL(VERIFY_TARBALL_PATH).href) : {}
const {
  checkPublishFilesContract,
  checkClientBundleFreshness,
  checkPrivacyContracts,
} = hasReleaseCheck ? await import(pathToFileURL(RELEASE_CHECK_PATH).href) : {}

const RELEASE_NAME = 'dsh-notification-focus'
const PUBLIC_REPO_URL = 'git+https://github.com/chaot363/dsh-notification-focus.git'

const DSW_TOKENS_FIXTURE = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-bg-skeleton',
  '--dsw-alias-border-l2',
  '--dsw-alias-border-l3',
  '--dsw-alias-border-l4',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-primary-foreground',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-label',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-elevation-prominent',
  '--dsw-radius-md',
]

const CLIENT_VALID_SOURCE = [
  `export const id = '${RELEASE_NAME}'`,
  'const STYLE = `',
  DSW_TOKENS_FIXTURE.map((t, i) => `.t${i}{color:var(${t},#000)}`).join('\n'),
  '.dshnotify-x{font-weight:400}',
  '`',
  '// === I18N STRINGS BEGIN ===',
  'const STRINGS_UI = {',
  "  zh: { 'ui.ok': '好' },",
  "  en: { 'ui.ok': 'OK' },",
  "  'zh-Hant': { 'ui.ok': '好' },",
  "  ja: { 'ui.ok': 'はい' },",
  "  ru: { 'ui.ok': 'ОК' },",
  "  ko: { 'ui.ok': '확인' },",
  '}',
  '// === I18N STRINGS END ===',
  'style.textContent = STYLE',
].join('\n')

const HOST_I18N_FIXTURE = [
  "import { PACKS } from './i18n-packs.js'",
  "export const LOCALES = Object.freeze(['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko'])",
  "const ZH = Object.freeze({ 'host.hi': '你好' })",
  "const EN = Object.freeze({ 'host.hi': 'Hello' })",
  'const STRINGS_BASE = { zh: ZH, en: EN }',
  'Object.assign(STRINGS_BASE, PACKS)',
  'export const STRINGS = Object.freeze(STRINGS_BASE)',
].join('\n')

const HOST_PACKS_FIXTURE = [
  'export const PACKS = {',
  "  'zh-Hant': { 'host.hi': '你好' },",
  "  ja: { 'host.hi': 'こんにちは' },",
  "  ru: { 'host.hi': 'Привет' },",
  "  ko: { 'host.hi': '안녕하세요' },",
  '}',
].join('\n')

function baseTarballFiles(overrides = {}) {
  const pkg = {
    name: RELEASE_NAME,
    version: '0.7.4',
    type: 'module',
    repository: { type: 'git', url: PUBLIC_REPO_URL },
    homepage: 'https://github.com/chaot363/dsh-notification-focus#readme',
    bugs: { url: 'https://github.com/chaot363/dsh-notification-focus/issues' },
    engines: { node: '>=20', dsh: '>=0.3.0-rc.1' },
    exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
    dsh: { client: { platform: 'web', immediately: true, inject: [] } },
  }
  const base = {
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'index.js': "export const name = 'dsh-notification'\nexport function apply() { return { ok: true } }\n",
    'routes.js': "export { healthRoute } from './routes/health.js'\n",
    'routes/health.js': 'export function healthRoute() { return { ok: true } }\n',
    'routes/settings.js': 'export function settingsRoute() { return { ok: true } }\n',
    'client.js': CLIENT_VALID_SOURCE,
    'i18n.js': HOST_I18N_FIXTURE,
    'i18n-packs.js': HOST_PACKS_FIXTURE,
    'cordis.patch.yml': `insert:\n  - id: dsh-notification\n    name: ${RELEASE_NAME}\n`,
    'README.md': `# ${RELEASE_NAME}\n`,
    'LICENSE': 'MIT\n',
    'assets/ignored-helper.js': 'not valid js {{{',
  }
  const out = { ...base }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null) delete out[k]
    else out[k] = v
  }
  return out
}

async function runVerifyOnFiles(files, filesList = null) {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-p080-tarball-'))
  try {
    const stage = path.join(root, 'stage')
    const pkgDir = path.join(stage, 'package')
    mkdirSync(pkgDir, { recursive: true })
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(pkgDir, ...rel.split('/'))
      mkdirSync(path.dirname(full), { recursive: true })
      writeFileSync(full, content)
    }
    const tgzPath = path.join(root, 'pkg.tgz')
    const res = spawnSync('tar', ['-czf', tgzPath, '-C', stage, 'package'], { encoding: 'utf8' })
    assert.equal(res.status, 0, `tar -czf 失败: ${res.stderr || res.error}`)

    let publishManifestPath = null
    if (filesList) {
      publishManifestPath = path.join(root, 'publish-manifest.json')
      writeFileSync(publishManifestPath, JSON.stringify({
        name: RELEASE_NAME,
        version: '0.7.4',
        files: filesList,
      }, null, 2) + '\n')
    }
    return await verifyTarball(tgzPath, { publishManifestPath })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function makePrivacyFixture(mutator) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-p080-privacy-'))
  for (const name of ['i18n.js', 'i18n-packs.js', 'webhook-contract.js', 'channel.js', 'state-store.js', 'health.js']) {
    cpSync(path.join(PLUGIN_SRC, name), path.join(dir, name))
  }
  if (mutator) mutator(dir)
  return dir
}

test('package.json 与 package.publish.json 清单对齐：含 routes/** 且仅源码包配置 build:client / check:client', (t) => {
  const pubPath = path.join(PLUGIN_SRC, 'package.publish.json')
  if (!existsSync(pubPath)) {
    t.skip('package.publish.json 不存在（公开镜像环境），跳过')
    return
  }
  const localPkg = JSON.parse(readFileSync(path.join(PLUGIN_SRC, 'package.json'), 'utf8'))
  const pubPkg = JSON.parse(readFileSync(pubPath, 'utf8'))

  assert.equal(localPkg.version, pubPkg.version)
  assert.equal(localPkg.files.indexOf('routes/**'), localPkg.files.indexOf('routes.js') + 1)
  assert.equal(pubPkg.files.indexOf('routes/**'), pubPkg.files.indexOf('routes.js') + 1)
  assert.equal(localPkg.files.includes('src/**'), false)
  assert.equal(pubPkg.files.includes('src/**'), false)
  assert.equal(localPkg.scripts?.['build:client'], 'node ../../tools/build-client.mjs')
  assert.equal(localPkg.scripts?.['check:client'], 'node ../../tools/build-client.mjs --check')
  assert.equal(pubPkg.scripts, undefined, 'package.publish.json 不得包含 scripts')
})

test('verify-tarball.mjs 对嵌套 routes/*.js 执行 ESM 语法检查与隔离 import 冒烟，并忽略 assets/*.js', { skip: SKIP_VERIFY }, async (t) => {
  await t.test('合法嵌套 routes/*.js 通过全部检查（且忽略 assets/ 下的非模块文件）', async () => {
    const filesList = [
      'package.json', 'index.js', 'routes.js', 'routes/**',
      'client.js', 'i18n.js', 'i18n-packs.js', 'cordis.patch.yml', 'README.md', 'LICENSE', 'assets/**',
    ]
    const result = await runVerifyOnFiles(baseTarballFiles(), filesList)
    assert.equal(result.ok, true, result.errors.join('\n'))
    const smoke = result.checks.find((c) => c.name === 'esm-syntax-and-import-smoke')
    assert.equal(smoke.ok, true)
  })

  await t.test('嵌套 routes/bad.js 语法错误被 esm-syntax-and-import-smoke 拦下', async () => {
    const result = await runVerifyOnFiles(baseTarballFiles({
      'routes/bad.js': 'export function broken( {\n',
    }))
    assert.equal(result.ok, false)
    const smoke = result.checks.find((c) => c.name === 'esm-syntax-and-import-smoke')
    assert.equal(smoke.ok, false)
    assert.match(smoke.detail, /routes\/bad\.js/)
  })

  await t.test('嵌套 routes/boom.js 顶层导入异常被隔离 import 冒烟拦下', async () => {
    const result = await runVerifyOnFiles(baseTarballFiles({
      'routes/boom.js': "throw new Error('nested-route-import-boom')\n",
    }))
    assert.equal(result.ok, false)
    const smoke = result.checks.find((c) => c.name === 'esm-syntax-and-import-smoke')
    assert.equal(smoke.ok, false)
    assert.match(smoke.detail, /nested-route-import-boom/)
  })
})

test('release-check.mjs checkPublishFilesContract 递归扫描非 assets/** 目录通配并拦截私有/测试文件与空目录', { skip: SKIP_RELEASE }, async (t) => {
  await t.test('routes/ 含合法模块（含 routes/test.js）通过', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-p080-files-ok-'))
    try {
      mkdirSync(path.join(dir, 'routes'), { recursive: true })
      mkdirSync(path.join(dir, 'assets'), { recursive: true })
      writeFileSync(path.join(dir, 'index.js'), 'export {}\n')
      writeFileSync(path.join(dir, 'routes', 'health.js'), 'export {}\n')
      writeFileSync(path.join(dir, 'routes', 'test.js'), 'export {}\n')
      writeFileSync(path.join(dir, 'assets', 'icon.ico'), 'ico')
      const pub = { files: ['index.js', 'routes/**', 'assets/**'] }
      const localPkg = { files: ['index.js', 'routes/**', 'assets/**'] }
      const res = await checkPublishFilesContract({ pluginDir: dir, pub, localPkg })
      assert.equal(res.ok, true, res.errors.join('\n'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  await t.test('routes/ 含私有/测试文件名（如 routes/secret.test.mjs、routes/foo.bak）被拦下', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-p080-files-priv-'))
    try {
      mkdirSync(path.join(dir, 'routes', 'nested'), { recursive: true })
      writeFileSync(path.join(dir, 'index.js'), 'export {}\n')
      writeFileSync(path.join(dir, 'routes', 'health.js'), 'export {}\n')
      writeFileSync(path.join(dir, 'routes', 'secret.test.mjs'), 'export {}\n')
      writeFileSync(path.join(dir, 'routes', 'nested', 'backup.js.bak'), 'export {}\n')
      const pub = { files: ['index.js', 'routes/**'] }
      const localPkg = { files: ['index.js', 'routes/**'] }
      const res = await checkPublishFilesContract({ pluginDir: dir, pub, localPkg })
      assert.equal(res.ok, false)
      assert.ok(res.errors.some((e) => /routes\/secret\.test\.mjs/.test(e)), res.errors.join('\n'))
      assert.ok(res.errors.some((e) => /routes\/nested\/backup\.js\.bak/.test(e)), res.errors.join('\n'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  await t.test('空目录 routes/ 被拦下', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-p080-files-empty-'))
    try {
      mkdirSync(path.join(dir, 'routes'), { recursive: true })
      writeFileSync(path.join(dir, 'index.js'), 'export {}\n')
      const pub = { files: ['index.js', 'routes/**'] }
      const localPkg = { files: ['index.js', 'routes/**'] }
      const res = await checkPublishFilesContract({ pluginDir: dir, pub, localPkg })
      assert.equal(res.ok, false)
      assert.ok(res.errors.some((e) => /routes\/\*\*/.test(e) && /为空/.test(e)), res.errors.join('\n'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('release-check.mjs checkClientBundleFreshness：无 src/client 时跳过，存在时校验漂移', { skip: SKIP_RELEASE }, async (t) => {
  await t.test('无 src/client 时优雅跳过', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-p080-client-skip-'))
    try {
      const res = await checkClientBundleFreshness({ pluginDir: dir, repoRoot: dir })
      assert.equal(res.ok, true)
      assert.equal(res.skipped, true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  await t.test('src/client 与 build-client.mjs 均存在时：一致通过、漂移失败', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-p080-client-check-'))
    try {
      mkdirSync(path.join(dir, 'src', 'client'), { recursive: true })
      mkdirSync(path.join(dir, 'tools'), { recursive: true })

      const okTool = path.join(dir, 'tools', 'build-client-ok.mjs')
      writeFileSync(okTool, 'export function checkClientBundle() { return { ok: true } }\n')
      const okRes = await checkClientBundleFreshness({
        pluginDir: dir,
        repoRoot: dir,
        buildClientPath: okTool,
      })
      assert.equal(okRes.ok, true, okRes.errors.join('\n'))
      assert.equal(okRes.skipped, false)

      const driftedTool = path.join(dir, 'tools', 'build-client-drifted.mjs')
      writeFileSync(driftedTool, "export function checkClientBundle() { return { ok: false, errors: ['client.js drifted from src/client'] } }\n")
      const driftedRes = await checkClientBundleFreshness({
        pluginDir: dir,
        repoRoot: dir,
        buildClientPath: driftedTool,
      })
      assert.equal(driftedRes.ok, false)
      assert.equal(driftedRes.skipped, false)
      assert.ok(driftedRes.errors.some((e) => /drifted/.test(e)), driftedRes.errors.join('\n'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('release-check.mjs checkPrivacyContracts：拒绝 webhookTargets 或 workspaceRules 泄露到导出/导入配置', { skip: SKIP_RELEASE }, async (t) => {
  await t.test('当前仓库在 Wave 1 默认通过', async () => {
    const clean = await checkPrivacyContracts({ pluginDir: PLUGIN_SRC })
    assert.equal(clean.ok, true, clean.errors.join('\n'))
  })

  const leakCases = [
    [
      'exportConfigSnapshot 泄露 webhookTargets',
      (dir) => {
        const p = path.join(dir, 'state-store.js')
        const src = readFileSync(p, 'utf8')
        const patched = src.replace(
          '  delete settings.mutedWorkspaces',
          '  delete settings.mutedWorkspaces\n  if (state && state.webhookTargets) settings.webhookTargets = state.webhookTargets',
        )
        assert.notEqual(patched, src)
        writeFileSync(p, patched)
      },
      /webhookTargets/,
    ],
    [
      'parseImportedConfig 泄露 webhookTargets',
      (dir) => {
        const p = path.join(dir, 'state-store.js')
        const src = readFileSync(p, 'utf8')
        const patched = src.replace(
          '  delete clean.mutedWorkspaces',
          '  delete clean.mutedWorkspaces\n  if (sourceObj && sourceObj.webhookTargets) clean.webhookTargets = sourceObj.webhookTargets',
        )
        assert.notEqual(patched, src)
        writeFileSync(p, patched)
      },
      /webhookTargets/,
    ],
    [
      'exportConfigSnapshot 泄露 workspaceRules',
      (dir) => {
        const p = path.join(dir, 'state-store.js')
        const src = readFileSync(p, 'utf8')
        const patched = src.replace(
          '  delete settings.mutedWorkspaces',
          '  delete settings.mutedWorkspaces\n  if (state && state.workspaceRules) settings.workspaceRules = state.workspaceRules',
        )
        assert.notEqual(patched, src)
        writeFileSync(p, patched)
      },
      /workspaceRules/,
    ],
    [
      'parseImportedConfig 泄露 workspaceRules',
      (dir) => {
        const p = path.join(dir, 'state-store.js')
        const src = readFileSync(p, 'utf8')
        const patched = src.replace(
          '  delete clean.mutedWorkspaces',
          '  delete clean.mutedWorkspaces\n  if (sourceObj && sourceObj.workspaceRules) clean.workspaceRules = sourceObj.workspaceRules',
        )
        assert.notEqual(patched, src)
        writeFileSync(p, patched)
      },
      /workspaceRules/,
    ],
  ]

  for (const [label, mutator, expectedRe] of leakCases) {
    await t.test(label, async () => {
      const dir = makePrivacyFixture(mutator)
      try {
        const res = await checkPrivacyContracts({ pluginDir: dir })
        assert.equal(res.ok, false, `${label} 应被 checkPrivacyContracts 拦下`)
        assert.ok(res.errors.some((e) => expectedRe.test(e)), res.errors.join('\n'))
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})
