/**
 * Proxy-aware fetch wrapper.
 *
 * Node.js built-in fetch does NOT respect http_proxy / https_proxy env vars.
 * This module provides a drop-in `proxyFetch` that tunnels through the
 * corporate proxy when the env vars are set.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici'

let _dispatcher: ProxyAgent | undefined

function getProxyUrl(): string | undefined {
  return (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    undefined
  )
}

function getDispatcher(): ProxyAgent | undefined {
  if (_dispatcher) return _dispatcher
  const proxyUrl = getProxyUrl()
  if (!proxyUrl) return undefined
  _dispatcher = new ProxyAgent(proxyUrl)
  return _dispatcher
}

/**
 * Fetch that automatically routes through HTTP(S) proxy if configured.
 * Drop-in replacement for globalThis.fetch.
 */
export async function proxyFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const dispatcher = getDispatcher()
  if (dispatcher) {
    // undici fetch with ProxyAgent
    return undiciFetch(input as any, {
      ...init,
      dispatcher,
    } as any) as unknown as Response
  }
  // No proxy — use built-in fetch
  return globalThis.fetch(input, init)
}
