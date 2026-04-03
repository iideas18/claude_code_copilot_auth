/**
 * Copilot Proxy Server
 *
 * A local HTTP server that accepts Anthropic SDK format requests and
 * translates them to OpenAI format, forwarding to GitHub Copilot's API.
 *
 * This allows the original Claude Code CLI (or any Anthropic SDK client)
 * to use Copilot models transparently via:
 *   ANTHROPIC_BASE_URL=http://localhost:PORT ANTHROPIC_API_KEY=dummy
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'http'
import { proxyFetch as fetch } from './services/copilot/proxy-fetch.js'
import {
  getCopilotGitHubToken,
  getCopilotGitHubTokenSource,
} from './services/copilot/storage.js'
import { resolveCopilotApiToken } from './services/copilot/token.js'
import {
  convertSystemPrompt,
  convertMessages,
  convertTools,
  type OpenAIChatMessage,
} from './services/copilot/adapter.js'

const DEFAULT_PORT = 18888

interface AnthropicRequest {
  model: string
  messages: any[]
  system?: any
  tools?: any[]
  max_tokens?: number
  temperature?: number
  top_p?: number
  stop_sequences?: string[]
  stream?: boolean
}

/**
 * Map Anthropic/Claude Code model names to Copilot-compatible model names.
 *
 * Claude Code sends dash-separated versions:  claude-sonnet-4-6
 * Copilot expects dot-separated versions:     claude-sonnet-4.6
 *
 * Also handles date-stamped variants like claude-sonnet-4-20250514.
 */
function translateModelName(model: string): string {
  // Explicit version mappings: claude-sonnet-4-6 → claude-sonnet-4.6
  const versionMap: Record<string, string> = {
    'claude-sonnet-4-6': 'claude-sonnet-4.6',
    'claude-sonnet-4-5': 'claude-sonnet-4.5',
    'claude-opus-4-6': 'claude-opus-4.6',
    'claude-opus-4-5': 'claude-opus-4.5',
    'claude-haiku-4-5': 'claude-haiku-4.5',
  }
  if (versionMap[model]) return versionMap[model]

  // Date-stamped variants: claude-sonnet-4-20250514 → claude-sonnet-4
  if (/^claude-sonnet-4-\d{8}/.test(model)) return 'claude-sonnet-4'
  if (/^claude-opus-4-\d{8}/.test(model)) return 'claude-opus-4'
  if (/^claude-haiku-4-\d{8}/.test(model)) return 'claude-haiku-4'

  // Legacy: claude-3-5-sonnet-* → claude-3.5-sonnet
  if (/^claude-3-5-sonnet/.test(model)) return 'claude-3.5-sonnet'
  if (/^claude-3-5-haiku/.test(model)) return 'claude-3.5-haiku'
  if (/^claude-3-7-sonnet/.test(model)) return 'claude-3.7-sonnet'

  return model
}

async function handleMessagesCreate(
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
): Promise<void> {
  const params: AnthropicRequest = JSON.parse(body)

  // Resolve Copilot token
  const githubToken = getCopilotGitHubToken()
  if (!githubToken) {
    res.writeHead(401, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        type: 'error',
        error: {
          type: 'authentication_error',
          message:
            'No GitHub token. Run: node dist/copilot-auth.mjs login',
        },
      }),
    )
    return
  }

  let copilotToken
  try {
    copilotToken = await resolveCopilotApiToken(githubToken)
  } catch (err: any) {
    res.writeHead(403, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        type: 'error',
        error: { type: 'permission_error', message: err.message },
      }),
    )
    return
  }

  // Build OpenAI-compatible request
  const openaiMessages: OpenAIChatMessage[] = []

  // System prompt
  const systemMsg = convertSystemPrompt(params.system)
  if (systemMsg) openaiMessages.push(systemMsg)

  // Conversation
  openaiMessages.push(...convertMessages(params.messages))

  const openaiRequest: any = {
    model: translateModelName(params.model),
    messages: openaiMessages,
    max_tokens: params.max_tokens,
    temperature: params.temperature,
    top_p: params.top_p,
    stream: params.stream ?? false,
  }

  const mapped = openaiRequest.model
  if (mapped !== params.model) {
    console.log(`[proxy] model: ${params.model} → ${mapped}`)
  } else {
    console.log(`[proxy] model: ${mapped}`)
  }

  const openaiTools = convertTools(params.tools)
  if (openaiTools) openaiRequest.tools = openaiTools
  if (params.stop_sequences) openaiRequest.stop = params.stop_sequences

  const copilotHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${copilotToken.token}`,
    'copilot-integration-id': 'vscode-chat',
    'editor-version': 'vscode/1.96.2',
    'editor-plugin-version': 'copilot-chat/0.26.7',
    'user-agent': 'GitHubCopilotChat/0.26.7',
    'openai-intent': 'conversation-panel',
    'x-github-api-version': '2025-04-01',
  }

  const copilotUrl = `${copilotToken.baseUrl}/chat/completions`

  // ─── Streaming ───
  if (params.stream) {
    const upstream = await fetch(copilotUrl, {
      method: 'POST',
      headers: copilotHeaders,
      body: JSON.stringify(openaiRequest),
    })

    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '')
      res.writeHead(upstream.status, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          type: 'error',
          error: {
            type: 'api_error',
            message: `Copilot API: ${upstream.status} ${text}`,
          },
        }),
      )
      return
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })

    // Emit Anthropic-format SSE from OpenAI SSE
    const reader = upstream.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const msgId = `msg_proxy_${Date.now()}`
    let contentBlockStarted = false
    let inputTokens = 0
    let outputTokens = 0

    // message_start
    const msgStart = {
      type: 'message_start',
      message: {
        id: msgId,
        type: 'message',
        role: 'assistant',
        content: [],
        model: params.model,
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      },
    }
    res.write(`event: message_start\ndata: ${JSON.stringify(msgStart)}\n\n`)

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const data = line.slice(6).trim()
          if (data === '[DONE]') continue

          let chunk: any
          try {
            chunk = JSON.parse(data)
          } catch {
            continue
          }

          const choice = chunk.choices?.[0]
          if (!choice) continue

          // Usage info
          if (chunk.usage) {
            inputTokens = chunk.usage.prompt_tokens || 0
            outputTokens = chunk.usage.completion_tokens || 0
          }

          // Text delta
          if (choice.delta?.content) {
            if (!contentBlockStarted) {
              contentBlockStarted = true
              res.write(
                `event: content_block_start\ndata: ${JSON.stringify({
                  type: 'content_block_start',
                  index: 0,
                  content_block: { type: 'text', text: '' },
                })}\n\n`,
              )
            }
            res.write(
              `event: content_block_delta\ndata: ${JSON.stringify({
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'text_delta', text: choice.delta.content },
              })}\n\n`,
            )
          }

          // Tool calls
          if (choice.delta?.tool_calls) {
            for (const tc of choice.delta.tool_calls) {
              if (tc.id) {
                // Close text block if open
                if (contentBlockStarted) {
                  res.write(
                    `event: content_block_stop\ndata: ${JSON.stringify({
                      type: 'content_block_stop',
                      index: 0,
                    })}\n\n`,
                  )
                  contentBlockStarted = false
                }
                res.write(
                  `event: content_block_start\ndata: ${JSON.stringify({
                    type: 'content_block_start',
                    index: tc.index + 1,
                    content_block: {
                      type: 'tool_use',
                      id: tc.id,
                      name: tc.function?.name || '',
                      input: {},
                    },
                  })}\n\n`,
                )
              }
              if (tc.function?.arguments) {
                res.write(
                  `event: content_block_delta\ndata: ${JSON.stringify({
                    type: 'content_block_delta',
                    index: tc.index + 1,
                    delta: {
                      type: 'input_json_delta',
                      partial_json: tc.function.arguments,
                    },
                  })}\n\n`,
                )
              }
            }
          }

          // Finish
          if (choice.finish_reason) {
            if (contentBlockStarted) {
              res.write(
                `event: content_block_stop\ndata: ${JSON.stringify({
                  type: 'content_block_stop',
                  index: 0,
                })}\n\n`,
              )
            }
          }
        }
      }
    } finally {
      reader.releaseLock()
    }

    // message_delta + message_stop
    res.write(
      `event: message_delta\ndata: ${JSON.stringify({
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: outputTokens },
      })}\n\n`,
    )
    res.write(
      `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
    )
    res.end()
    return
  }

  // ─── Non-streaming ───
  const upstream = await fetch(copilotUrl, {
    method: 'POST',
    headers: copilotHeaders,
    body: JSON.stringify(openaiRequest),
  })

  if (!upstream.ok) {
    const text = await upstream.text().catch(() => '')
    res.writeHead(upstream.status, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        type: 'error',
        error: {
          type: 'api_error',
          message: `Copilot API: ${upstream.status} ${text}`,
        },
      }),
    )
    return
  }

  const openaiResp: any = await upstream.json()
  const choice = openaiResp.choices?.[0]

  // Build Anthropic response
  const content: any[] = []
  if (choice?.message?.content) {
    content.push({ type: 'text', text: choice.message.content })
  }
  if (choice?.message?.tool_calls) {
    for (const tc of choice.message.tool_calls) {
      let input: any
      try {
        input = JSON.parse(tc.function.arguments)
      } catch {
        input = { raw: tc.function.arguments }
      }
      content.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.function.name,
        input,
      })
    }
  }

  const stopMap: Record<string, string> = {
    stop: 'end_turn',
    length: 'max_tokens',
    tool_calls: 'tool_use',
  }

  const anthropicResp = {
    id: openaiResp.id || `msg_proxy_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    content,
    model: params.model, // always return the original model Claude Code sent
    stop_reason: stopMap[choice?.finish_reason] || 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: openaiResp.usage?.prompt_tokens ?? 0,
      output_tokens: openaiResp.usage?.completion_tokens ?? 0,
    },
  }

  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(anthropicResp))
}

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', '*')

  if (req.method === 'OPTIONS') {
    res.writeHead(200)
    res.end()
    return
  }

  const url = req.url || '/'
  console.log(`[proxy] ${req.method} ${url}`)

  // Route: POST /v1/messages
  if (req.method === 'POST' && url.startsWith('/v1/messages')) {
    let body = ''
    req.on('data', chunk => (body += chunk))
    req.on('end', () => {
      handleMessagesCreate(req, res, body).catch(err => {
        console.error('Proxy error:', err)
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            type: 'error',
            error: { type: 'api_error', message: String(err) },
          }),
        )
      })
    })
    return
  }

  // Health check
  if (url === '/health' || url === '/') {
    const source = getCopilotGitHubTokenSource()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        status: 'ok',
        provider: 'github-copilot',
        tokenSource: source,
        authenticated: source !== 'none',
      }),
    )
    return
  }

  // Catch-all: return a minimal success for unknown Anthropic API paths
  // Claude Code probes various endpoints on startup (metrics, models, etc.)
  if (url.startsWith('/v1/') || url.startsWith('/api/')) {
    console.log(`[proxy] stub 200 for ${url}`)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
    return
  }

  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: 'Not found' }))
}

export function startProxy(port: number = DEFAULT_PORT): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer(handleRequest)
    server.on('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address() as any
      const actualPort = addr.port
      console.log(`🔗 Copilot proxy listening on http://127.0.0.1:${actualPort}`)
      console.log('')
      console.log('Connect Claude Code with:')
      console.log(`  ANTHROPIC_BASE_URL=http://127.0.0.1:${actualPort} \\`)
      console.log('  ANTHROPIC_API_KEY=copilot-proxy \\')
      console.log('  claude')
      resolve(actualPort)
    })
  })
}

// Auto-start when run directly
const port = parseInt(process.env.COPILOT_PROXY_PORT || String(DEFAULT_PORT), 10)
startProxy(port).catch(err => {
  console.error('Failed to start proxy:', err.message)
  process.exit(1)
})
