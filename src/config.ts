import type { ChatConfig } from './chat.ts'

export const config: ChatConfig = {
  host: process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434',
  model: process.env.MUSIC_AGENT_MODEL ?? 'qwen3.5:4b',
}

export const describeFailure = (error: unknown): string =>
  `${error instanceof Error ? error.message : String(error)} (model ${config.model} at ${config.host})`
