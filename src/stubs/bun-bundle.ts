/**
 * Stub for bun:bundle feature flags.
 *
 * The original Claude Code uses `import { feature } from 'bun:bundle'`
 * for build-time feature flags that Bun dead-code-eliminates.
 * This stub makes the code work outside of Bun by returning false
 * for all feature checks.
 */

export function feature(_name: string): boolean {
  return false
}
