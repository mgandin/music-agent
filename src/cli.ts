import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'
import type { Message, ToolCall } from 'ollama'
import { createChat } from './chat.ts'
import { config, describeFailure } from './config.ts'
import { contact } from './http.ts'

const chat = createChat(config)
const terminal = createInterface({ input: stdin, output: stdout, prompt: '\nyou> ' })

let history: readonly Message[] = []
let currentReply: AbortController | undefined
let isClosed = false

const describeError = (error: unknown): string =>
  error instanceof Error && error.name === 'AbortError'
    ? '[stopped]'
    : `[error] ${describeFailure(error)}`

const describeCall = ({ function: { name, arguments: args } }: ToolCall): string =>
  `[${name}: ${Object.values(args).join(', ')}]`

/** Prints the reply as it arrives and returns the messages it adds to the conversation. */
const printReply = async (
  messages: readonly Message[],
  signal: AbortSignal,
): Promise<readonly Message[]> => {
  let added: readonly Message[] = []
  let sources: ReadonlySet<string> = new Set()
  for await (const event of chat.reply(messages, signal)) {
    if (event.type === 'text') stdout.write(event.text)
    else if (event.type === 'tool') stdout.write(`${describeCall(event.call)}\n`)
    else if (event.type === 'sources') sources = new Set([...sources, ...event.urls])
    else added = [...added, event.message]
  }
  sources.forEach((url) => stdout.write(`\nSource: ${url}`))
  return added
}

/** Answers one question. A failed or stopped turn leaves the history unchanged. */
const ask = async (question: string): Promise<void> => {
  const messages: readonly Message[] = [...history, { role: 'user', content: question }]
  const controller = new AbortController()
  currentReply = controller
  try {
    stdout.write('\nagent> ')
    history = [...messages, ...(await printReply(messages, controller.signal))]
    stdout.write('\n')
  } catch (error) {
    stdout.write(`\n${describeError(error)}\n`)
  } finally {
    currentReply = undefined
  }
}

// Piped input can close the terminal while buffered lines are still being answered.
terminal.once('close', () => {
  isClosed = true
})

const showPrompt = (): void => {
  if (!isClosed) terminal.prompt()
}

// Ctrl+C stops the current reply, or quits when idle.
terminal.on('SIGINT', () => (currentReply ? currentReply.abort() : terminal.close()))

stdout.write(`Music agent (${config.model}). Commands: /reset, /exit\n`)
if (!contact) stdout.write('Note: set MUSIC_AGENT_CONTACT in .env (see .env.example).\n')
showPrompt()

for await (const line of terminal) {
  const input = line.trim()
  if (input === '/exit') break
  if (input === '/reset') {
    history = []
    stdout.write('Conversation cleared.\n')
  } else if (input !== '') {
    await ask(input)
  }
  showPrompt()
}

terminal.close()
