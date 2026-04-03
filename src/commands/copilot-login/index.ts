import type { Command } from '../../commands.js'

export default {
  type: 'local-jsx',
  name: 'copilot-login',
  description: 'Sign in with GitHub Copilot (device code flow)',
  isEnabled: () => true,
  aliases: ['gh-login'],
  load: () => import('./copilot-login.js'),
} satisfies Command
