/**
 * GitHub Copilot Token Storage.
 *
 * Handles persistent storage of the GitHub OAuth token used to
 * authenticate with the Copilot API. Supports:
 * 1. Environment variable override (COPILOT_GITHUB_TOKEN, GH_TOKEN, GITHUB_TOKEN)
 * 2. Secure file storage in ~/.claude-code-copilot/
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'

const CONFIG_DIR = join(homedir(), '.claude-code-copilot')
const GITHUB_TOKEN_FILE = join(CONFIG_DIR, 'github-token.json')

interface StoredGitHubToken {
  token: string
  createdAt: number
}

/**
 * Resolve a GitHub token from environment or storage.
 *
 * Priority:
 * 1. COPILOT_GITHUB_TOKEN env var
 * 2. GH_TOKEN env var
 * 3. GITHUB_TOKEN env var
 * 4. Stored token from previous login
 *
 * @returns GitHub OAuth token, or null if not found
 */
export function getCopilotGitHubToken(): string | null {
  // Check environment variables first
  const envToken =
    process.env.COPILOT_GITHUB_TOKEN ||
    process.env.GH_TOKEN ||
    process.env.GITHUB_TOKEN

  if (envToken) {
    return envToken
  }

  // Check stored token
  return loadStoredGitHubToken()
}

/**
 * Check if a GitHub token is available (from env or storage).
 */
export function hasCopilotGitHubToken(): boolean {
  return getCopilotGitHubToken() !== null
}

/**
 * Get the source of the currently resolved GitHub token.
 */
export function getCopilotGitHubTokenSource():
  | 'COPILOT_GITHUB_TOKEN'
  | 'GH_TOKEN'
  | 'GITHUB_TOKEN'
  | 'stored'
  | 'none' {
  if (process.env.COPILOT_GITHUB_TOKEN) return 'COPILOT_GITHUB_TOKEN'
  if (process.env.GH_TOKEN) return 'GH_TOKEN'
  if (process.env.GITHUB_TOKEN) return 'GITHUB_TOKEN'
  if (loadStoredGitHubToken()) return 'stored'
  return 'none'
}

/**
 * Save a GitHub OAuth token to disk.
 */
export function saveCopilotGitHubToken(token: string): void {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
  }

  const data: StoredGitHubToken = {
    token,
    createdAt: Date.now(),
  }

  writeFileSync(GITHUB_TOKEN_FILE, JSON.stringify(data, null, 2), {
    mode: 0o600,
  })
}

/**
 * Remove stored GitHub token (for logout).
 */
export function removeCopilotGitHubToken(): void {
  try {
    if (existsSync(GITHUB_TOKEN_FILE)) {
      unlinkSync(GITHUB_TOKEN_FILE)
    }
  } catch {
    // Ignore removal errors
  }
}

/**
 * Load GitHub token from disk storage.
 */
function loadStoredGitHubToken(): string | null {
  try {
    if (!existsSync(GITHUB_TOKEN_FILE)) {
      return null
    }
    const data = JSON.parse(
      readFileSync(GITHUB_TOKEN_FILE, 'utf-8'),
    ) as StoredGitHubToken
    if (data.token) {
      return data.token
    }
  } catch {
    // Ignore read errors
  }
  return null
}
