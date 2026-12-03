const { createInterface } = require('node:readline')
const { createDesktopService } = require('../desktop/service.cjs')

const root = process.argv[2]
if (!root) throw new Error('A WebView2 profile directory is required')
const input = createInterface({ input: process.stdin })
const send = message => process.stdout.write(JSON.stringify(message) + '\n')
const pendingCredentials = new Map()
let nextCredential = 0

function requestCredential(operation, value) {
  return new Promise((resolve, reject) => {
    const id = ++nextCredential
    pendingCredentials.set(id, { resolve, reject })
    send({ type: 'credential', id, operation, value })
  })
}

const service = createDesktopService(root, {
  encrypt: value => requestCredential('encrypt', value),
  decrypt: value => requestCredential('decrypt', value),
})

input.on('line', async line => {
  let request
  try { request = JSON.parse(line) } catch { return }
  if (!request || !Number.isSafeInteger(request.id)) return

  if (request.type === 'credential-result') {
    const pending = pendingCredentials.get(request.id)
    if (!pending) return
    pendingCredentials.delete(request.id)
    if (request.ok) pending.resolve(request.value)
    else pending.reject(new Error('系统凭据存储不可用'))
    return
  }

  if (request.type !== 'invoke' || !Array.isArray(request.args)) return
  try {
    const handler = service.handlers.get(request.method)
    if (!handler) throw new Error('不支持的桌面操作')
    const value = await handler(...request.args)
    send({ type: 'result', id: request.id, ok: true, value })
  } catch (error) {
    send({ type: 'result', id: request.id, ok: false, error: error.message })
  }
})

input.on('close', () => {
  service.close()
  process.exit()
})
