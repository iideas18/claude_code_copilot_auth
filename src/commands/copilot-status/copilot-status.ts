/**
 * /copilot-status command - Display GitHub Copilot authentication status.
 */

import type { LocalJSXCommandOnDone } from '../../types/command.js'
import type { LocalJSXCommandContext } from '../../commands.js'
import {
  getCopilotGitHubToken,
  getCopilotGitHubTokenSource,
  hasCopilotGitHubToken,
} from '../../services/copilot/storage.js'
import { resolveCopilotApiToken } from '../../services/copilot/token.js'
import { isCopilotEnabled } from '../../services/copilot/index.js'

export async function call(
  onDone: LocalJSXCommandOnDone,
  _context: LocalJSXCommandContext,
): Promise<null> {
  const lines: string[] = ['📊 GitHub Copilot Status', '']

  // Provider status
  const enabled = isCopilotEnabled()
  lines.push(`Provider: ${enabled ? '✅ Enabled' : '⚪ Not active'}`)
  if (!enabled) {
    lines.push(
      '  Set CLAUDE_CODE_USE_COPILOT=1 to use Copilot as your provider',
    )
  }

  // Token source
  const source = getCopilotGitHubTokenSource()
  const hasToken = hasCopilotGitHubToken()
  lines.push('')
  lines.push(`GitHub Token: ${hasToken ? '✅ Available' : '❌ Not found'}`)
  if (hasToken) {
    lines.push(`  Source: ${source}`)
  } else {
    lines.push('  Run /copilot-login to authenticate')
  }

  // Copilot API token check
  if (hasToken && enabled) {
    lines.push('')
    try {
      const githubToken = getCopilotGitHubToken()!
      const apiToken = await resolveCopilotApiToken(githubToken)
      const expiresIn = Math.round(
        (apiToken.expiresAt - Date.now()) / 1000 / 60,
      )
      lines.push(`Copilot API: ✅ Connected`)
      lines.push(`  Base URL: ${apiToken.baseUrl}`)
      lines.push(`  Token expires in: ~${expiresIn} minutes`)
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error'
      lines.push(`Copilot API: ❌ ${msg}`)
    }
  }

  onDone(lines.join('\n'))
  return null
}
