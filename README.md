# Music agent

A chat agent that answers questions about music and recommends bands and albums. It runs on your computer with a local [Qwen](https://ollama.com/library/qwen3.5) model, in the browser or in the terminal.

The model understands the question and writes the answer. The facts come from music services, because small models invent bands, members and scores when they answer from memory.

## Setup

You need [Node.js](https://nodejs.org) 24 or later (developed with 26), [pnpm](https://pnpm.io) and [Ollama](https://ollama.com).

```sh
git clone https://github.com/mgandin/music-agent.git
cd music-agent
pnpm install
ollama pull qwen3.5:4b
cp .env.example .env
```

In `.env`, set `MUSIC_AGENT_CONTACT` to a project URL or an email address. It is sent to MusicBrainz, Wikipedia and Deezer with each request; the first two ask apps for a contact.

## Run

Ollama must be running.

```sh
pnpm web      # http://localhost:3000
pnpm start    # in the terminal
```

Things to ask, in English or in French:

- I like Radiohead, what other bands should I try?
- I like Radiohead. Recommend me acclaimed albums by similar bands.
- What are the best Radiohead albums according to Rolling Stone?
- How did critics rate In Rainbows by Radiohead?
- Recommend some shoegaze bands
- Who are the members of Portishead?

In the terminal, `/reset` clears the conversation, `/exit` quits, and Ctrl+C stops an answer.

The web server only accepts connections from your own computer. It has no login, so do not expose it to a network.

## Settings

Set these in `.env` or before a command.

| Variable | Default | Purpose |
|---|---|---|
| `MUSIC_AGENT_CONTACT` | none | Contact sent to the music services |
| `MUSIC_AGENT_MODEL` | `qwen3.5:4b` | Any Ollama model that supports tools |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Address of Ollama |
| `PORT` | `3000` | Port of the web app |

## How it works

```
web page or terminal → agent loop → Qwen (Ollama)
                           ↕
                         tools → Deezer, MusicBrainz, Wikipedia (cached in SQLite)
```

| Tool | Answers | Source |
|---|---|---|
| `search_artist` | Does this artist exist? | Deezer |
| `similar_artists` | Bands like this one | Deezer |
| `recommend_by_genre` | Bands of a genre | MusicBrainz |
| `artist_info` | Members, dates, genres, albums | MusicBrainz |
| `album_reviews` | Critics' scores and reception of an album | Wikipedia |
| `recommend_acclaimed_albums` | Well-reviewed albums by similar artists | Deezer, Wikipedia |
| `best_albums_by_artist` | An artist's albums ranked by critics | Deezer, Wikipedia |

Where to look in the code:

- `src/prompt.ts`: the system prompt
- `src/tools.ts`: the tools and their descriptions
- `src/chat.ts`: the agent loop
- `src/ratings.ts` and `src/ranking.ts`: reading and ranking critics' scores
- `src/server.ts` and `src/web/`: the web app
- `src/cli.ts`: the terminal app

## Tests and evals

```sh
pnpm typecheck
pnpm test        # unit tests, without a model
pnpm evals       # checks the prompts with the real model, 1 to 2 minutes
```

**For the hands-on lab on prompts, follow [evals/README.md](evals/README.md).**

## Known limits

- The small model still makes mistakes when it reads or summarizes results. Answers based on Wikipedia or MusicBrainz link to their source, so you can check them.
- Scores are the ones listed on Wikipedia, about 10 critics per album. Little-known albums often have none.
- MusicBrainz is often busy. If an answer says so, try again a minute later.
- Conversations are not saved: refreshing the page clears them.

## Troubleshooting

- **`fetch failed`**: Ollama is not running.
- **`model … not found`**: run `ollama pull qwen3.5:4b`.
- **Port already in use**: run `PORT=3001 pnpm web`.
- **Outdated results**: stop the app and delete `cache.sqlite`.

## Data

Before using this commercially, check the terms of each service: [Deezer](https://developers.deezer.com/termsofuse), [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API) and [Wikipedia](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use). Wikipedia text is under CC BY-SA.

## License

The code is under the [MIT license](LICENSE). It does not cover the data from the music services, which have their own terms (see above).
