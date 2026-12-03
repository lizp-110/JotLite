const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const electron = require('electron')

assert.equal(process.platform, 'win32', 'A03 的这项验证面向 Windows')
const [mode, extra] = process.argv.slice(2)
assert.ok(!extra && (mode === undefined || mode === '--local-only'), '可选参数为 --local-only')

const tempRoot = realpathSync(tmpdir())
const profileDir = mkdtempSync(path.join(tempRoot, 'jotlite-a03-'))
const secret = `mock-webdav-${randomUUID()}`
const env = { ...process.env, JOTLITE_A03_PROFILE: profileDir, JOTLITE_A03_SECRET: secret }
delete env.ELECTRON_RUN_AS_NODE
if (mode === '--local-only') env.ELECTRON_RUN_AS_NODE = '1'

try {
  for (const phase of ['write', 'read']) {
    const reportFile = path.join(profileDir, `${phase}-result.json`)
    const child = spawnSync(electron, [path.join(__dirname, 'storage-check.cjs'), phase, ...(mode ? [mode] : [])], {
      env,
      timeout: 25_000,
      windowsHide: true,
      encoding: 'utf8',
    })
    if (child.error) throw child.error

    const logs = `${child.stdout}\n${child.stderr}`
    assert.ok(!logs.includes(secret), '验证日志含有凭据明文')
    assert.ok(existsSync(reportFile), `${phase}: Electron 未生成验证结果 (${child.status})\n${logs.trim()}`)
    const report = readFileSync(reportFile, 'utf8')
    assert.ok(!report.includes(secret), '验证结果含有凭据明文')
    const result = JSON.parse(report)
    assert.equal(child.status, 0, `${phase}: ${result.error ?? logs.trim()}`)
    assert.equal(result.phase, phase)
    assert.equal(result.credentials, mode ? 'skipped' : 'encrypted-round-trip-verified')
    assert.equal(result.ipc, mode ? 'skipped' : 'verified')
    console.log(JSON.stringify(result))
  }
} finally {
  const cleanupDir = realpathSync(profileDir)
  assert.equal(path.dirname(cleanupDir), tempRoot)
  assert.match(path.basename(cleanupDir), /^jotlite-a03-[a-zA-Z0-9]+$/)
  rmSync(cleanupDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
