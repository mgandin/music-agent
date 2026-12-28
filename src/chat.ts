import { Ollama, type Message, type Tool, type ToolCall } from 'ollama'
import { SYSTEM_PROMPT } from './prompt.ts'
import { runTool, sourcesOf, toolDefinitions } from './tools.ts'

export type ChatConfig = Readonly<{
  host: string
  model: string
}>

export type ChatEvent =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'tool'; call: ToolCall }>
  /** Pages the answer is based on, to be credited to the user. */
  | Readonly<{ type: 'sources'; urls: readonly string[] }>
  /** A complete message to append to the conversation history. */
  | Readonly<{ type: 'message'; message: Message }>

export type Chat = Readonly<{
  /** Streams the answer to the conversation. Throws when the signal is aborted. */
  reply: (history: readonly Message[], signal: AbortSignal) => AsyncGenerator<ChatEvent>
}>

const MAX_TOOL_ROUNDS = 5

/** The tools the model can call. Evals replace them to avoid real requests. */
export type ChatTools = Readonly<{
  definitions: readonly Tool[]
  run: (call: ToolCall, signal: AbortSignal) => Promise<unknown>
}>

const realTools: ChatTools = { definitions: toolDefinitions, run: runTool }

export const createChat = (
  { host, model }: ChatConfig,
  tools: ChatTools = realTools,
): Chat => ({
  reply: async function* (history, signal) {
    // The client's own abort() ignores requests that have not started streaming yet.
    const client = new Ollama({
      host,
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
        }),
    })
    let messages: readonly Message[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history,
    ]

    for (let round = 0; ; round++) {
      const stream = await client.chat({
        model,
        messages: [...messages],
        // Without tools, the last round has to produce an answer.
        tools: round < MAX_TOOL_ROUNDS ? [...tools.definitions] : [],
        stream: true,
        think: false,
        options: { num_ctx: 16384, temperature: 0.3 },
      })

      let content = ''
      let toolCalls: readonly ToolCall[] = []
      for await (const { message } of stream) {
        toolCalls = [...toolCalls, ...(message.tool_calls ?? [])]
        if (message.content) {
          content += message.content
          yield { type: 'text', text: message.content }
        }
      }

      const answer: Message = {
        role: 'assistant',
        content,
        ...(toolCalls.length > 0 && { tool_calls: [...toolCalls] }),
      }
      yield { type: 'message', message: answer }
      if (toolCalls.length === 0) return
      messages = [...messages, answer]

      for (const call of toolCalls) {
        yield { type: 'tool', call }
        const result = await tools.run(call, signal)
        yield { type: 'sources', urls: sourcesOf(result) }
        const message: Message = {
          role: 'tool',
          tool_name: call.function.name,
          content: JSON.stringify(result),
        }
        yield { type: 'message', message }
        messages = [...messages, message]
      }
    }
  },
})
