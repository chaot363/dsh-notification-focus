// origin: lead/deepseek-v4.1-flash | 2026-12-26T17:24:00+08:00 | tools/verify-tarball.mjs 单测：合成 tarball 覆盖清单/改写/隐私/BOM/语法/导入冒烟与临时目录清理
//
// 说明：本文件会被 tools/sync-public.mjs 镜像进公开仓（tests/ 下），而公开仓不含 tools/verify-tarball.mjs，
// 因此先检查工具文件是否存在，不存在时所有用例优雅跳过（{ skip }）。文件本身不写任何真实私有路径/token 字面量，
// 测试替身全部运行时拼接，避免公开镜像隐私扫描误报。

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TOOL_PATH = path.resolve(HERE, '../../../tools/verify-tarball.mjs')
const RELEASE_CHECK_PATH = path.resolve(HERE, '../../../tools/release-check.mjs')
const hasTool = existsSync(TOOL_PATH)
const hasReleaseCheck = existsSync(RELEASE_CHECK_PATH)
const SKIP = hasTool ? false : 'tools/verify-tarball.mjs 不存在（公开镜像环境），跳过'
const SKIP_GATES = hasTool && hasReleaseCheck
  ? false
  : (!hasTool ? SKIP : 'tools/release-check.mjs 不存在（公开镜像环境），跳过')

const { verifyTarball } = hasTool ? await import(pathToFileURL(TOOL_PATH).href) : {}
const {
  checkI18nSymmetry,
  checkClientCssRedlines,
  checkPrivacyContracts,
  checkDocsTruthfulness,
  checkCapabilityClaims,
  checkIssueTemplatePins,
  checkMarketplaceListing,
  checkChangelog,
  checkScreenshotsManifest,
  VALID_DSW_TOKENS,
} = hasReleaseCheck ? await import(pathToFileURL(RELEASE_CHECK_PATH).href) : {}

const TEST_CLASSIFY_PATH = path.resolve(HERE, '../../../tools/test-classify.mjs')
const hasClassifier = existsSync(TEST_CLASSIFY_PATH)
const SKIP_CLASSIFIER = hasClassifier ? false : 'tools/test-classify.mjs 不存在（公开镜像环境），跳过'
const { classifyTestSource } = hasClassifier ? await import(pathToFileURL(TEST_CLASSIFY_PATH).href) : {}

const CHECK_NAMES = [
  'tarball-exists-and-extract',
  'manifest-contract',
  'files-completeness',
  'package-name-rewrite',
  'i18n-symmetry',
  'client-css-redlines',
  'privacy-secret-scan',
  'ps1-bom-contract',
  'esm-syntax-and-import-smoke',
]

const RELEASE_NAME = 'dsh-notification-focus'
const LOCAL_ID = '@local/dsh-notification'
const PUBLIC_REPO_URL = 'git+https://github.com/chaot363/dsh-notification-focus.git'
const CHINESE_PS1 = '\uFEFF' + '写-输出 "你好，世界"\n'
const ASCII_PS1 = 'Write-Output "hello"\n'

// 测试夹具：所有 --dsw-* token 合法用满 19 个（避免僵尸白名单），字重仅 400，无原生 select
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
const DSW_CSS_FIXTURE = DSW_TOKENS_FIXTURE.map((t, i) => `.t${i}{color:var(${t},#000)}`).join('\n')

const CLIENT_VALID_SOURCE = [
  "export const id = 'dsh-notification-focus'",
  'const STYLE = `',
  DSW_CSS_FIXTURE,
  '.dshnotify-x{font-weight:400}',
  '`',
  '// === I18N STRINGS BEGIN ===',
  'const STRINGS_UI = {',
  "  zh: { 'ui.kind.success': '任务完成', 'ui.count': '{n} 条' },",
  "  en: { 'ui.kind.success': 'Task completed', 'ui.count': '{n} items' },",
  "  'zh-Hant': { 'ui.kind.success': '任務完成', 'ui.count': '{n} 條' },",
  "  ja: { 'ui.kind.success': 'タスク完了', 'ui.count': '{n} 件' },",
  "  ru: { 'ui.kind.success': 'Задача выполнена', 'ui.count': '{n} шт.' },",
  "  ko: { 'ui.kind.success': '작업 완료', 'ui.count': '{n}개' },",
  '}',
  '// === I18N STRINGS END ===',
  'style.textContent = STYLE',
].join('\n')

const HOST_I18N_FIXTURE = [
  "import { PACKS } from './i18n-packs.js'",
  "export const LOCALES = Object.freeze(['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko'])",
  "const ZH = Object.freeze({ 'host.hi': '你好', 'host.count': '{n} 条' })",
  "const EN = Object.freeze({ 'host.hi': 'Hello', 'host.count': '{n} items' })",
  'const STRINGS_BASE = { zh: ZH, en: EN }',
  'Object.assign(STRINGS_BASE, PACKS)',
  'export const STRINGS = Object.freeze(STRINGS_BASE)',
].join('\n')
const HOST_PACKS_FIXTURE = [
  'export const PACKS = {',
  "  'zh-Hant': { 'host.hi': '你好', 'host.count': '{n} 條' },",
  "  ja: { 'host.hi': 'こんにちは', 'host.count': '{n} 件' },",
  "  ru: { 'host.hi': 'Привет', 'host.count': '{n} шт.' },",
  "  ko: { 'host.hi': '안녕하세요', 'host.count': '{n}개' },",
  '}',
].join('\n')

function validFiles(overrides = {}) {
  const pkg = {
    name: RELEASE_NAME,
    version: '0.7.1',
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
    'index.js': "export const name = 'dsh-notification'\nexport function apply() { return { ok: true } }\nexport const inject = ['webServer', 'connection']\n",
    'helper.js': 'export function helper() { return 42 }\n',
    'client.js': CLIENT_VALID_SOURCE,
    'i18n.js': HOST_I18N_FIXTURE,
    'i18n-packs.js': HOST_PACKS_FIXTURE,
    'cordis.patch.yml': 'insert:\n  - id: dsh-notification\n    name: dsh-notification-focus\n',
    'README.md': '# dsh-notification-focus\n\nHello.\n',
    'LICENSE': 'MIT\n',
    'assets/icon.txt': 'not-a-real-icon\n',
    'ascii.ps1': ASCII_PS1,
    'chinese.ps1': CHINESE_PS1,
  }
  const out = { ...base }
  for (const [rel, content] of Object.entries(overrides)) {
    if (content === null) delete out[rel]
    else out[rel] = content
  }
  return out
}

function withPkg(extra) {
  const pkg = {
    name: RELEASE_NAME,
    version: '0.7.1',
    type: 'module',
    repository: { type: 'git', url: PUBLIC_REPO_URL },
    homepage: 'https://github.com/chaot363/dsh-notification-focus#readme',
    bugs: { url: 'https://github.com/chaot363/dsh-notification-focus/issues' },
    engines: { node: '>=20', dsh: '>=0.3.0-rc.1' },
    exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
    dsh: { client: { platform: 'web', immediately: true, inject: [] } },
    ...extra,
  }
  return JSON.stringify(pkg, null, 2) + '\n'
}

function packTarball(root, files) {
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
  return tgzPath
}

async function verifyFiles(files, { filesList, ...rest } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-verify-test-'))
  try {
    const tgzPath = packTarball(root, files)
    const opts = { ...rest }
    if (filesList) {
      const manifestPath = path.join(root, 'publish-manifest.json')
      writeFileSync(manifestPath, JSON.stringify({
        name: RELEASE_NAME,
        version: '0.7.1',
        files: filesList,
      }, null, 2) + '\n')
      opts.publishManifestPath = manifestPath
    } else if (!('publishManifestPath' in opts)) {
      opts.publishManifestPath = null
    }
    return await verifyTarball(tgzPath, opts)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function checkByName(result, name) {
  const found = result.checks.find((c) => c.name === name)
  assert.ok(found, `缺少检查项 ${name}`)
  return found
}

function listVerifyTemps() {
  return readdirSync(tmpdir()).filter((n) => n.startsWith('dsh-verify-tarball-') || n.startsWith('dsh-verify-state-')).sort()
}

test('有效合成 tarball 通过全部 9 项检查（清单/改写/6语/CSS红线/隐私/BOM/语法/导入冒烟）', { skip: SKIP }, async () => {
  const files = validFiles()
  const filesList = [
    'package.json', 'index.js', 'helper.js', 'client.js', 'i18n.js', 'i18n-packs.js', 'cordis.patch.yml', 'README.md', 'LICENSE',
    'assets/**', 'ascii.ps1', 'chinese.ps1',
  ]
  const result = await verifyFiles(files, { filesList })
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.deepEqual(result.checks.map((c) => c.name), CHECK_NAMES)
  assert.ok(result.checks.every((c) => c.ok))
  assert.equal(result.errors.length, 0)
  assert.equal(result.meta.name, RELEASE_NAME)
  assert.equal(result.meta.version, '0.7.1')
  assert.equal(result.meta.fileCount, Object.keys(files).length)
  assert.match(checkByName(result, 'files-completeness').detail, /全部满足/)
  assert.match(checkByName(result, 'privacy-secret-scan').detail, /0 命中/)
})

test('publishManifestPath=null 时跳过 files-completeness 且整体仍通过', { skip: SKIP }, async () => {
  const result = await verifyFiles(validFiles(), { publishManifestPath: null })
  assert.equal(result.ok, true, result.errors.join('\n'))
  const check = checkByName(result, 'files-completeness')
  assert.equal(check.ok, true)
  assert.match(check.detail, /跳过/)
})

test('files-completeness 在清单文件/目录缺失时失败', { skip: SKIP }, async () => {
  const result = await verifyFiles(validFiles(), {
    filesList: ['index.js', 'missing-file.js', 'empty-dir/**'],
  })
  assert.equal(result.ok, false)
  const check = checkByName(result, 'files-completeness')
  assert.equal(check.ok, false)
  assert.match(check.detail, /missing-file\.js/)
  assert.match(check.detail, /empty-dir\/\*\*/)
})

test('"os": ["win32"] 导致 manifest-contract 失败', { skip: SKIP }, async () => {
  const files = validFiles({ 'package.json': withPkg({ os: ['win32'] }) })
  const result = await verifyFiles(files)
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((e) => /manifest-contract/.test(e)))
  const check = checkByName(result, 'manifest-contract')
  assert.equal(check.ok, false)
  assert.match(check.detail, /\bos\b/i)
})

test('manifest-contract 捕获非法 semver、残留 _origin、缺失 engines.dsh、缺失 client.js', { skip: SKIP }, async (t) => {
  const variants = [
    ['bad-semver', { 'package.json': withPkg({ version: '1.0' }) }, /semver/],
    ['_origin', { 'package.json': withPkg({ _origin: 'internal' }) }, /_origin/],
    ['no-engines-dsh', { 'package.json': withPkg({ engines: { node: '>=20' } }) }, /engines\.dsh/],
    ['missing-client', { 'package.json': withPkg({ dsh: { client: { platform: 'web' } } }), 'client.js': null }, /client\.js/],
  ]
  for (const [label, overrides, re] of variants) {
    await t.test(label, async () => {
      const result = await verifyFiles(validFiles(overrides))
      assert.equal(result.ok, false)
      const check = checkByName(result, 'manifest-contract')
      assert.equal(check.ok, false)
      assert.match(check.detail, re)
    })
  }
})

test('manifest-contract 故障注入：tarball 与发布清单版本/名称不一致必须失败', { skip: SKIP }, async (t) => {
  const filesList = ['package.json', 'index.js', 'client.js', 'i18n.js', 'i18n-packs.js']
  await t.test('tarball version 与 manifest.version 不一致', async () => {
    const result = await verifyFiles(validFiles({ 'package.json': withPkg({ version: '0.7.2' }) }), { filesList })
    assert.equal(result.ok, false)
    const check = checkByName(result, 'manifest-contract')
    assert.equal(check.ok, false)
    assert.match(check.detail, /tarball version=.*0\.7\.2.*发布清单.*0\.7\.1|version.*不一致/)
  })
  await t.test('tarball name 与 manifest.name 不一致', async () => {
    const result = await verifyFiles(validFiles({ 'package.json': withPkg({ name: 'other-package' }) }), { filesList })
    assert.equal(result.ok, false)
    const check = checkByName(result, 'manifest-contract')
    assert.equal(check.ok, false)
    assert.match(check.detail, /name|名称/)
  })
})

test('manifest-contract 故障注入：engines.dsh 偏离 >=0.3.0-rc.1 必须失败', { skip: SKIP }, async (t) => {
  for (const [label, engines] of [
    ['engines.dsh 写成 >=0.3.0', { node: '>=20', dsh: '>=0.3.0' }],
    ['engines.dsh 写成 >=0.4.0', { node: '>=20', dsh: '>=0.4.0' }],
    ['engines.dsh 为空字符串', { node: '>=20', dsh: '' }],
  ]) {
    await t.test(label, async () => {
      const result = await verifyFiles(validFiles({ 'package.json': withPkg({ engines }) }))
      assert.equal(result.ok, false)
      const check = checkByName(result, 'manifest-contract')
      assert.equal(check.ok, false)
      assert.match(check.detail, /engines\.dsh/)
    })
  }
})

test('manifest-contract：公开仓 URL、repository.directory 与 scripts.test 契约', { skip: SKIP }, async (t) => {
  const cases = [
    ['缺失 repository', { repository: undefined }, /repository\.url/],
    ['私有仓 URL', { repository: { type: 'git', url: 'git+https://github.com/chaot363/DSH-Notification.git' } }, /公开仓 URL/],
    ['本地路径 URL', { repository: { type: 'git', url: 'file:///tmp/repo' } }, /公开仓 URL/],
    ['repo.directory 残留', { repository: { type: 'git', url: PUBLIC_REPO_URL, directory: 'plugins/dsh-notification' } }, /repository\.directory/],
    ['scripts.test 残留', { scripts: { test: 'node --test tests/*.test.mjs' } }, /scripts\.test/],
  ]
  for (const [label, extra, re] of cases) {
    await t.test(label, async () => {
      const result = await verifyFiles(validFiles({ 'package.json': withPkg(extra) }))
      assert.equal(result.ok, false)
      const check = checkByName(result, 'manifest-contract')
      assert.equal(check.ok, false)
      assert.match(check.detail, re)
    })
  }
  await t.test('合法公开仓 URL（无 git+ 前缀与 .git 后缀）通过', async () => {
    const result = await verifyFiles(validFiles({
      'package.json': withPkg({ repository: { type: 'git', url: 'https://github.com/chaot363/dsh-notification-focus' } }),
    }))
    assert.equal(result.ok, true, result.errors.join('\n'))
  })
})

test('client.js 残留本地包名导致 package-name-rewrite 失败', { skip: SKIP }, async () => {
  const files = validFiles({
    'client.js': `export const a = '${RELEASE_NAME}'\nexport const b = '${LOCAL_ID}'\n`,
  })
  const result = await verifyFiles(files)
  assert.equal(result.ok, false)
  const check = checkByName(result, 'package-name-rewrite')
  assert.equal(check.ok, false)
  assert.match(check.detail, /client\.js/)
  assert.match(check.detail, /残留/)
})

test('client.js 缺少发布包名导致 package-name-rewrite 失败', { skip: SKIP }, async () => {
  const result = await verifyFiles(validFiles({ 'client.js': 'export const id = "other"\n' }))
  assert.equal(result.ok, false)
  const check = checkByName(result, 'package-name-rewrite')
  assert.equal(check.ok, false)
  assert.match(check.detail, /未包含发布包名/)
})

test('cordis.patch.yml 或 README.md 残留本地包名都会被拦下', { skip: SKIP }, async (t) => {
  const leaks = [
    ['cordis', { 'cordis.patch.yml': `insert:\n  - id: x\n    name: ${RELEASE_NAME}\n# old: ${LOCAL_ID}\n` }],
    ['readme', { 'README.md': `# ${RELEASE_NAME}\n\n旧名 ${LOCAL_ID}\n` }],
  ]
  for (const [label, overrides] of leaks) {
    await t.test(label, async () => {
      const result = await verifyFiles(validFiles(overrides))
      assert.equal(result.ok, false)
      const check = checkByName(result, 'package-name-rewrite')
      assert.equal(check.ok, false)
      assert.match(check.detail, /残留/)
    })
  }
})

test('文本文件泄露私有路径会被 privacy-secret-scan 拦下', { skip: SKIP }, async () => {
  const privatePath = ['D:', '\\', 'Work', '\\', 'secret'].join('')
  const result = await verifyFiles(validFiles({ 'notes.txt': `path=${privatePath}\n` }))
  assert.equal(result.ok, false)
  const check = checkByName(result, 'privacy-secret-scan')
  assert.equal(check.ok, false)
  assert.match(check.detail, /private-path/)
  assert.match(check.detail, /notes\.txt/)
})

test('文本文件泄露 token 口令会被 privacy-secret-scan 拦下', { skip: SKIP }, async () => {
  const token = 'npm_' + 'A'.repeat(24)
  const result = await verifyFiles(validFiles({ 'config.txt': `token = ${token}\n` }))
  assert.equal(result.ok, false)
  const check = checkByName(result, 'privacy-secret-scan')
  assert.equal(check.ok, false)
  assert.match(check.detail, /\[token\]/)
  assert.match(check.detail, /config\.txt/)
})

test('文本文件泄露私有邮箱会被 privacy-secret-scan 拦下', { skip: SKIP }, async () => {
  const email = 'someone' + '@' + 'qq.com'
  const result = await verifyFiles(validFiles({ 'contact.md': `mail: ${email}\n` }))
  assert.equal(result.ok, false)
  const check = checkByName(result, 'privacy-secret-scan')
  assert.equal(check.ok, false)
  assert.match(check.detail, /private-email/)
})

test('二进制文件（含 NUL 字节）不参与隐私文本扫描', { skip: SKIP }, async () => {
  const buf = Buffer.from('D:' + '\\' + 'Work' + '\0binary', 'latin1')
  const result = await verifyFiles(validFiles({ 'assets/blob.bin': buf }))
  assert.equal(result.ok, true, result.errors.join('\n'))
})

test('中文 .ps1 缺 UTF-8 BOM 会失败', { skip: SKIP }, async () => {
  const result = await verifyFiles(validFiles({ 'chinese.ps1': '写-输出 "你好"\n' }))
  assert.equal(result.ok, false)
  const check = checkByName(result, 'ps1-bom-contract')
  assert.equal(check.ok, false)
  assert.match(check.detail, /chinese\.ps1/)
  assert.match(check.detail, /BOM/)
})

test('纯 ASCII .ps1 带有意外 BOM 会失败', { skip: SKIP }, async () => {
  const result = await verifyFiles(validFiles({ 'ascii.ps1': '\uFEFF' + ASCII_PS1 }))
  assert.equal(result.ok, false)
  const check = checkByName(result, 'ps1-bom-contract')
  assert.equal(check.ok, false)
  assert.match(check.detail, /ascii\.ps1/)
  assert.match(check.detail, /纯 ASCII/)
})

test('.js 语法错误导致 esm-syntax-and-import-smoke 失败', { skip: SKIP }, async () => {
  const result = await verifyFiles(validFiles({ 'helper.js': 'export function broken( {\n' }))
  assert.equal(result.ok, false)
  const check = checkByName(result, 'esm-syntax-and-import-smoke')
  assert.equal(check.ok, false)
  assert.match(check.detail, /helper\.js/)
  assert.match(check.detail, /node --check/)
})

test('index.js 缺少 apply 导出导致隔离 import 冒烟失败', { skip: SKIP }, async () => {
  const files = validFiles({
    'index.js': "export const name = 'dsh-notification'\nexport const inject = ['webServer', 'connection']\n",
  })
  const result = await verifyFiles(files)
  assert.equal(result.ok, false)
  const check = checkByName(result, 'esm-syntax-and-import-smoke')
  assert.equal(check.ok, false)
  assert.match(check.detail, /apply/)
})

test('skipImportSmoke=true 时跳过语法与导入冒烟', { skip: SKIP }, async () => {
  const files = validFiles({
    'helper.js': 'export function broken( {\n',
    'index.js': "export const name = 'dsh-notification'\n",
  })
  const result = await verifyFiles(files, { skipImportSmoke: true })
  assert.equal(result.ok, true, result.errors.join('\n'))
  const check = checkByName(result, 'esm-syntax-and-import-smoke')
  assert.equal(check.ok, true)
  assert.match(check.detail, /skipImportSmoke/)
})

test('失败时也清理临时解包目录与临时状态目录', { skip: SKIP }, async () => {
  const before = listVerifyTemps()
  const failing = await verifyFiles(validFiles({ 'package.json': withPkg({ os: ['win32'] }) }))
  assert.equal(failing.ok, false)
  assert.deepEqual(listVerifyTemps(), before, '失败路径遗留了临时目录')

  const passing = await verifyFiles(validFiles())
  assert.equal(passing.ok, true, passing.errors.join('\n'))
  assert.deepEqual(listVerifyTemps(), before, '成功路径遗留了临时目录')
})

test('CLI: --help 退出 0，--tgz --json 输出可解析 JSON，坏包退出 1', { skip: SKIP }, async () => {
  const help = spawnSync(process.execPath, [TOOL_PATH, '--help'], { encoding: 'utf8' })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /--tgz/)
  assert.match(help.stdout, /--build/)

  const root = mkdtempSync(path.join(tmpdir(), 'dsh-verify-test-'))
  try {
    const files = validFiles()
    const tgzPath = packTarball(root, files)
    const manifestPath = path.join(root, 'publish-manifest.json')
    writeFileSync(manifestPath, JSON.stringify({
      name: RELEASE_NAME,
      version: '0.7.1',
      files: ['package.json', 'index.js', 'helper.js', 'client.js', 'i18n.js', 'i18n-packs.js', 'cordis.patch.yml', 'README.md', 'LICENSE', 'assets/**', 'ascii.ps1', 'chinese.ps1'],
    }))
    const good = spawnSync(process.execPath, [TOOL_PATH, '--tgz', tgzPath, '--manifest', manifestPath, '--json', '--skip-import-smoke'], { encoding: 'utf8' })
    assert.equal(good.status, 0, good.stderr)
    const parsed = JSON.parse(good.stdout)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.meta.name, RELEASE_NAME)
    assert.ok(Array.isArray(parsed.checks))
    assert.equal(parsed.checks.length, CHECK_NAMES.length)

    const badTgz = packTarball(path.join(root, 'bad'), validFiles({ 'package.json': withPkg({ os: ['win32'] }) }))
    const bad = spawnSync(process.execPath, [TOOL_PATH, '--tgz', badTgz, '--manifest', manifestPath, '--json', '--skip-import-smoke'], { encoding: 'utf8' })
    assert.equal(bad.status, 1)
    const badParsed = JSON.parse(bad.stdout)
    assert.equal(badParsed.ok, false)
    assert.ok(badParsed.errors.length > 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// ════════════════════════════════════════════════════════════════════════
// 0.7.3 Wave 3 永久反回归门禁：正/负 fixture 动态故障注入
// ════════════════════════════════════════════════════════════════════════

const PLUGIN_SRC = path.resolve(HERE, '..')

function mutateFile(dir, name, mutate) {
  const p = path.join(dir, name)
  const before = readFileSync(p, 'utf8')
  const after = mutate(before)
  assert.notEqual(after, before, `故障注入未命中 ${name}`)
  writeFileSync(p, after)
}

function makePrivacyFixture(mutator) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-gate-privacy-'))
  for (const name of ['i18n.js', 'i18n-packs.js', 'webhook-contract.js', 'channel.js', 'state-store.js', 'health.js']) {
    cpSync(path.join(PLUGIN_SRC, name), path.join(dir, name))
  }
  if (mutator) mutator(dir)
  return dir
}

function cleanDocsFixture() {
  return {
    expectedVersion: '0.7.2',
    securitySource: [
      '# Security Policy',
      '- **Zero external network calls by default.** No outbound HTTP requests unless you opt in to the optional Webhook.',
      '- **默认零外部联网。** 仅在用户手动启用 Webhook 时才会向外发送（默认关闭）。',
    ].join('\n'),
    templateSources: {
      'bug_report.yml': [
        'name: Bug report',
        'body:',
        '  - type: input',
        '    id: os-version',
        '    attributes:',
        '      label: OS / Platform and version',
        '      description: Windows 11 build 22631, macOS 14, or Ubuntu 24.04 (cross-platform operating system).',
        '    validations:',
        '      required: true',
      ].join('\n'),
      'feature_request.yml': [
        'name: Feature request',
        'body:',
        '  - type: markdown',
        '    attributes:',
        '      value: |',
        '        This plugin is cross-platform (Windows, macOS, Linux) and makes zero external network calls by default unless you opt in to the Webhook.',
      ].join('\n'),
    },
    readmes: {
      'README.public.md': ['# README', 'dsh-notification-focus@0.7.2', ''].join(String.fromCharCode(10)),
      'docs-public/README.ja.md': 'dsh-notification-focus@0.7.2\n',
      'docs-public/README.ko.md': 'dsh-notification-focus@0.7.2\n',
      'docs-public/README.ru.md': 'dsh-notification-focus@0.7.2\n',
      'docs-public/README.zh-TW.md': 'dsh-notification-focus@0.7.2\n',
    },
  }
}

test('verify-tarball 集成：i18n 缺键 -> i18n-symmetry 失败；20 个 token -> client-css-redlines 失败', { skip: SKIP }, async (t) => {
  await t.test('i18n-symmetry', async () => {
    const brokenClient = CLIENT_VALID_SOURCE.replace(", 'ui.count': '{n} 条'", '')
    const result = await verifyFiles(validFiles({ 'client.js': brokenClient }))
    assert.equal(result.ok, false)
    const check = checkByName(result, 'i18n-symmetry')
    assert.equal(check.ok, false)
    assert.match(check.detail, /ui\.count|缺少键/)
  })
  await t.test('client-css-redlines', async () => {
    const brokenClient = CLIENT_VALID_SOURCE + "\nconst rogue = 'var(--dsw-alias-rogue-extra)'\n"
    const result = await verifyFiles(validFiles({ 'client.js': brokenClient }))
    assert.equal(result.ok, false)
    const check = checkByName(result, 'client-css-redlines')
    assert.equal(check.ok, false)
    assert.match(check.detail, /--dsw-alias-rogue-extra/)
  })
})

test('Gate 1 checkI18nSymmetry：干净 fixture PASS；缺键/缺语言/占位符不一致 FAIL', { skip: SKIP_GATES }, async (t) => {
  const clean = checkI18nSymmetry({
    clientSource: CLIENT_VALID_SOURCE,
    i18nSource: HOST_I18N_FIXTURE,
    packsSource: HOST_PACKS_FIXTURE,
  })
  assert.equal(clean.ok, true, clean.errors.join('\n'))
  assert.equal(clean.stats.clientLocales, 6)
  assert.equal(clean.stats.hostLocales, 6)
  assert.ok(Array.isArray(VALID_DSW_TOKENS) && VALID_DSW_TOKENS.length === 19)

  await t.test('client 缺键', () => {
    const missingKey = CLIENT_VALID_SOURCE.replace(", 'ui.count': '{n} 条'", '')
    const res = checkI18nSymmetry({ clientSource: missingKey, i18nSource: HOST_I18N_FIXTURE, packsSource: HOST_PACKS_FIXTURE })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /缺少键.*ui\.count/.test(e)), res.errors.join('\n'))
  })
  await t.test('client 缺语言 ko', () => {
    const missingLocale = CLIENT_VALID_SOURCE.replace(/^\s*ko:.*\r?\n/m, '')
    const res = checkI18nSymmetry({ clientSource: missingLocale, i18nSource: HOST_I18N_FIXTURE, packsSource: HOST_PACKS_FIXTURE })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /缺少语言\s+ko/.test(e)), res.errors.join('\n'))
  })
  await t.test('client 占位符不一致', () => {
    const badPlaceholder = CLIENT_VALID_SOURCE.replace("'ui.count': '{n} 条'", "'ui.count': '{m} 条'")
    const res = checkI18nSymmetry({ clientSource: badPlaceholder, i18nSource: HOST_I18N_FIXTURE, packsSource: HOST_PACKS_FIXTURE })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /占位符不一致/.test(e)), res.errors.join('\n'))
  })
  await t.test('Host 词包缺键', () => {
    const badPacks = HOST_PACKS_FIXTURE.replace(", 'host.count': '{n} 件'", '')
    const res = checkI18nSymmetry({ clientSource: CLIENT_VALID_SOURCE, i18nSource: HOST_I18N_FIXTURE, packsSource: badPacks })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /Host STRINGS\[ja\] 缺少键 host\.count/.test(e)), res.errors.join('\n'))
  })
  await t.test('Host PACKS 与 STRINGS 值不一致', () => {
    const driftingI18n = HOST_I18N_FIXTURE.replace(
      'Object.assign(STRINGS_BASE, PACKS)',
      "Object.assign(STRINGS_BASE, PACKS)\nSTRINGS_BASE['zh-Hant'] = { ...PACKS['zh-Hant'], 'host.hi': '漂移值' }",
    )
    const res = checkI18nSymmetry({ clientSource: CLIENT_VALID_SOURCE, i18nSource: driftingI18n, packsSource: HOST_PACKS_FIXTURE })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /PACKS\[zh-Hant\].*host\.hi.*STRINGS\[zh-Hant\].*不一致/.test(e)), res.errors.join('\n'))
  })
})

test('Gate 2 checkClientCssRedlines：干净 fixture PASS；未知 token/字重 600/内联 fontWeight/h(select) FAIL', { skip: SKIP_GATES }, async (t) => {
  const clean = checkClientCssRedlines({ clientSource: CLIENT_VALID_SOURCE })
  assert.equal(clean.ok, true, clean.errors.join('\n'))
  assert.equal(clean.usedTokens.length, 19)

  await t.test('第 20 个 --dsw-* token', () => {
    const src = CLIENT_VALID_SOURCE + "\nconst bad = 'var(--dsw-alias-rogue-extra)'\n"
    const res = checkClientCssRedlines({ clientSource: src })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /未知.*--dsw-alias-rogue-extra/.test(e)), res.errors.join('\n'))
  })
  await t.test('白名单僵尸 token（radius-md 未使用）', () => {
    const src = CLIENT_VALID_SOURCE.replaceAll('--dsw-radius-md', '--dsw-alias-bg-base')
    const res = checkClientCssRedlines({ clientSource: src })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /僵尸 token: --dsw-radius-md/.test(e)), res.errors.join('\n'))
  })
  await t.test('font-weight: 600', () => {
    const src = CLIENT_VALID_SOURCE.replace('.dshnotify-x{font-weight:400}', '.dshnotify-x{font-weight:600}')
    const res = checkClientCssRedlines({ clientSource: src })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /非法 font-weight: 600/.test(e)), res.errors.join('\n'))
  })
  await t.test("内联 fontWeight: '700'", () => {
    const src = CLIENT_VALID_SOURCE + "\nconst badStyle = { fontWeight: '700' }\n"
    const res = checkClientCssRedlines({ clientSource: src })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /非法内联 fontWeight: 700/.test(e)), res.errors.join('\n'))
  })
  await t.test("原生 h('select', ...)", () => {
    const src = CLIENT_VALID_SOURCE + "\nconst badSelect = h('select', {})\n"
    const res = checkClientCssRedlines({ clientSource: src })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /原生/.test(e) && /select/.test(e)), res.errors.join('\n'))
  })
})

test('Gate 3 checkPrivacyContracts：干净仓库 PASS；dummy secret/header/template/POSIX 路径泄漏 FAIL', { skip: SKIP_GATES }, async (t) => {
  const cleanRepo = await checkPrivacyContracts({ pluginDir: PLUGIN_SRC })
  assert.equal(cleanRepo.ok, true, cleanRepo.errors.join('\n'))

  const leakCases = [
    ['exportConfigSnapshot 泄露 webhookSecret', (dir) => mutateFile(dir, 'state-store.js', (s) => s.replace(/^[ \t]*delete settings\.webhookSecret\r?\n/m, ''))],
    ['exportConfigSnapshot 泄露 webhookCustomHeaders', (dir) => mutateFile(dir, 'state-store.js', (s) => s.replace(/^[ \t]*delete settings\.webhookCustomHeaders\r?\n/m, ''))],
    ['exportConfigSnapshot 泄露 webhookCustomTemplate', (dir) => mutateFile(dir, 'state-store.js', (s) => s.replace(/^[ \t]*delete settings\.webhookCustomTemplate\r?\n/m, ''))],
    ['parseImportedConfig 泄露 webhookSecret', (dir) => mutateFile(dir, 'state-store.js', (s) => s.replace(/^[ \t]*delete clean\.webhookSecret\r?\n/m, ''))],
    ['health.js errorTail 未脱敏（POSIX/Windows 路径泄漏）', (dir) => mutateFile(dir, 'health.js', (s) => s.replace("scrubDiagnosticText(tailParts.join(' ')).slice(0, 400)", "tailParts.join(' ').slice(0, 400)"))],
  ]
  for (const [label, mutator] of leakCases) {
    await t.test(label, async () => {
      const dir = makePrivacyFixture(mutator)
      try {
        const res = await checkPrivacyContracts({ pluginDir: dir })
        assert.equal(res.ok, false, `${label} 应被门禁拦下`)
        const joined = res.errors.join('\n')
        if (/webhookSecret|webhookCustomHeaders|webhookCustomTemplate/.test(label)) {
          assert.match(joined, /webhookSecret|webhookCustomHeaders|webhookCustomTemplate/)
        } else {
          assert.match(joined, /errorTail|Alice|alice/)
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})

test('Gate 4 checkDocsTruthfulness：干净 fixture PASS；无资格联网声明/Windows-only/版本钉回归 FAIL', { skip: SKIP_GATES }, async (t) => {
  const clean = await checkDocsTruthfulness(cleanDocsFixture())
  assert.equal(clean.ok, true, clean.errors.join('\n'))

  await t.test('SECURITY.md 无资格 "Zero network calls"', async () => {
    const fixture = cleanDocsFixture()
    fixture.securitySource = '# Security\n- **Zero network calls.** There are no outbound HTTP requests.\n'
    const res = await checkDocsTruthfulness(fixture)
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /SECURITY\.md.*zero network calls/.test(e)), res.errors.join('\n'))
  })
  await t.test('SECURITY.md 无资格「零外网请求」', async () => {
    const fixture = cleanDocsFixture()
    fixture.securitySource = '# 安全\n- **零外网请求。** 本地插件不发请求。\n'
    const res = await checkDocsTruthfulness(fixture)
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /SECURITY\.md.*零外网请求/.test(e)), res.errors.join('\n'))
  })
  await t.test('ISSUE_TEMPLATE intentionally Windows-only', async () => {
    const fixture = cleanDocsFixture()
    fixture.templateSources['feature_request.yml'] += '\nThis plugin is intentionally Windows-only.\n'
    const res = await checkDocsTruthfulness(fixture)
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /feature_request\.yml.*Windows-only/.test(e)), res.errors.join('\n'))
  })
  await t.test('ISSUE_TEMPLATE 必填 Windows 构建号且无跨平台 OS 说明', async () => {
    const fixture = cleanDocsFixture()
    fixture.templateSources['bug_report.yml'] = [
      'name: Bug report',
      'body:',
      '  - type: input',
      '    id: windows-build',
      '    attributes:',
      '      label: Windows version and build',
      '      description: Windows 10 or 11 plus build number from winver',
      '    validations:',
      '      required: true',
    ].join('\n')
    const res = await checkDocsTruthfulness(fixture)
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /bug_report\.yml.*Windows-only/.test(e)), res.errors.join('\n'))
  })
  await t.test('README 版本钉回归 0.7.1', async () => {
    const fixture = cleanDocsFixture()
    fixture.readmes['docs-public/README.ja.md'] = 'dsh-notification-focus@0.7.1\n'
    const res = await checkDocsTruthfulness(fixture)
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /README\.ja\.md.*0\.7\.1.*不一致/.test(e)), res.errors.join('\n'))
  })
})

// ════════════════════════════════════════════════════════════════════════
// 0.7.4 发布元数据门禁（M1 / M2 / M3 / M6 / M8）与分类器回归
// ════════════════════════════════════════════════════════════════════════

test('M1 checkCapabilityClaims：越界三端审批声明 FAIL，Windows/Linux in-toast 表述 PASS', { skip: SKIP_GATES }, async (t) => {
  const base = {
    pluginDir: PLUGIN_SRC,
    expectedVersion: '0.7.4',
    publishManifestSource: JSON.stringify({ name: RELEASE_NAME, version: '0.7.4', description: 'opt-in Windows/Linux in-toast approval actions' }),
    changelogSource: '## [0.7.4]\n- opt-in Windows/Linux in-toast approval actions\n',
    listingSource: 'url: https://github.com/chaot363/dsh-notification-focus\nversion 0.7.4 Windows/Linux approval actions\n',
  }
  const clean = await checkCapabilityClaims(base)
  assert.equal(clean.ok, true, clean.errors.join('\n'))

  const badCases = [
    ['publish manifest', { publishManifestSource: JSON.stringify({ description: 'opt-in Windows/macOS/Linux approval actions' }) }],
    ['changelog', { changelogSource: '## [0.7.4]\n- opt-in Windows/macOS/Linux approval actions\n' }],
    ['listing', { listingSource: 'url: https://github.com/chaot363/dsh-notification-focus\n0.7.4 opt-in Windows/macOS/Linux approval actions\n' }],
    ['macOS approval actions alone', { changelogSource: '## [0.7.4]\n- macOS approval actions\n' }],
  ]
  for (const [label, patch] of badCases) {
    await t.test(label, async () => {
      const res = await checkCapabilityClaims({ ...base, ...patch })
      assert.equal(res.ok, false, `${label} 应被 M1 拦下`)
      assert.ok(res.errors.length > 0)
    })
  }
})

test('M2 checkIssueTemplatePins：必填 plugin-version 版本钉必须等于 manifest.version', { skip: SKIP_GATES }, async (t) => {
  const template = (pin) => ({
    'bug_report.yml': [
      'name: Bug report',
      'body:',
      '  - type: input',
      '    id: plugin-version',
      '    attributes:',
      `      description: Exact version. Current release pin is \`${pin}\`.`,
      `      placeholder: "dsh-notification-focus@${pin}"`,
      '    validations:',
      '      required: true',
    ].join('\n'),
  })
  const clean = await checkIssueTemplatePins({ pluginDir: PLUGIN_SRC, expectedVersion: '0.7.4', templateSources: template('0.7.4') })
  assert.equal(clean.ok, true, clean.errors.join('\n'))

  const stale = await checkIssueTemplatePins({ pluginDir: PLUGIN_SRC, expectedVersion: '0.7.4', templateSources: template('0.7.3') })
  assert.equal(stale.ok, false)
  assert.ok(stale.errors.some((e) => /0\.7\.3.*0\.7\.4.*不一致/.test(e)), stale.errors.join('\n'))

  await t.test('可选版本示例字段（非必填 plugin-version）不误伤', async () => {
    const res = await checkIssueTemplatePins({
      pluginDir: PLUGIN_SRC,
      expectedVersion: '0.7.4',
      templateSources: {
        ...template('0.7.4'),
        'feature_request.yml': [
          'name: Feature request',
          'body:',
          '  - type: input',
          '    id: versions',
          '    attributes:',
          '      placeholder: "dsh-notification-focus@0.7.2 / DSH 0.4.0"',
          '    validations:',
          '      required: false',
        ].join('\n'),
      },
    })
    assert.equal(res.ok, true, res.errors.join('\n'))
  })
})

test('M3 checkMarketplaceListing：存在/版本/公开仓 URL/M1/隐私密钥检查', { skip: SKIP_GATES }, async (t) => {
  const base = {
    pluginDir: PLUGIN_SRC,
    expectedVersion: '0.7.4',
    listingSource: [
      'url: https://github.com/chaot363/dsh-notification-focus',
      'description:',
      '  en: 0.7.4 has opt-in Windows/Linux in-toast approval actions.',
    ].join('\n'),
  }
  const clean = await checkMarketplaceListing(base)
  assert.equal(clean.ok, true, clean.errors.join('\n'))

  const badCases = [
    ['缺少版本号', { listingSource: base.listingSource.replace('0.7.4', '0.7.3') }, /未包含当前版本号/],
    ['私有仓 URL', { listingSource: base.listingSource.replace('URL_PLACEHOLDER', '').replace('dsh-notification-focus', 'DSH-Notification') }, /url=/],
    ['越界能力声明', { listingSource: base.listingSource + '\nWindows/macOS/Linux approval actions\n' }, /越界能力声明/],
    ['隐私泄露', { listingSource: base.listingSource + '\nmail: someone' + '@' + 'qq.com\n' }, /私有邮箱|@qq\.com/],
    ['引用私有仓', { listingSource: base.listingSource + '\nhttps://github.com/chaot363/DSH-Notification\n' }, /私有仓/],
  ]
  for (const [label, patch, re] of badCases) {
    await t.test(label, async () => {
      const res = await checkMarketplaceListing({ ...base, ...patch })
      assert.equal(res.ok, false, `${label} 应被 M3 拦下`)
      assert.ok(res.errors.some((e) => re.test(e)), res.errors.join('\n'))
    })
  }
  await t.test('文件不存在', async () => {
    const res = await checkMarketplaceListing({
      pluginDir: PLUGIN_SRC,
      expectedVersion: '0.7.4',
      listingPath: path.join(tmpdir(), 'dsh-no-such-listing-0.7.4.yml'),
    })
    assert.equal(res.ok, false)
    assert.ok(res.errors.some((e) => /缺少市场条目/.test(e)))
  })
})

test('M6 checkChangelog：必须含 ## [<ver>] 标题段', { skip: SKIP_GATES }, async () => {
  const okRes = await checkChangelog({ pluginDir: PLUGIN_SRC, expectedVersion: '0.7.4', changelogSource: '## [0.7.4] - 2026-12-27\n- x\n' })
  assert.equal(okRes.ok, true, okRes.errors.join('\n'))
  const badRes = await checkChangelog({ pluginDir: PLUGIN_SRC, expectedVersion: '0.7.4', changelogSource: '## [0.7.3] - 2026-12-27\n- x\n' })
  assert.equal(badRes.ok, false)
  assert.ok(badRes.errors.some((e) => /## \[0\.7\.4\]/.test(e)))
})

test('M8 checkScreenshotsManifest：数组、≤8、无 ..、存在且为 PNG', { skip: SKIP_GATES }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-shots-test-'))
  try {
    mkdirSync(path.join(dir, 'assets', 'screenshots'), { recursive: true })
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')])
    writeFileSync(path.join(dir, 'assets', 'screenshots', '01.png'), png)
    writeFileSync(path.join(dir, 'assets', 'screenshots', 'not.png'), 'not-a-png')

    const okRes = await checkScreenshotsManifest({ pluginDir: PLUGIN_SRC, docsPublicDir: dir, screenshotsSource: JSON.stringify(['assets/screenshots/01.png']) })
    assert.equal(okRes.ok, true, okRes.errors.join('\n'))
    assert.equal(okRes.count, 1)

    const badCases = [
      ['不是数组', JSON.stringify({ a: 1 }), /必须是数组/],
      ['空数组', JSON.stringify([]), /不能为空数组/],
      ['超过 8 条', JSON.stringify(Array.from({ length: 9 }, () => 'assets/screenshots/01.png')), /超过上限 8/],
      ['含 .. 越界', JSON.stringify(['../package.json']), /\.\./],
      ['文件不存在', JSON.stringify(['assets/screenshots/missing.png']), /文件不存在/],
      ['不是 PNG', JSON.stringify(['assets/screenshots/not.png']), /不是 PNG/],
    ]
    for (const [label, source, re] of badCases) {
      await t.test(label, async () => {
        const res = await checkScreenshotsManifest({ pluginDir: PLUGIN_SRC, docsPublicDir: dir, screenshotsSource: source })
        assert.equal(res.ok, false, `${label} 应被 M8 拦下`)
        assert.ok(res.errors.some((e) => re.test(e)), res.errors.join('\n'))
      })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tools/test-classify.mjs：纯客户端 mod.apply 不再被判为 win32-only；Host apply 且未声明跨平台仍跳过', { skip: SKIP_CLASSIFIER }, () => {
  // 用拼接构造夹具，避免本测试文件自身被分类器识别成 Host apply / PowerShell 测试。
  const APPLY = 'mod' + '.app' + 'ly({ ctx: {} })'
  const pureClient = [
    "import { resolve } from 'node:path'",
    'const mod = await import(resolve(here, "..", "client.js"))',
    APPLY,
  ].join('\n')
  const clientCls = classifyTestSource(pureClient)
  assert.equal(clientCls.hostApply, false)
  assert.equal(clientCls.requiresWindows, false)
  assert.equal(clientCls.heavy, false)

  const IDX_SPEC = '..' + '/' + 'index' + '.js'
  const hostApply = [
    `const mod = await import('${IDX_SPEC}')`,
    APPLY,
  ].join('\n')
  const hostCls = classifyTestSource(hostApply)
  assert.equal(hostCls.hostApply, true)
  assert.equal(hostCls.requiresWindows, true)
  assert.equal(hostCls.heavy, true)

  const crossHost = hostApply + "\n// DSH_NOTIFICATION_CHANNEL=linux-freedesktop\n"
  const crossCls = classifyTestSource(crossHost)
  assert.equal(crossCls.hostApply, true)
  assert.equal(crossCls.requiresWindows, false)

  const spawnPs = "const r = spawnSync('power" + "shell.exe', ['-NoProfile'])\n"
  assert.equal(classifyTestSource(spawnPs).requiresWindows, true)
})
