import type { Command } from '../../commands.js'

export default {
  type: 'local-jsx',
  name: 'copilot-status',
  description: 'Show GitHub Copilot authentication status',
  isEnabled: () => true,
  aliases: ['gh-status'],
  load: () => import('./copilot-status.js'),
} satisfies Command
