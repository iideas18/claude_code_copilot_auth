#!/usr/bin/env node
/**
 * Copilot Auth CLI — Manage GitHub Copilot authentication.
 *
 * Usage:
 *   node dist/copilot-auth.mjs login    — Device code login
 *   node dist/copilot-auth.mjs logout   — Remove stored tokens
 *   node dist/copilot-auth.mjs status   — Show auth status
 *   node dist/copilot-auth.mjs token    — Print current Copilot API token (for scripting)
 */

import {
  requestDeviceCode,
  pollForAccessToken,
} from './services/copilot/auth.js'
import {
  saveCopilotGitHubToken,
  removeCopilotGitHubToken,
  getCopilotGitHubToken,
  getCopilotGitHubTokenSource,
  hasCopilotGitHubToken,
} from './services/copilot/storage.js'
import {
  resolveCopilotApiToken,
  clearCopilotTokenCache,
} from './services/copilot/token.js'

const command = process.argv[2]

async function login(): Promise<void> {
  const source = getCopilotGitHubTokenSource()
  if (source !== 'none' && source !== 'stored') {
    console.log(
      `✅ GitHub token already available from env var: ${source}`,
    )
    console.log('   Copilot authentication is ready.')
    return
  }

  console.log('🔗 GitHub Copilot Login\n')

  const deviceCode = await requestDeviceCode()

  console.log(`   Visit:  ${deviceCode.verification_uri}`)
  console.log(`   Code:   ${deviceCode.user_code}`)
  console.log('')

  // Try to open browser
  try {
    const { default: open } = await import('open')
    await open(deviceCode.verification_uri)
    console.log('   (Browser opened automatically)')
  } catch {
    console.log('   (Open the URL above in your browser)')
  }

  console.log('\n   Waiting for authorization...')

  const accessToken = await pollForAccessToken(
    deviceCode.device_code,
    deviceCode.interval,
    deviceCode.expires_in,
    attempt => {
      if (attempt % 5 === 0) {
        process.stdout.write('.')
      }
    },
  )

  saveCopilotGitHubToken(accessToken)
  clearCopilotTokenCache()

  console.log('\n\n✅ Login successful!')
  console.log('\nTo use with Claude Code, run:')
  console.log('  npm start')
}

async function logout(): Promise<void> {
  const source = getCopilotGitHubTokenSource()
  removeCopilotGitHubToken()
  clearCopilotTokenCache()

  if (source === 'none') {
    console.log('No credentials were stored.')
  } else if (source === 'stored') {
    console.log('✅ Credentials removed.')
  } else {
    console.log(
      `Stored credentials cleared. Token still available via env: ${source}`,
    )
  }
}

async function status(): Promise<void> {
  console.log('📊 GitHub Copilot Status\n')

  const source = getCopilotGitHubTokenSource()
  const hasToken = hasCopilotGitHubToken()

  console.log(`GitHub Token: ${hasToken ? '✅ Available' : '❌ Not found'}`)
  if (hasToken) {
    console.log(`  Source: ${source}`)
  } else {
    console.log('  Run: node dist/copilot-auth.mjs login')
    return
  }

  try {
    const githubToken = getCopilotGitHubToken()!
    const apiToken = await resolveCopilotApiToken(githubToken)
    const mins = Math.round((apiToken.expiresAt - Date.now()) / 60000)
    console.log(`\nCopilot API: ✅ Connected`)
    console.log(`  Base URL: ${apiToken.baseUrl}`)
    console.log(`  Expires in: ~${mins} min`)
  } catch (err: any) {
    console.log(`\nCopilot API: ❌ ${err.message}`)
  }
}

async function printToken(): Promise<void> {
  const githubToken = getCopilotGitHubToken()
  if (!githubToken) {
    console.error('No GitHub token. Run: node dist/copilot-auth.mjs login')
    process.exit(1)
  }
  const apiToken = await resolveCopilotApiToken(githubToken)
  // Print just the token (for piping into other commands)
  process.stdout.write(apiToken.token)
}

switch (command) {
  case 'login':
    await login()
    break
  case 'logout':
    await logout()
    break
  case 'status':
    await status()
    break
  case 'token':
    await printToken()
    break
  default:
    console.log('Usage: node dist/copilot-auth.mjs <command>\n')
    console.log('Commands:')
    console.log('  login   — Sign in with GitHub (device code flow)')
    console.log('  logout  — Remove stored credentials')
    console.log('  status  — Show authentication status')
    console.log('  token   — Print Copilot API token (for scripting)')
    process.exit(command ? 1 : 0)
}
