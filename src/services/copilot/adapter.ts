/**
 * Message Format Adapter: Anthropic SDK ↔ OpenAI API
 *
 * The GitHub Copilot API is OpenAI-compatible. This adapter translates
 * between the Anthropic SDK message format used internally by Claude Code
 * and the OpenAI Chat Completions format used by the Copilot API.
 *
 * Key translations:
 * - Anthropic content blocks → OpenAI message content
 * - Anthropic tool_use → OpenAI tool_calls
 * - Anthropic tool_result → OpenAI tool messages
 * - Streaming: Anthropic server-sent events → OpenAI SSE
 */

import type Anthropic from '@anthropic-ai/sdk'

// ─── OpenAI types (subset needed for Copilot API) ───

export interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: OpenAIToolCall[]
  tool_call_id?: string
  name?: string
}

export interface OpenAIToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface OpenAITool {
  type: 'function'
  function: {
    name: string
    description?: string
    parameters?: Record<string, unknown>
  }
}

export interface OpenAIChatCompletionRequest {
  model: string
  messages: OpenAIChatMessage[]
  tools?: OpenAITool[]
  max_tokens?: number
  temperature?: number
  stream?: boolean
  top_p?: number
  stop?: string | string[]
}

export interface OpenAIChatCompletionResponse {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    message: {
      role: string
      content: string | null
      tool_calls?: OpenAIToolCall[]
    }
    finish_reason: string | null
  }>
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}

export interface OpenAIStreamChunk {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    delta: {
      role?: string
      content?: string | null
      tool_calls?: Array<{
        index: number
        id?: string
        type?: string
        function?: {
          name?: string
          arguments?: string
        }
      }>
    }
    finish_reason: string | null
  }>
}

// ─── Conversion: Anthropic → OpenAI ───

/**
 * Convert Anthropic system prompt blocks to an OpenAI system message.
 */
export function convertSystemPrompt(
  system:
    | string
    | Anthropic.Messages.TextBlockParam[]
    | undefined,
): OpenAIChatMessage | null {
  if (!system) return null

  if (typeof system === 'string') {
    return { role: 'system', content: system }
  }

  // Array of text blocks → concatenate
  const text = system
    .filter(
      (block): block is Anthropic.Messages.TextBlockParam =>
        block.type === 'text',
    )
    .map(block => block.text)
    .join('\n\n')

  return text ? { role: 'system', content: text } : null
}

/**
 * Convert Anthropic messages to OpenAI chat messages.
 */
export function convertMessages(
  messages: Anthropic.Messages.MessageParam[],
): OpenAIChatMessage[] {
  const result: OpenAIChatMessage[] = []

  for (const msg of messages) {
    if (msg.role === 'user') {
      result.push(...convertUserMessage(msg))
    } else if (msg.role === 'assistant') {
      result.push(...convertAssistantMessage(msg))
    }
  }

  return result
}

function convertUserMessage(
  msg: Anthropic.Messages.MessageParam,
): OpenAIChatMessage[] {
  const results: OpenAIChatMessage[] = []

  if (typeof msg.content === 'string') {
    results.push({ role: 'user', content: msg.content })
    return results
  }

  // Content blocks array
  const textParts: string[] = []
  const toolResults: OpenAIChatMessage[] = []

  for (const block of msg.content) {
    if (block.type === 'text') {
      textParts.push(block.text)
    } else if (block.type === 'image') {
      // Skip images for Copilot API (or convert to description)
      textParts.push('[Image content omitted - not supported by this model]')
    } else if (block.type === 'tool_result') {
      // Tool results become separate tool messages in OpenAI format
      const content =
        typeof block.content === 'string'
          ? block.content
          : Array.isArray(block.content)
            ? block.content
                .filter((b: any) => b.type === 'text')
                .map((b: any) => b.text)
                .join('\n')
            : ''

      toolResults.push({
        role: 'tool',
        tool_call_id: block.tool_use_id,
        content: content || '',
      })
    }
  }

  // Emit tool results first (they must follow assistant tool_calls)
  if (toolResults.length > 0) {
    results.push(...toolResults)
  }

  // Then emit any text content as a user message
  if (textParts.length > 0) {
    results.push({ role: 'user', content: textParts.join('\n') })
  }

  return results
}

function convertAssistantMessage(
  msg: Anthropic.Messages.MessageParam,
): OpenAIChatMessage[] {
  if (typeof msg.content === 'string') {
    return [{ role: 'assistant', content: msg.content }]
  }

  const textParts: string[] = []
  const toolCalls: OpenAIToolCall[] = []

  for (const block of msg.content) {
    if (block.type === 'text') {
      textParts.push(block.text)
    } else if (block.type === 'thinking') {
      // Include thinking as text prefix (for reasoning models)
      if ('thinking' in block && block.thinking) {
        textParts.push(`<thinking>${block.thinking}</thinking>`)
      }
    } else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id,
        type: 'function',
        function: {
          name: block.name,
          arguments: JSON.stringify(block.input),
        },
      })
    }
  }

  const message: OpenAIChatMessage = {
    role: 'assistant',
    content: textParts.length > 0 ? textParts.join('\n') : null,
  }

  if (toolCalls.length > 0) {
    message.tool_calls = toolCalls
  }

  return [message]
}

/**
 * Convert Anthropic tool definitions to OpenAI tool format.
 */
export function convertTools(
  tools: Anthropic.Messages.Tool[] | undefined,
): OpenAITool[] | undefined {
  if (!tools?.length) return undefined

  return tools.map(tool => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: tool.input_schema as Record<string, unknown>,
    },
  }))
}

// ─── Conversion: OpenAI → Anthropic ───

/**
 * Convert OpenAI chat completion response to Anthropic message response.
 */
export function convertOpenAIResponseToAnthropic(
  response: OpenAIChatCompletionResponse,
): Anthropic.Messages.Message {
  const choice = response.choices[0]
  if (!choice) {
    throw new Error('No choices in OpenAI response')
  }

  const content: Anthropic.Messages.ContentBlock[] = []

  // Convert text content
  if (choice.message.content) {
    content.push({
      type: 'text',
      text: choice.message.content,
    } as Anthropic.Messages.TextBlock)
  }

  // Convert tool calls
  if (choice.message.tool_calls) {
    for (const toolCall of choice.message.tool_calls) {
      let input: Record<string, unknown>
      try {
        input = JSON.parse(toolCall.function.arguments)
      } catch {
        input = { raw: toolCall.function.arguments }
      }

      content.push({
        type: 'tool_use',
        id: toolCall.id,
        name: toolCall.function.name,
        input,
      } as Anthropic.Messages.ToolUseBlock)
    }
  }

  const stopReason = convertStopReason(choice.finish_reason)

  return {
    id: response.id,
    type: 'message',
    role: 'assistant',
    content,
    model: response.model,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: response.usage?.prompt_tokens ?? 0,
      output_tokens: response.usage?.completion_tokens ?? 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  } as Anthropic.Messages.Message
}

function convertStopReason(
  finishReason: string | null,
): Anthropic.Messages.Message['stop_reason'] {
  switch (finishReason) {
    case 'stop':
      return 'end_turn'
    case 'length':
      return 'max_tokens'
    case 'tool_calls':
      return 'tool_use'
    default:
      return 'end_turn'
  }
}

// ─── Request Building ───

/**
 * Build an OpenAI-compatible request from Anthropic message.create parameters.
 */
export function buildOpenAIRequest(params: {
  model: string
  messages: Anthropic.Messages.MessageParam[]
  system?:
    | string
    | Anthropic.Messages.TextBlockParam[]
  tools?: Anthropic.Messages.Tool[]
  max_tokens?: number
  temperature?: number
  stream?: boolean
  top_p?: number
  stop_sequences?: string[]
}): OpenAIChatCompletionRequest {
  const openaiMessages: OpenAIChatMessage[] = []

  // System prompt
  const systemMsg = convertSystemPrompt(params.system)
  if (systemMsg) {
    openaiMessages.push(systemMsg)
  }

  // Conversation messages
  openaiMessages.push(...convertMessages(params.messages))

  return {
    model: params.model,
    messages: openaiMessages,
    tools: convertTools(params.tools),
    max_tokens: params.max_tokens,
    temperature: params.temperature,
    stream: params.stream,
    top_p: params.top_p,
    stop: params.stop_sequences,
  }
}
