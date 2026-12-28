# Prompt evals lab

Unit tests check code. Evals check what the model does with our prompts.

This first eval, `tool-choice.eval.ts`, asks 16 questions and checks that the model
calls the right tool with the right arguments. It uses the real prompts and the real
model, but fake tool results (`fixtures.ts`), so it only needs Ollama.

## The prompts being tested

- `src/prompt.ts`: the system prompt.
- `src/tools.ts`: the description of each tool and of its arguments. These are prompts too.

## Commands

```sh
pnpm evals                       # all questions, once
pnpm evals -t "small talk"       # only the questions whose name contains this text
EVAL_RUNS=3 pnpm evals           # each question 3 times
pnpm evals:ui                    # details of the last run: transcripts, tool calls, reasons
MUSIC_AGENT_MODEL=<model> pnpm evals
```

Answers vary from one run to the next. Do not trust a single run: compare prompts with `EVAL_RUNS=3` or more.

## Exercises

Write down the score before and after each change, and undo the change before the next exercise.

1. **Baseline.** Run the evals. Which question fails, and what did the model do instead? Look in `pnpm evals:ui`.
2. **Does the system prompt matter?** Keep only its first two lines. Does tool choice get worse?
   What does this eval not tell you about the rules you removed?
3. **Do tool descriptions matter?** In `defineTool` (`src/tools.ts`), replace `description,` with
   `description: '',` inside `definition`. Which questions fail now?
4. **Add a question.** Add a case to `CASES`: a typo, another language, a follow-up. Try to find one that fails.
5. **Open challenge.** Make "albums by similar bands, according to one critic" pass 3 times out of 3 without
   breaking the others. These did not work with `qwen3.5:4b` (0 out of 3 each):
   - saying in the tool description that it also handles a single critic;
   - telling the model to call the tool once and to pass the critic;
   - adding a worked example to the system prompt;
   - forbidding `similar_artists` for questions about albums.

   Other ideas: rename or merge tools, turn on `think` in `src/chat.ts`, or try a larger model.

## Good habits

- Do not copy an eval question into the prompt: you would teach the answer, not improve the prompt.
- Read the transcript before changing the prompt. Sometimes the expectation is wrong, or a fake result is confusing.
- Turn every wrong answer you see in the app into a new case.

## Next evals to write

This one does not read the answers. The next could check that the scores in an answer are the ones the tool
returned, that it follows the language of the question, or that it recommends about 5 artists.
