import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { json } from 'node:stream/consumers'
import { z } from 'zod'
import { createChat, type ChatEvent } from './chat.ts'
import { config, describeFailure } from './config.ts'
import { contact } from './http.ts'

/** What the page receives, one JSON object per line. A reply without "done" was cut short. */
export type ServerEvent =
  | ChatEvent
  | Readonly<{ type: 'done' }>
  | Readonly<{ type: 'error'; message: string }>

const PORT = Number(process.env.PORT ?? 3000)
const MAX_BODY_BYTES = 1_000_000
const WEB_DIRECTORY = join(import.meta.dirname, 'web')

const PAGE_FILES: Readonly<Record<string, Readonly<{ file: string; type: string }>>> = {
  '/': { file: 'index.html', type: 'text/html' },
  '/style.css': { file: 'style.css', type: 'text/css' },
  '/app.ts': { file: 'app.ts', type: 'text/javascript' },
  '/markdown.ts': { file: 'markdown.ts', type: 'text/javascript' },
}

// The page keeps the conversation and sends it back whole. It cannot set the system prompt.
const ChatRequest = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant', 'tool']),
        content: z.string(),
        tool_name: z.string().optional(),
        tool_calls: z
          .array(
            z.object({
              function: z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()) }),
            }),
          )
          .optional(),
      }),
    )
    .min(1),
})

const chat = createChat(config)

const sendText = (response: ServerResponse, status: number, text: string): void => {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text)
}

const sendPageFile = async (response: ServerResponse, path: string): Promise<void> => {
  const page = PAGE_FILES[path]
  if (!page) return sendText(response, 404, 'Not found')
  const source = await readFile(join(WEB_DIRECTORY, page.file), 'utf8')
  response
    .writeHead(200, {
      'Content-Type': `${page.type}; charset=utf-8`,
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    })
    .end(page.file.endsWith('.ts') ? stripTypeScriptTypes(source) : source)
}

const sendReply = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
  // Browsers only let other sites send this type after asking, which this server never allows.
  if (!request.headers['content-type']?.startsWith('application/json')) {
    return sendText(response, 415, 'Expected application/json')
  }
  if (!(Number(request.headers['content-length']) <= MAX_BODY_BYTES)) {
    return sendText(response, 413, 'Conversation too long')
  }
  const body = ChatRequest.safeParse(await json(request).catch(() => undefined))
  if (!body.success) return sendText(response, 400, z.prettifyError(body.error))

  // Closing the connection, with the Stop button for example, also stops the model.
  const controller = new AbortController()
  response.once('close', () => controller.abort())

  const send = (event: ServerEvent): void => {
    response.write(`${JSON.stringify(event)}\n`)
  }
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
  try {
    const messages = body.data.messages.map(({ tool_name, tool_calls, ...message }) => ({
      ...message,
      ...(tool_name !== undefined && { tool_name }),
      ...(tool_calls !== undefined && { tool_calls }),
    }))
    for await (const event of chat.reply(messages, controller.signal)) send(event)
    send({ type: 'done' })
  } catch (error) {
    if (!controller.signal.aborted) send({ type: 'error', message: describeFailure(error) })
  }
  response.end()
}

const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
  // Refuses other host names, so that a website cannot reach this server through its own domain.
  const allowedHosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`]
  if (!allowedHosts.includes(request.headers.host ?? '')) return sendText(response, 403, 'Forbidden')

  const path = new URL(request.url ?? '/', 'http://localhost').pathname
  if (request.method === 'GET') return sendPageFile(response, path)
  if (request.method === 'POST' && path === '/api/chat') return sendReply(request, response)
  sendText(response, 404, 'Not found')
}

const server = createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    console.error(error)
    if (response.headersSent) response.destroy()
    else sendText(response, 500, 'Internal error')
  })
})

server.once('error', (error: NodeJS.ErrnoException) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `Port ${PORT} is already in use. Choose another one, for example: PORT=3001 pnpm web`
      : error.message,
  )
  process.exitCode = 1
})

// Only reachable from this computer.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Music agent (${config.model}): http://localhost:${PORT}`)
  if (!contact) console.log('Note: set MUSIC_AGENT_CONTACT in .env (see .env.example).')
})
