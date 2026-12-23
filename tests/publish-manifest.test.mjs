// origin: code-fixer | 2026-12-17T00:10:00+08:00 | P1 发布阻断：engines.dsh 必须覆盖当前 DSH 0.3.0-rc.* 且排除 0.2.x（自包含 semver 比较，不依赖解包 asar）
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const MANIFEST = join(root, 'package.publish.json')
// 公开仓里没有 package.publish.json（只存在于源码仓）——缺失时跳过，与其它 manifest 测试同口径。
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : null

// 自包含 semver 比较（不依赖 node_modules / 解包后的 DSH asar）：
// 预发布标识符的排序按 SemVer 2.0.0：数值标识符按数值比、字母标识符按字典序、数值 < 字母；
// 预发布 < 同版本正式版。这足以验证 `>=` 单比较器范围在 includePrerelease 语义下的成员关系
// （DSH dsh-app-boot/lib/index.js 用 semver.satisfies(runtimeVersion, range, { includePrerelease: true })）。
function parseVersion(raw) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(raw).trim())
  assert.ok(m, '不是合法 semver 版本: ' + raw)
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split('.') : [] }
}
function compareIdentifiers(a, b) {
  const an = /^\d+$/.test(a)
  const bn = /^\d+$/.test(b)
  if (an && bn) return Number(a) - Number(b)
  if (an) return -1
  if (bn) return 1
  return a < b ? -1 : a > b ? 1 : 0
}
function compareSemver(a, b) {
  for (const k of ['major', 'minor', 'patch']) {
    if (a[k] !== b[k]) return a[k] - b[k]
  }
  if (!a.pre.length && !b.pre.length) return 0
  if (!a.pre.length) return 1 // 正式版 > 预发布版
  if (!b.pre.length) return -1
  const len = Math.min(a.pre.length, b.pre.length)
  for (let i = 0; i < len; i++) {
    const d = compareIdentifiers(a.pre[i], b.pre[i])
    if (d !== 0) return d
  }
  return a.pre.length - b.pre.length
}
function satisfiesGte(version, range) {
  const m = /^>=\s*(\S+)$/.exec(String(range || '').trim())
  assert.ok(m, '当前发布 manifest 的 engines.dsh 应是单个 >= 比较器，实际: ' + JSON.stringify(range))
  return compareSemver(parseVersion(version), parseVersion(m[1])) >= 0
}

test('自检：比较器语义与 DSH 实测一致——旧范围 >=0.3.0 排除了 0.3.0-rc.3', () => {
  // 2026-12-16 独立复核实测：satisfies('0.3.0-rc.3', '>=0.3.0', {includePrerelease:true}) === false
  assert.equal(satisfiesGte('0.3.0-rc.3', '>=0.3.0'), false)
  assert.equal(compareSemver(parseVersion('0.3.0-rc.3'), parseVersion('0.3.0')), -1)
  assert.ok(compareSemver(parseVersion('0.3.0-rc.3'), parseVersion('0.3.0-rc.1')) > 0)
})

test('发布元数据：六语描述、i18n 关键词、版本与源码清单一致', (t) => {
  if (!manifest) { t.skip('package.publish.json absent (public mirror) - publish manifest assertions skipped'); return }
  const local = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.version, local.version, '发布清单与 package.json 版本必须一致（本任务不 bump）')
  assert.match(String(manifest.description), /six UI languages|multilingual/i, '描述必须体现多语言口径')
  assert.ok(!/readable Chinese alerts/i.test(String(manifest.description)), '过期的"仅中文"表述必须移除')
  for (const k of ['i18n', 'multilingual']) {
    assert.ok(Array.isArray(manifest.keywords) && manifest.keywords.includes(k), 'keywords 缺少 ' + k)
  }
})

test('P1：package.publish.json engines.dsh 接受当前 0.3.0-rc.3 与正式 0.3.0，拒绝 0.2.2-rc.5', (t) => {
  if (!manifest) { t.skip('package.publish.json absent (public mirror) - publish manifest assertions skipped'); return }
  const range = manifest.engines && manifest.engines.dsh
  assert.equal(typeof range, 'string', 'engines.dsh 必须是字符串范围')
  // 范围本身必须是 semver 比较器形状（不接受空串 / workspace: / file: 之类）。
  assert.match(range.trim(), /^>=?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/, 'engines.dsh 范围形状：' + range)
  // 必测三件套：当前运行时 rc.3、正式 0.3.0、以及必须继续排除的 0.2.x。
  assert.equal(satisfiesGte('0.3.0-rc.3', range), true, '必须接受当前本机 DSH 0.3.0-rc.3（否则 dsh-app-boot 判 incompatible 阻断安装/激活）: ' + range)
  assert.equal(satisfiesGte('0.3.0', range), true, '必须接受正式 0.3.0: ' + range)
  assert.equal(satisfiesGte('0.2.2-rc.5', range), false, '必须继续排除旧内核 0.2.2-rc.5: ' + range)
  // 同一 0.3 线的其它版本与后续正式版也必须接受；0.2.x 任何版本都不得混入。
  for (const v of ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.1', '0.4.0', '1.0.0']) {
    assert.equal(satisfiesGte(v, range), true, '应接受 ' + v + '（范围 ' + range + '）')
  }
  for (const v of ['0.2.2', '0.2.99']) {
    assert.equal(satisfiesGte(v, range), false, '应拒绝 0.2.x：' + v)
  }
})
