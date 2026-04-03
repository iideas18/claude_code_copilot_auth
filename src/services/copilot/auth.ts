/**
 * GitHub Device Code OAuth Flow for GitHub Copilot authentication.
 *
 * Reference: openclaw/extensions/github-copilot/login.ts
 * Flow:
 *   1. Request device code from GitHub
 *   2. User visits verification URL and enters user code
 *   3. Poll GitHub for access token
 *   4. Store token for Copilot API usage
 */

import { proxyFetch as fetch } from './proxy-fetch.js'

// Well-known GitHub Copilot OAuth App client ID (used by VS Code, JetBrains, etc.)
export const GITHUB_COPILOT_CLIENT_ID = 'Iv1.b507a08c87ecfe98'

const DEVICE_CODE_URL = 'https://github.com/login/device/code'
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token'

// Scope needed for Copilot - minimal read:user for identity verification
const GITHUB_SCOPE = 'read:user'

// Safety margin before token expiry (5 minutes in milliseconds)
const EXPIRY_SAFETY_MARGIN_MS = 5 * 60 * 1000

export interface DeviceCodeResponse {
  device_code: string
  user_code: string
  verification_uri: string
  expires_in: number
  interval: number
}

export interface GitHubAccessTokenResponse {
  access_token: string
  token_type: string
  scope: string
}

export interface DeviceCodeError {
  error: string
  error_description?: string
  error_uri?: string
}

/**
 * Request a device code from GitHub OAuth.
 * The user must visit the verification_uri and enter the user_code.
 */
export async function requestDeviceCode(): Promise<DeviceCodeResponse> {
  const response = await fetch(DEVICE_CODE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      client_id: GITHUB_COPILOT_CLIENT_ID,
      scope: GITHUB_SCOPE,
    }),
  })

  if (!response.ok) {
    throw new Error(
      `GitHub device code request failed: ${response.status} ${response.statusText}`,
    )
  }

  const data = (await response.json()) as DeviceCodeResponse
  if (!data.device_code || !data.user_code || !data.verification_uri) {
    throw new Error('Invalid device code response from GitHub')
  }

  return data
}

/**
 * Poll GitHub for access token after user has authorized the device.
 * Implements exponential backoff on slow_down errors.
 *
 * @param deviceCode - The device code from requestDeviceCode()
 * @param interval - Initial polling interval in seconds
 * @param expiresIn - Total time before device code expires (seconds)
 * @param onPoll - Optional callback invoked on each poll attempt
 * @returns GitHub access token
 */
export async function pollForAccessToken(
  deviceCode: string,
  interval: number,
  expiresIn: number,
  onPoll?: (attempt: number) => void,
): Promise<string> {
  const expiresAt = Date.now() + expiresIn * 1000 - EXPIRY_SAFETY_MARGIN_MS
  let pollInterval = Math.max(interval, 1) * 1000 // At least 1 second
  let attempt = 0

  while (Date.now() < expiresAt) {
    await sleep(pollInterval)
    attempt++
    onPoll?.(attempt)

    const response = await fetch(ACCESS_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: GITHUB_COPILOT_CLIENT_ID,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    })

    if (!response.ok) {
      throw new Error(
        `GitHub token request failed: ${response.status} ${response.statusText}`,
      )
    }

    const data = (await response.json()) as
      | GitHubAccessTokenResponse
      | DeviceCodeError

    if ('access_token' in data && data.access_token) {
      return data.access_token
    }

    const error = data as DeviceCodeError

    switch (error.error) {
      case 'authorization_pending':
        // User hasn't authorized yet, continue polling
        break

      case 'slow_down':
        // Increase polling interval by 5 seconds
        pollInterval += 5000
        break

      case 'expired_token':
        throw new Error(
          'Device code expired. Please restart the login process.',
        )

      case 'access_denied':
        throw new Error('Authorization was denied by the user.')

      default:
        throw new Error(
          `GitHub OAuth error: ${error.error} - ${error.error_description || 'Unknown error'}`,
        )
    }
  }

  throw new Error('Device code expired before authorization was completed.')
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
