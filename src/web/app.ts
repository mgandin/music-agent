import type { Message, ToolCall } from 'ollama'
import type { ServerEvent } from '../server.ts'
import { parseMarkdown, type Block, type Inline } from './markdown.ts'

const byId = <T extends HTMLElement>(id: string, type: new () => T): T => {
  const element = document.getElementById(id)
  if (!(element instanceof type)) throw new Error(`Missing element #${id}`)
  return element
}

const scroller = byId('scroller', HTMLElement)
const welcome = byId('welcome', HTMLElement)
const conversation = byId('conversation', HTMLElement)
const announcer = byId('announcer', HTMLElement)
const form = byId('form', HTMLFormElement)
const input = byId('question', HTMLTextAreaElement)
const submit = byId('submit', HTMLButtonElement)
const reset = byId('reset', HTMLButtonElement)

let history: readonly Message[] = []
let currentReply: AbortController | undefined

const create = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  className: string,
  ...children: readonly (Node | string)[]
): HTMLElementTagNameMap[Tag] => {
  const element = document.createElement(tag)
  if (className) element.className = className
  element.append(...children)
  return element
}

const createLink = (url: string, text: string): HTMLAnchorElement => {
  const link = create('a', '', text)
  link.href = url
  link.target = '_blank'
  link.rel = 'noreferrer'
  return link
}

const renderInline = (part: Inline): Node | string => {
  if (part.type === 'link') return createLink(part.url, part.text)
  if (part.type === 'bold') return create('strong', '', part.text)
  if (part.type === 'italic') return create('em', '', part.text)
  return part.text
}

const renderBlock = (block: Block): Node =>
  block.type === 'paragraph'
    ? create('p', '', ...block.content.map(renderInline))
    : create(
        block.ordered ? 'ol' : 'ul',
        '',
        ...block.items.map((item) => create('li', '', ...item.map(renderInline))),
      )

const LOOKUPS: Readonly<Record<string, string>> = {
  search_artist: 'Looking up the artist',
  similar_artists: 'Finding similar artists',
  album_reviews: 'Reading album reviews',
  recommend_acclaimed_albums: 'Ranking albums by similar artists',
  best_albums_by_artist: "Ranking the artist's albums",
  artist_info: 'Looking up artist facts',
  recommend_by_genre: 'Finding artists by genre',
}

const describeLookup = ({ function: { name, arguments: args } }: ToolCall): string =>
  `${LOOKUPS[name] ?? name}: ${Object.values(args).join(', ')}`

/** "https://en.wikipedia.org/wiki/In_Rainbows" becomes "Wikipedia: In Rainbows". */
const describeSource = (url: string): string => {
  const { hostname, pathname } = new URL(url)
  const page = decodeURIComponent(pathname.split('/').at(-1) ?? '').replaceAll('_', ' ')
  if (hostname.endsWith('wikipedia.org')) return `Wikipedia: ${page}`
  if (hostname.endsWith('musicbrainz.org')) {
    return pathname.startsWith('/tag/') ? `MusicBrainz: ${page}` : 'MusicBrainz'
  }
  return hostname
}

/** Runs a change to the page, and follows the end of it unless the reader has scrolled up. */
const update = (change: () => void): void => {
  const isAtEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80
  change()
  if (isAtEnd) scroller.scrollTop = scroller.scrollHeight
}

const createAnswer = () => {
  const lookups = create('div', 'lookups', create('div', '', 'Thinking'))
  const body = create('div', '')
  const element = create('article', 'answer working', lookups, body)
  let text = ''
  let sources: ReadonlySet<string> = new Set()
  let hasLookup = false

  return {
    element,
    addText: (chunk: string) => {
      if (!hasLookup) lookups.replaceChildren()
      element.classList.remove('working')
      text += chunk
      body.replaceChildren(...parseMarkdown(text).map(renderBlock))
    },
    addLookup: (call: ToolCall) => {
      if (!hasLookup) lookups.replaceChildren()
      hasLookup = true
      if (text !== '') text += '\n'
      element.classList.add('working')
      lookups.append(create('div', '', describeLookup(call)))
    },
    addSources: (urls: readonly string[]) => {
      sources = new Set([...sources, ...urls])
    },
    finish: () => {
      element.classList.remove('working')
      if (sources.size === 0) return
      const links = [...sources].map((url) => createLink(url, describeSource(url)))
      element.append(create('div', 'sources', 'Sources: ', ...links))
    },
    fail: (message: string, isError: boolean) => {
      element.classList.remove('working')
      if (!hasLookup) lookups.replaceChildren()
      element.append(create('p', isError ? 'notice error' : 'notice', message))
    },
  }
}

const readEvents = async function* (response: Response): AsyncGenerator<ServerEvent> {
  if (!response.body) return
  let buffer = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop() ?? ''
    yield* lines.map((line): ServerEvent => JSON.parse(line))
  }
}

/** Shows the reply as it arrives and returns the messages it adds to the conversation. */
const receiveReply = async (
  messages: readonly Message[],
  answer: ReturnType<typeof createAnswer>,
  signal: AbortSignal,
): Promise<readonly Message[]> => {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
    signal,
  })
  if (!response.ok) throw new Error(await response.text())

  let added: readonly Message[] = []
  for await (const event of readEvents(response)) {
    if (event.type === 'text') update(() => answer.addText(event.text))
    else if (event.type === 'tool') update(() => answer.addLookup(event.call))
    else if (event.type === 'sources') answer.addSources(event.urls)
    else if (event.type === 'message') added = [...added, event.message]
    else if (event.type === 'error') throw new Error(event.message)
    else return added
  }
  throw new Error('The connection was lost before the end of the answer.')
}

const showBusy = (isBusy: boolean): void => {
  submit.textContent = isBusy ? 'Stop' : 'Send'
  announcer.textContent = isBusy ? 'Answering' : 'Answer finished'
}

/** Asks one question. A failed or stopped answer is not kept in the conversation. */
const ask = async (question: string): Promise<void> => {
  const messages: readonly Message[] = [...history, { role: 'user', content: question }]
  const answer = createAnswer()
  const controller = new AbortController()
  currentReply = controller
  welcome.hidden = true
  reset.hidden = false
  conversation.append(create('div', 'question', question), answer.element)
  scroller.scrollTop = scroller.scrollHeight
  showBusy(true)
  try {
    const added = await receiveReply(messages, answer, controller.signal)
    // A new conversation may have started in the meantime.
    if (controller.signal.aborted) return
    history = [...messages, ...added]
    update(answer.finish)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    update(() =>
      controller.signal.aborted
        ? answer.fail('Stopped.', false)
        : answer.fail(`Something went wrong: ${message}`, true),
    )
  } finally {
    if (currentReply === controller) {
      currentReply = undefined
      showBusy(false)
    }
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault()
  if (currentReply) return currentReply.abort()
  const question = input.value.trim()
  if (question === '') return
  input.value = ''
  void ask(question)
})

input.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  // While an answer is arriving, Enter must not stop it: only the button does.
  if (!currentReply) form.requestSubmit()
})

byId('examples', HTMLElement).addEventListener('click', ({ target }) => {
  if (target instanceof HTMLButtonElement && !currentReply) void ask(target.textContent)
})

reset.addEventListener('click', () => {
  currentReply?.abort()
  currentReply = undefined
  history = []
  conversation.replaceChildren()
  welcome.hidden = false
  reset.hidden = true
  showBusy(false)
  announcer.textContent = 'New conversation'
  input.focus()
})
