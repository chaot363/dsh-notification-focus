// Tests for WS-C P0 tooling: dynamic package names in client tests, sync-public staging & leak scan, and release-check gate.
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(here, '..')
const REPO_ROOT = path.resolve(PLUGIN_DIR, '..', '..')
const SYNC_PUBLIC = path.join(REPO_ROOT, 'tools', 'sync-public.mjs')
const RELEASE_CHECK = path.join(REPO_ROOT, 'tools', 'release-check.mjs')
const TEST_RUNNER = path.join(REPO_ROOT, 'tools', 'test.mjs')
const CI_WORKFLOW_CANDIDATES = [
  path.join(PLUGIN_DIR, 'docs-public', '.github', 'workflows', 'ci.yml'),
  path.join(PLUGIN_DIR, '.github', 'workflows', 'ci.yml'),
]

function readCiWorkflow() {
  for (const candidate of CI_WORKFLOW_CANDIDATES) {
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8')
  }
  return null
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function listRelFiles(dir, base = '') {
  const out = []
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${ent.name}` : ent.name
    if (ent.isDirectory()) out.push(...listRelFiles(path.join(dir, ent.name), rel))
    else out.push(rel)
  }
  return out
}

function makeTempDir(prefix) {
  return mkdtempSync(path.join(os.tmpdir(), prefix))
}

function runNode(script, args = [], extraEnv = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, DSH_NOTIFICATION_NO_TOAST: '1', ...extraEnv },
  })
}

test('client tests read package name dynamically instead of hardcoding @local/dsh-notification', () => {
  for (const filename of ['client-reload.test.mjs', 'settings-render.test.mjs', 'p0p1-client-ux.test.mjs']) {
    const src = readFileSync(path.join(here, filename), 'utf8')
    const code = stripJsComments(src)
    assert.equal(
      code.includes('@local/dsh-notification'),
      false,
      `${filename} must not hardcode @local/dsh-notification in executable code`,
    )
    assert.match(src, /package\.json/, `${filename} must read package.json dynamically`)
  }
})

test('tools/sync-public.mjs never invokes git commit or git push', (t) => {
  if (!existsSync(SYNC_PUBLIC)) { t.skip('private repo tools/ not present in public mirror'); return }
  const src = stripJsComments(readFileSync(SYNC_PUBLIC, 'utf8'))
  assert.doesNotMatch(src, /['"]commit['"]/, 'sync-public.mjs must never run git commit')
  assert.doesNotMatch(src, /['"]push['"]/, 'sync-public.mjs must never run git push')
})

test('tools/sync-public.mjs --dry-run succeeds cleanly', (t) => {
  if (!existsSync(SYNC_PUBLIC)) { t.skip('private repo tools/ not present in public mirror'); return }
  const res = runNode(SYNC_PUBLIC, ['--dry-run'])
  assert.equal(res.status, 0, `expected exit 0, got ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`)
  assert.match(res.stdout, /隐私扫描：通过/)
  assert.match(res.stdout, /成功/)
})

test('tools/sync-public.mjs stages public mirror, mirrors docs-public if present, and staged client tests pass unmodified', (t) => {
  if (!existsSync(SYNC_PUBLIC)) { t.skip('private repo tools/ not present in public mirror'); return }
  const stageDir = makeTempDir('dsh-p0-tooling-stage-')
  try {
    const res = runNode(SYNC_PUBLIC, ['--target', stageDir])
    assert.equal(res.status, 0, `sync-public failed:\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`)

    const pkg = JSON.parse(readFileSync(path.join(stageDir, 'package.json'), 'utf8'))
    assert.equal(pkg.name, 'dsh-notification-focus')
    assert.equal(pkg._origin, undefined, 'staged package.json must strip _origin')

    const client = readFileSync(path.join(stageDir, 'client.js'), 'utf8')
    assert.equal(client.includes('@local/dsh-notification'), false, 'staged client.js must have no @local/dsh-notification')
    assert.ok(client.includes("'dsh-notification-focus'"), 'staged client.js must register dsh-notification-focus')

    const cordis = readFileSync(path.join(stageDir, 'cordis.patch.yml'), 'utf8')
    assert.equal(cordis.includes('@local/dsh-notification'), false, 'staged cordis.patch.yml must have no @local/dsh-notification')
    assert.ok(cordis.includes('dsh-notification-focus'), 'staged cordis.patch.yml must reference dsh-notification-focus')

    for (const rel of ['README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'assets/icon.ico', 'tests/client-reload.test.mjs', 'tests/settings-render.test.mjs']) {
      assert.equal(existsSync(path.join(stageDir, rel)), true, `missing staged file: ${rel}`)
    }

    const docsPublicDir = path.join(PLUGIN_DIR, 'docs-public')
    if (existsSync(docsPublicDir)) {
      const expectedDocs = listRelFiles(docsPublicDir)
      for (const rel of expectedDocs) {
        assert.equal(existsSync(path.join(stageDir, rel)), true, `docs-public file not mirrored flat into stage root: ${rel}`)
      }
      const ciWorkflowSource = path.join(docsPublicDir, '.github', 'workflows', 'ci.yml')
      if (existsSync(ciWorkflowSource)) {
        assert.equal(
          existsSync(path.join(stageDir, '.github', 'workflows', 'ci.yml')),
          true,
          'hidden docs-public/.github directory must be mirrored flat into stage root',
        )
      }
    }

    const testRes = spawnSync(
      process.execPath,
      [
        '--test',
        path.join(stageDir, 'tests', 'client-reload.test.mjs'),
        path.join(stageDir, 'tests', 'settings-render.test.mjs'),
        path.join(stageDir, 'tests', 'p0p1-client-ux.test.mjs'),
      ],
      {
        cwd: stageDir,
        encoding: 'utf8',
        env: { ...process.env, DSH_NOTIFICATION_NO_TOAST: '1' },
      },
    )
    assert.equal(
      testRes.status,
      0,
      `staged client-reload & settings-render tests failed:\nstdout:\n${testRes.stdout}\nstderr:\n${testRes.stderr}`,
    )
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
})

test('tools/sync-public.mjs catches synthetic secret leaks and skips .git directory', (t) => {
  if (!existsSync(SYNC_PUBLIC)) { t.skip('private repo tools/ not present in public mirror'); return }
  const fakeToken = 'npm_' + 'A'.repeat(24)
  const fakePat = 'github_pat_' + '11AAAA_bbbbBBBBccccCCCC'
  const fakeBackslashPath = 'D:' + '\\' + 'Work' + '\\' + 'secret.txt'
  const fakeForwardPath = 'c:' + '/users/' + 'lenovo' + '/secret.txt'
  const fakeEmail = 'user' + '@' + 'qq' + '.com'
  const cases = [
    { name: 'private-path-backslash', content: `path=${fakeBackslashPath}\n`, expect: /私有路径/ },
    { name: 'private-path-forward', content: `path=${fakeForwardPath}\n`, expect: /私有路径/ },
    { name: 'private-email', content: `contact=${fakeEmail}\n`, expect: /私有邮箱/ },
    { name: 'npm-token', content: `token=${fakeToken}\n`, expect: /token 口令/ },
    { name: 'github-pat', content: `token=${fakePat}\n`, expect: /token 口令/ },
  ]
  for (const tc of cases) {
    const stageDir = makeTempDir(`dsh-p0-leak-${tc.name}-`)
    try {
      // Put a synthetic leak file in the target dir so sync-public scans it end-to-end.
      writeFileSync(path.join(stageDir, 'synthetic-leak.txt'), tc.content, 'utf8')
      const res = runNode(SYNC_PUBLIC, ['--target', stageDir])
      assert.equal(res.status, 1, `${tc.name}: expected exit 1, got ${res.status}`)
      assert.match(res.stderr, /synthetic-leak\.txt/, `${tc.name}: expected offending filename in stderr`)
      assert.match(res.stderr, tc.expect, `${tc.name}: expected pattern label in stderr`)
    } finally {
      rmSync(stageDir, { recursive: true, force: true })
    }
  }

  // Ensure .git/ is ignored by secret scan.
  const gitTarget = makeTempDir('dsh-p0-skip-git-')
  try {
    mkdirSync(path.join(gitTarget, '.git'), { recursive: true })
    writeFileSync(path.join(gitTarget, '.git', 'fake-obj'), `path=${fakeBackslashPath}\n`, 'utf8')
    const res = runNode(SYNC_PUBLIC, ['--target', gitTarget])
    assert.equal(res.status, 0, `.git contents must not trigger secret scan:\nstderr:\n${res.stderr}`)
  } finally {
    rmSync(gitTarget, { recursive: true, force: true })
  }
})

test('tools/release-check.mjs passes on the current repository', (t) => {
  if (!existsSync(RELEASE_CHECK)) { t.skip('private repo tools/ not present in public mirror'); return }
  const res = runNode(RELEASE_CHECK, ['--warn-docs'])
  assert.equal(res.status, 0, `expected exit 0, got ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`)
  assert.match(res.stdout, /版本一致：/)
  assert.match(res.stdout, /engines\.dsh = >=0\.3\.0-rc\.1/)
  assert.match(res.stdout, /files 清单全部存在/)
  assert.match(res.stdout, /通过/)
})

test('3-platform GitHub Actions CI workflow covers Windows, Linux and macOS matrix', () => {
  const yaml = readCiWorkflow()
  assert.notEqual(yaml, null, 'docs-public/.github/workflows/ci.yml (or staged .github/workflows/ci.yml) must exist')
  assert.match(yaml, /^name:\s*CI\b/m)
  assert.match(yaml, /^\s{2}push:/m)
  assert.match(yaml, /^\s{2}pull_request:/m)
  assert.match(yaml, /^\s{2}workflow_dispatch:/m)
  assert.match(yaml, /permissions:\s*\n\s+contents:\s*read/)
  assert.match(yaml, /fail-fast:\s*false/)
  for (const [os, node] of [
    ['windows-latest', '20'],
    ['windows-latest', '22'],
    ['windows-latest', '24'],
    ['ubuntu-latest', '22'],
    ['ubuntu-latest', '24'],
    ['macos-latest', '22'],
    ['macos-latest', '24'],
  ]) {
    const re = new RegExp(`- os:\\s*${os}\\s*\\n\\s+node:\\s*'?${node}'?`)
    assert.match(yaml, re, `matrix must include ${os} with Node ${node}`)
  }
  assert.match(yaml, /actions\/checkout@v4/)
  assert.match(yaml, /actions\/setup-node@v4/)
  assert.match(yaml, /node-version:\s*\$\{\{\s*matrix\.node\s*\}\}/)
  assert.match(yaml, /DSH_NOTIFICATION_NO_TOAST:\s*'1'/)
  // Windows runner expands test files itself (Node 20 does not expand quoted globs).
  assert.match(yaml, /fs\.readdirSync\('tests'\)\.filter\(n=>n\.endsWith\('\.test\.mjs'\)\)/)
  assert.match(yaml, /spawnSync\(process\.execPath,\['--test',\.\.\.files\]/)
  assert.match(yaml, /sudo apt-get install -y dbus libnotify-bin libglib2\.0-bin/)
  // Inline non-Windows runner must mirror the tools/test.mjs classification.
  assert.match(yaml, /function spawnsPowerShell\(text\)/)
  assert.match(yaml, /HOST_APPLY_RE\s*=/)
  assert.match(yaml, /CROSS_PLATFORM_RE\s*=/)
  assert.match(yaml, /DSH_NOTIFICATION_CHANNEL/)
  assert.match(yaml, /linux-notify/)
})

test('tools/test.mjs is cross-platform aware and preserves win32 classification', (t) => {
  if (!existsSync(TEST_RUNNER)) { t.skip('private repo tools/ not present in public mirror'); return }
  const src = readFileSync(TEST_RUNNER, 'utf8')
  assert.match(src, /process\.platform === 'win32'/)
  assert.match(src, /HOST_APPLY_RE/)
  assert.match(src, /DSH_NOTIFICATION_CHANNEL\|channel\\s\*:\|linux-notify/)
  assert.match(src, /--include-win32/)
  assert.match(src, /platform=\$\{process\.platform\} skipping \$\{skippedWin32\.length\} win32-only PowerShell test files/)
  const res = runNode(TEST_RUNNER, ['--list'])
  assert.equal(res.status, 0, `test.mjs --list failed:\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`)
  assert.match(res.stdout, /\[test\] 全部 \d+ 个文件/)
})
