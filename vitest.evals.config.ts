import { existsSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

if (existsSync('.env')) process.loadEnvFile('.env')

export default defineConfig({
  test: {
    include: ['evals/**/*.eval.ts'],
    // The first question also waits for the model to load.
    testTimeout: 120_000,
    reporters: ['vitest-evals/reporter', 'json'],
    outputFile: { json: 'eval-results/results.json' },
    env: { MUSIC_AGENT_CACHE: ':memory:' },
  },
})
