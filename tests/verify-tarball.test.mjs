// origin: lead/deepseek-v4.1-flash | 2026-12-26T17:24:00+08:00 | tools/verify-tarball.mjs 单测：合成 tarball 覆盖清单/改写/隐私/BOM/语法/导入冒烟与临时目录清理
//
// 说明：本文件会被 tools/sync-public.mjs 镜像进公开仓（tests/ 下），而公开仓不含 tools/verify-tarball.mjs，
// 因此先检查工具文件是否存在，不存在时所有用例优雅跳过（{ skip }）。文件本身不写任何真实私有路径/token 字面量，
// 测试替身全部运行时拼接，避免公开镜像隐私扫描误报。

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TOOL_PATH = path.resolve(HERE, '../../../tools/verify-tarball.mjs')
const hasTool = existsSync(TOOL_PATH)
const SKIP = hasTool ? false : 'tools/verify-tarball.mjs 不存在（公开镜像环境），跳过'

const { verifyTarball } = hasTool ? await import(pathToFileURL(TOOL_PATH).href) : {}

const CHECK_NAMES = [
  'tarball-exists-and-extract',
  'manifest-contract',
  'files-completeness',
  'package-name-rewrite',
  'privacy-secret-scan',
  'ps1-bom-contract',
  'esm-syntax-and-import-smoke',
]

const RELEASE_NAME = 'dsh-notification-focus'
const LOCAL_ID = '@local/dsh-notification'
const CHINESE_PS1 = '\uFEFF' + '写-输出 "你好，世界"\n'
const ASCII_PS1 = 'Write-Output "hello"\n'

function validFiles(overrides = {}) {
  const pkg = {
    name: RELEASE_NAME,
    version: '0.7.1',
    type: 'module',
    engines: { node: '>=20', dsh: '>=0.3.0-rc.1' },
    exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
    dsh: { client: { platform: 'web', immediately: true, inject: [] } },
  }
  const base = {
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'index.js': "export const name = 'dsh-notification'\nexport function apply() { return { ok: true } }\nexport const inject = ['webServer', 'connection']\n",
    'helper.js': 'export function helper() { return 42 }\n',
    'client.js': "export const id = 'dsh-notification-focus'\nconsole.log(id)\n",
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

test('有效合成 tarball 通过全部 7 项检查（清单/改写/隐私/BOM/语法/导入冒烟）', { skip: SKIP }, async () => {
  const files = validFiles()
  const filesList = [
    'package.json', 'index.js', 'helper.js', 'client.js', 'cordis.patch.yml', 'README.md', 'LICENSE',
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
      files: ['package.json', 'index.js', 'helper.js', 'client.js', 'cordis.patch.yml', 'README.md', 'LICENSE', 'assets/**', 'ascii.ps1', 'chinese.ps1'],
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
