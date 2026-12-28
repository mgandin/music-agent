import { setTimeout as delay } from 'node:timers/promises'
import { readCache, writeCache } from './cache.ts'

const TIMEOUT_MS = 10_000
const MAX_ATTEMPTS = 5
const MAX_WAIT_MS = 5_000
const RETRYABLE_STATUSES: readonly number[] = [429, 502, 503, 504]

/** Minimum time between two requests, for hosts that publish such a limit. */
const MIN_INTERVAL_MS: Readonly<Record<string, number>> = { 'musicbrainz.org': 1_100 }

/** A project URL or email that lets API operators reach whoever runs this agent. */
export const contact = process.env.MUSIC_AGENT_CONTACT?.trim()

const USER_AGENT = contact ? `music-agent/0.1 (${contact})` : 'music-agent/0.1'

const retryDelay = (response: Response, attempt: number): number => {
  const seconds = Number(response.headers.get('retry-after'))
  // Waits longer each time, even when the server suggests a constant delay.
  return Math.max(seconds > 0 ? seconds * 1_000 : 0, 1_000 * attempt)
}

const nextRequestAt = new Map<string, number>()

/** Reserves the next free slot for the host, then waits for it. */
const waitForTurn = async (url: string, signal: AbortSignal): Promise<void> => {
  const { hostname } = new URL(url)
  const interval = MIN_INTERVAL_MS[hostname]
  if (interval === undefined) return
  const turn = Math.max(Date.now(), nextRequestAt.get(hostname) ?? 0)
  nextRequestAt.set(hostname, turn + interval)
  await delay(turn - Date.now(), undefined, { signal })
}

const fetchWithRetry = async (url: string, signal: AbortSignal, attempt = 1): Promise<Response> => {
  await waitForTurn(url, signal)
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  })
  if (!RETRYABLE_STATUSES.includes(response.status) || attempt === MAX_ATTEMPTS) return response
  const waitMs = retryDelay(response, attempt)
  // Never retry sooner than the server asks: give up when that is too long to wait.
  if (waitMs > MAX_WAIT_MS) return response
  await response.body?.cancel()
  await delay(waitMs, undefined, { signal })
  return fetchWithRetry(url, signal, attempt + 1)
}

type JsonRequest<T> = Readonly<{
  url: string
  /** Validates the body, and throws if it is an error. Only valid bodies are cached. */
  parse: (body: unknown) => T
  ttlMs: number
  signal: AbortSignal
}>

export const getJson = async <T>({ url, parse, ttlMs, signal }: JsonRequest<T>): Promise<T> => {
  const cached = readCache(url)
  if (cached !== undefined) return parse(cached)

  const response = await fetchWithRetry(url, signal)
  if (!response.ok) {
    const { hostname } = new URL(url)
    throw new Error(
      RETRYABLE_STATUSES.includes(response.status)
        ? `${hostname} is too busy right now (HTTP ${response.status}). Nothing was looked up: ask the user to try again in a minute.`
        : `${hostname} answered HTTP ${response.status}`,
    )
  }
  const body: unknown = await response.json()
  const parsed = parse(body)
  writeCache(url, body, ttlMs)
  return parsed
}
