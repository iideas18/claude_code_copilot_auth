#!/usr/bin/env node
/**
 * claude-code-copilot launcher
 *
 * Starts the Copilot proxy server, then launches the original Claude Code CLI
 * with ANTHROPIC_BASE_URL pointed at the local proxy.
 */

import { spawn, fork } from 'child_process'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { createServer } from 'net'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Find a free port
function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

// Wait for proxy to be ready
async function waitForProxy(port, timeout = 10000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`)
      if (res.ok) return true
    } catch {}
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error('Proxy failed to start')
}

async function main() {
  const port = await findFreePort()

  console.log('🚀 Starting Copilot proxy...')

  // Start proxy as child process
  const proxyPath = join(__dirname, 'dist', 'copilot-proxy.mjs')
  const proxy = fork(proxyPath, [], {
    env: { ...process.env, COPILOT_PROXY_PORT: String(port) },
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  })

  proxy.stdout?.on('data', d => process.stderr.write(d))
  proxy.stderr?.on('data', d => process.stderr.write(d))

  try {
    await waitForProxy(port)
  } catch {
    console.error('❌ Failed to start Copilot proxy. Run "npm run auth login" first.')
    proxy.kill()
    process.exit(1)
  }

  console.log(`✅ Proxy ready on port ${port}`)
  console.log('🚀 Launching Yan_claude_code...\n')

  // Launch original Claude Code CLI with proxy env
  const cliPath = join(__dirname, 'vendor-cli.js')
  const cli = spawn('node', [cliPath, ...process.argv.slice(2)], {
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
      // AUTH_TOKEN bypasses the interactive API-key approval flow and
      // the OAuth onboarding screen.  The proxy ignores this value —
      // it authenticates with the real Copilot token instead.
      ANTHROPIC_AUTH_TOKEN: 'copilot-proxy',
      ANTHROPIC_API_KEY: 'copilot-proxy',
      // Prevent Claude Code from phoning home to anthropic.com
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    },
    stdio: 'inherit',
  })

  cli.on('exit', code => {
    proxy.kill()
    process.exit(code ?? 0)
  })

  // Forward signals
  process.on('SIGINT', () => {
    cli.kill('SIGINT')
    proxy.kill()
  })
  process.on('SIGTERM', () => {
    cli.kill('SIGTERM')
    proxy.kill()
  })
}

main().catch(err => {
  console.error('Error:', err.message)
  process.exit(1)
})
