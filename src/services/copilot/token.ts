/**
 * GitHub Copilot API Token Exchange and Management.
 *
 * Exchanges a GitHub OAuth token for a time-limited Copilot API token.
 * The Copilot API token is used to authenticate requests to the Copilot
 * inference API, which is OpenAI-compatible.
 *
 * Reference: openclaw/src/agents/github-copilot-token.ts
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { proxyFetch as fetch } from './proxy-fetch.js'

const COPILOT_TOKEN_URL = 'https://api.github.com/copilot_internal/v2/token'
const DEFAULT_COPILOT_BASE_URL = 'https://api.individual.githubcopilot.com'

// Safety margin: refresh 5 minutes before actual expiry
const EXPIRY_SAFETY_MARGIN_MS = 5 * 60 * 1000

// Cache directory for Copilot tokens
const CACHE_DIR = join(homedir(), '.claude-code-copilot')
const TOKEN_CACHE_FILE = join(CACHE_DIR, 'copilot-token.json')

export interface CopilotApiToken {
  token: string
  expiresAt: number // Unix timestamp in milliseconds
  baseUrl: string
}

interface CopilotTokenResponse {
  token: string
  expires_at: number // Unix timestamp (seconds or milliseconds)
}

// In-memory cache for the current session
let cachedToken: CopilotApiToken | null = null

/**
 * Derive the Copilot API base URL from the token string.
 * The token contains embedded metadata with proxy-ep= field
 * that indicates the correct API endpoint.
 *
 * Example token segment: "...;proxy-ep=proxy.individual.githubcopilot.com;..."
 * Transforms proxy.* → api.*
 */
function deriveCopilotApiBaseUrlFromToken(token: string): string {
  const match = token.match(/(?:^|;)\s*proxy-ep=([^;\s]+)/i)
  if (!match) {
    return DEFAULT_COPILOT_BASE_URL
  }

  const proxyHost = match[1]!
  const apiHost = proxyHost.replace(/^proxy\./i, 'api.')
  return `https://${apiHost}`
}

/**
 * Normalize the expires_at field from the Copilot API response.
 * The API may return seconds or milliseconds since epoch.
 */
function normalizeExpiresAt(expiresAt: number): number {
  // If the value is less than ~year 2100 in seconds, it's in seconds
  if (expiresAt < 4102444800) {
    return expiresAt * 1000
  }
  return expiresAt
}

/**
 * Load cached Copilot API token from disk.
 */
function loadCachedToken(): CopilotApiToken | null {
  try {
    if (!existsSync(TOKEN_CACHE_FILE)) {
      return null
    }
    const data = JSON.parse(readFileSync(TOKEN_CACHE_FILE, 'utf-8'))
    if (data.token && data.expiresAt && data.baseUrl) {
      return data as CopilotApiToken
    }
  } catch {
    // Ignore cache read errors
  }
  return null
}

/**
 * Save Copilot API token to disk cache.
 */
function saveCachedToken(token: CopilotApiToken): void {
  try {
    if (!existsSync(CACHE_DIR)) {
      mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 })
    }
    writeFileSync(TOKEN_CACHE_FILE, JSON.stringify(token, null, 2), {
      mode: 0o600,
    })
  } catch {
    // Ignore cache write errors
  }
}

/**
 * Check if a Copilot API token is still valid (not expired with safety margin).
 */
function isTokenValid(token: CopilotApiToken): boolean {
  return Date.now() < token.expiresAt - EXPIRY_SAFETY_MARGIN_MS
}

/**
 * Exchange a GitHub OAuth token for a Copilot API token.
 *
 * @param githubToken - GitHub OAuth access token
 * @returns Copilot API token with base URL and expiry
 */
async function exchangeForCopilotToken(
  githubToken: string,
): Promise<CopilotApiToken> {
  const response = await fetch(COPILOT_TOKEN_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: 'application/json',
      'editor-version': 'vscode/1.96.2',
      'editor-plugin-version': 'copilot-chat/0.26.7',
      'user-agent': 'GitHubCopilotChat/0.26.7',
      'x-github-api-version': '2025-04-01',
    },
  })

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    if (response.status === 401) {
      throw new Error(
        'GitHub token is invalid or expired. Please run /copilot-login to re-authenticate.',
      )
    }
    if (response.status === 403) {
      throw new Error(
        'Your GitHub account does not have access to GitHub Copilot. ' +
          'Please ensure you have an active Copilot subscription.',
      )
    }
    throw new Error(
      `Failed to exchange GitHub token for Copilot API token: ${response.status} ${response.statusText}${text ? ` - ${text}` : ''}`,
    )
  }

  const data = (await response.json()) as CopilotTokenResponse

  if (!data.token || !data.expires_at) {
    throw new Error('Invalid Copilot token response')
  }

  const expiresAt = normalizeExpiresAt(data.expires_at)
  const baseUrl = deriveCopilotApiBaseUrlFromToken(data.token)

  return {
    token: data.token,
    expiresAt,
    baseUrl,
  }
}

/**
 * Resolve a valid Copilot API token, using cache when possible.
 *
 * Order:
 * 1. In-memory cache (if valid)
 * 2. Disk cache (if valid)
 * 3. Fresh exchange from GitHub API
 *
 * @param githubToken - GitHub OAuth access token
 * @returns Valid Copilot API token
 */
export async function resolveCopilotApiToken(
  githubToken: string,
): Promise<CopilotApiToken> {
  // Check in-memory cache
  if (cachedToken && isTokenValid(cachedToken)) {
    return cachedToken
  }

  // Check disk cache
  const diskCached = loadCachedToken()
  if (diskCached && isTokenValid(diskCached)) {
    cachedToken = diskCached
    return diskCached
  }

  // Exchange for a new token
  const newToken = await exchangeForCopilotToken(githubToken)

  // Cache the token
  cachedToken = newToken
  saveCachedToken(newToken)

  return newToken
}

/**
 * Clear cached Copilot API tokens (both in-memory and disk).
 */
export function clearCopilotTokenCache(): void {
  cachedToken = null
  try {
    if (existsSync(TOKEN_CACHE_FILE)) {
      const { unlinkSync } = require('fs')
      unlinkSync(TOKEN_CACHE_FILE)
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Get the default Copilot API base URL.
 */
export function getDefaultCopilotBaseUrl(): string {
  return DEFAULT_COPILOT_BASE_URL
}
