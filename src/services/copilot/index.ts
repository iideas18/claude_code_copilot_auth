/**
 * Copilot API Client.
 *
 * Wraps the OpenAI-compatible Copilot API with the same interface
 * expected by Claude Code's main loop. Uses the adapter layer to
 * translate between Anthropic and OpenAI message formats.
 */

import type Anthropic from '@anthropic-ai/sdk'
import { getCopilotGitHubToken } from './storage.js'
import { resolveCopilotApiToken, type CopilotApiToken } from './token.js'
import {
  buildOpenAIRequest,
  convertOpenAIResponseToAnthropic,
  type OpenAIChatCompletionResponse,
  type OpenAIStreamChunk,
} from './adapter.js'

/**
 * Check if the Copilot provider is enabled.
 */
export function isCopilotEnabled(): boolean {
  // Explicit env var
  if (
    process.env.CLAUDE_CODE_USE_COPILOT === '1' ||
    process.env.CLAUDE_CODE_USE_COPILOT === 'true'
  ) {
    return true
  }

  // Implicit: COPILOT_GITHUB_TOKEN set
  if (process.env.COPILOT_GITHUB_TOKEN) {
    return true
  }

  return false
}

/**
 * Get a valid Copilot API token, exchanging GitHub token if needed.
 */
async function getValidCopilotToken(): Promise<CopilotApiToken> {
  const githubToken = getCopilotGitHubToken()
  if (!githubToken) {
    throw new Error(
      'No GitHub token found. Please run /copilot-login or set COPILOT_GITHUB_TOKEN environment variable.',
    )
  }
  return resolveCopilotApiToken(githubToken)
}

/**
 * Make a non-streaming chat completion request to the Copilot API.
 */
export async function copilotChatCompletion(params: {
  model: string
  messages: Anthropic.Messages.MessageParam[]
  system?: string | Anthropic.Messages.TextBlockParam[]
  tools?: Anthropic.Messages.Tool[]
  max_tokens?: number
  temperature?: number
}): Promise<Anthropic.Messages.Message> {
  const copilotToken = await getValidCopilotToken()

  const request = buildOpenAIRequest({
    ...params,
    stream: false,
  })

  const response = await fetch(
    `${copilotToken.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${copilotToken.token}`,
        'User-Agent': 'claude-code-copilot/0.1.0',
        'Editor-Version': 'claude-code-copilot/0.1.0',
        'Copilot-Integration-Id': 'claude-code-copilot',
      },
      body: JSON.stringify(request),
    },
  )

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(
      `Copilot API error: ${response.status} ${response.statusText}${text ? ` - ${text}` : ''}`,
    )
  }

  const data = (await response.json()) as OpenAIChatCompletionResponse
  return convertOpenAIResponseToAnthropic(data)
}

/**
 * Make a streaming chat completion request to the Copilot API.
 * Returns an async iterable of Anthropic-compatible server-sent events.
 */
export async function* copilotChatCompletionStream(params: {
  model: string
  messages: Anthropic.Messages.MessageParam[]
  system?: string | Anthropic.Messages.TextBlockParam[]
  tools?: Anthropic.Messages.Tool[]
  max_tokens?: number
  temperature?: number
}): AsyncGenerator<Anthropic.Messages.RawMessageStreamEvent> {
  const copilotToken = await getValidCopilotToken()

  const request = buildOpenAIRequest({
    ...params,
    stream: true,
  })

  const response = await fetch(
    `${copilotToken.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${copilotToken.token}`,
        'User-Agent': 'claude-code-copilot/0.1.0',
        'Editor-Version': 'claude-code-copilot/0.1.0',
        'Copilot-Integration-Id': 'claude-code-copilot',
      },
      body: JSON.stringify(request),
    },
  )

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(
      `Copilot API stream error: ${response.status} ${response.statusText}${text ? ` - ${text}` : ''}`,
    )
  }

  if (!response.body) {
    throw new Error('No response body for stream')
  }

  // Emit message_start
  yield {
    type: 'message_start',
    message: {
      id: `msg_copilot_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      content: [],
      model: params.model,
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    },
  } as any

  // Parse SSE stream
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let contentBlockStarted = false
  let toolCallIndex = -1
  const toolCallIds: Map<number, string> = new Map()
  const toolCallNames: Map<number, string> = new Map()
  const toolCallArgs: Map<number, string> = new Map()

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
        if (data === '[DONE]') {
          // Flush any pending tool calls
          for (const [idx, id] of toolCallIds) {
            yield {
              type: 'content_block_stop',
              index: idx + 1,
            } as any
          }
          continue
        }

        let chunk: OpenAIStreamChunk
        try {
          chunk = JSON.parse(data) as OpenAIStreamChunk
        } catch {
          continue
        }

        const choice = chunk.choices[0]
        if (!choice) continue

        // Handle text content
        if (choice.delta.content) {
          if (!contentBlockStarted) {
            contentBlockStarted = true
            yield {
              type: 'content_block_start',
              index: 0,
              content_block: { type: 'text', text: '' },
            } as any
          }
          yield {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: choice.delta.content },
          } as any
        }

        // Handle tool calls
        if (choice.delta.tool_calls) {
          for (const tc of choice.delta.tool_calls) {
            if (tc.id) {
              // New tool call starting
              if (contentBlockStarted && toolCallIndex === -1) {
                yield { type: 'content_block_stop', index: 0 } as any
              }
              toolCallIndex = tc.index
              toolCallIds.set(tc.index, tc.id)
              if (tc.function?.name) {
                toolCallNames.set(tc.index, tc.function.name)
              }
              toolCallArgs.set(tc.index, '')

              yield {
                type: 'content_block_start',
                index: tc.index + 1,
                content_block: {
                  type: 'tool_use',
                  id: tc.id,
                  name: tc.function?.name || '',
                  input: {},
                },
              } as any
            }

            if (tc.function?.arguments) {
              const existing = toolCallArgs.get(tc.index) || ''
              toolCallArgs.set(tc.index, existing + tc.function.arguments)

              yield {
                type: 'content_block_delta',
                index: tc.index + 1,
                delta: {
                  type: 'input_json_delta',
                  partial_json: tc.function.arguments,
                },
              } as any
            }
          }
        }

        // Handle finish
        if (choice.finish_reason) {
          if (contentBlockStarted && toolCallIndex === -1) {
            yield { type: 'content_block_stop', index: 0 } as any
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  // Emit message_delta (stop)
  yield {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 0 },
  } as any

  // Emit message_stop
  yield { type: 'message_stop' } as any
}

// Re-export key types and functions
export { getCopilotGitHubToken, hasCopilotGitHubToken } from './storage.js'
export { resolveCopilotApiToken } from './token.js'
export { requestDeviceCode, pollForAccessToken } from './auth.js'
