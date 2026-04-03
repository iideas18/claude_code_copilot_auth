/**
 * /copilot-login command - GitHub Copilot device code authentication flow.
 *
 * Guides the user through:
 * 1. Requesting a device code from GitHub
 * 2. Opening browser to verification URL
 * 3. Polling for authorization
 * 4. Storing the token
 */

import * as React from 'react'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import type { LocalJSXCommandContext } from '../../commands.js'
import { requestDeviceCode, pollForAccessToken } from '../../services/copilot/auth.js'
import { saveCopilotGitHubToken, getCopilotGitHubTokenSource } from '../../services/copilot/storage.js'
import { clearCopilotTokenCache } from '../../services/copilot/token.js'

export async function call(
  onDone: LocalJSXCommandOnDone,
  _context: LocalJSXCommandContext,
): Promise<React.ReactNode> {
  try {
    const source = getCopilotGitHubTokenSource()
    if (source !== 'none' && source !== 'stored') {
      onDone(
        `GitHub token already available from environment variable ${source}. ` +
          'Copilot authentication is ready.',
      )
      return null
    }

    // Request device code
    const deviceCode = await requestDeviceCode()

    // Display instructions to user
    const message = [
      '🔗 GitHub Copilot Login',
      '',
      `Please visit: ${deviceCode.verification_uri}`,
      `Enter code: ${deviceCode.user_code}`,
      '',
      'Waiting for authorization...',
    ].join('\n')

    // Try to open browser automatically
    try {
      const { default: open } = await import('open')
      await open(deviceCode.verification_uri)
    } catch {
      // Browser open failed, user can navigate manually
    }

    // Poll for token
    const accessToken = await pollForAccessToken(
      deviceCode.device_code,
      deviceCode.interval,
      deviceCode.expires_in,
    )

    // Store the token
    saveCopilotGitHubToken(accessToken)

    // Clear any cached Copilot API tokens so fresh ones are fetched
    clearCopilotTokenCache()

    onDone(
      '✅ GitHub Copilot login successful! You can now use Copilot models.\n' +
        'Set CLAUDE_CODE_USE_COPILOT=1 to use Copilot as your API provider.',
    )
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error'
    onDone(`❌ Copilot login failed: ${errorMessage}`)
  }

  return null
}
