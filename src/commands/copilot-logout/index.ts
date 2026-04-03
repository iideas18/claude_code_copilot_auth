import type { Command } from '../../commands.js'

export default {
  type: 'local-jsx',
  name: 'copilot-logout',
  description: 'Sign out from GitHub Copilot',
  isEnabled: () => true,
  aliases: ['gh-logout'],
  load: () => import('./copilot-logout.js'),
} satisfies Command
