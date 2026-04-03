/**
 * /copilot-logout command - Remove stored GitHub Copilot credentials.
 */

import type { LocalJSXCommandOnDone } from '../../types/command.js'
import type { LocalJSXCommandContext } from '../../commands.js'
import { removeCopilotGitHubToken, getCopilotGitHubTokenSource } from '../../services/copilot/storage.js'
import { clearCopilotTokenCache } from '../../services/copilot/token.js'

export async function call(
  onDone: LocalJSXCommandOnDone,
  _context: LocalJSXCommandContext,
): Promise<null> {
  const source = getCopilotGitHubTokenSource()

  // Clear stored token
  removeCopilotGitHubToken()

  // Clear cached Copilot API token
  clearCopilotTokenCache()

  if (source === 'none') {
    onDone('No GitHub Copilot credentials were stored.')
  } else if (source === 'stored') {
    onDone('✅ GitHub Copilot credentials removed successfully.')
  } else {
    onDone(
      `Stored credentials cleared. Note: GitHub token is still available from ` +
        `environment variable ${source}. Unset it to fully disconnect.`,
    )
  }

  return null
}
