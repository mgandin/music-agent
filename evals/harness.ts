import type { Message } from 'ollama'
import { createHarness, type TranscriptEvent } from 'vitest-evals'
import { createChat, type Chat } from '../src/chat.ts'
import { config } from '../src/config.ts'
import { toolDefinitions } from '../src/tools.ts'
import { fakeTool } from './fixtures.ts'

/** What the user says, one message per turn. */
export type Conversation = readonly string[]

const askOnce = async (
  chat: Chat,
  history: readonly Message[],
  question: string,
  signal: AbortSignal,
): Promise<readonly Message[]> => {
  const messages: readonly Message[] = [...history, { role: 'user', content: question }]
  const events = await Array.fromAsync(chat.reply(messages, signal))
  return [...messages, ...events.flatMap((event) => (event.type === 'message' ? event.message : []))]
}

/** Converts the conversation to the format that vitest-evals reports and judges. */
const toTranscript = (messages: readonly Message[]): TranscriptEvent[] =>
  messages.flatMap(({ role, content, tool_calls = [] }, index): TranscriptEvent[] => {
    // Tool results are left out: they are the same fixtures for every run.
    if (role === 'tool') return []
    const speaker = role === 'user' ? 'user' : 'assistant'
    return [
      ...(content ? [{ type: 'message' as const, role: speaker, content } satisfies TranscriptEvent] : []),
      ...tool_calls.map((call, position) => ({
        type: 'tool_call' as const,
        id: `call_${index}_${position}`,
        name: call.function.name,
        arguments: call.function.arguments,
      })),
    ]
  })

/** Runs the real agent, with its real prompt, model and tool descriptions, but fake tool results. */
export const musicAgent = createHarness<Conversation, string>({
  name: `music-agent (${config.model})`,
  run: async ({ input, signal = new AbortController().signal }) => {
    const chat = createChat(config, { definitions: toolDefinitions, run: fakeTool })
    const messages = await input.reduce<Promise<readonly Message[]>>(
      async (history, question) => askOnce(chat, await history, question, signal),
      Promise.resolve([]),
    )
    return {
      output: messages.at(-1)?.content ?? '',
      events: toTranscript(messages),
      usage: { provider: 'ollama', model: config.model },
    }
  },
})
