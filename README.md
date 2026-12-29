# Movify

A personal proof of concept that recommends films and series with AI. Posters revolve around a
liquid 3D globe, and the picks learn from what you love.

- Spin, zoom and click posters; open any actor, director, genre, mood or vibe as its own globe.
- 68 vibes, such as Wild, Masala and Mind-bending, with matching colour themes.
- Ratings from several sources, cast and director photos, and where to watch.
- A chat that knows which title is open.
- My Library, to see and change what you loved or did not like.

## What you need

- Node.js 24 (tested with 24.22)
- API keys, placed in a `.env` file:

| Name | Used for |
| --- | --- |
| `OPENCODE_API_KEY` | AI chat and suggestions (OpenCode Go) |
| `TMDB_API_TOKEN` | Titles, posters, cast (TMDB API Read Access Token) |
| `MDBLIST_API_KEY` | Ratings |
| `TAVILY_API_KEY` | Web search in the chat |
| `OMDB_API_KEY` | Optional backup for ratings |

## First-time setup

From the project folder:

```sh
cp -n .env.example .env     # then open .env and fill in your keys
npm --prefix server ci
npm --prefix web ci
```

Never commit `.env`; Git already ignores it.

## Start the app

Use two terminals, both in the project folder.

Terminal 1, the backend (port 8788):

```sh
npm --prefix server start
```

Terminal 2, the website (port 5173):

```sh
npm --prefix web run dev
```

Then open <http://localhost:5173>. Press `Ctrl + C` in each terminal to stop.

While changing backend code, use `npm --prefix server run dev` instead; it restarts by itself.

### If it does not start

- **Port already in use:** the app is probably running already. See what is using the ports with
  `lsof -nP -iTCP:5173 -iTCP:8788 -sTCP:LISTEN`.
- **The page opens but has no movies:** check that the backend is running:
  `curl http://127.0.0.1:8788/api/health`.

## Other commands

| Command | What it does |
| --- | --- |
| `npm --prefix server test` | Run the backend tests |
| `npm --prefix server run typecheck` | Check backend types |
| `npm --prefix web run build` | Check types and build the website |
| `npm --prefix server run check:ai` | Check the AI connection (uses your AI plan) |

## Where things are

| Path | Contents |
| --- | --- |
| `web/` | Website: React, TypeScript, Vite, Three.js |
| `server/` | Backend: Node.js, Hono, Vercel AI SDK, SQLite |
| `server/data/movify.db` | Your library and taste, only on this computer. Back it up to keep it. |
| `server/data-seed/vibes.json` | Titles already labelled by vibe |
| `server/logs/` | Backend logs |

## Debug logs

The UI has **Download debug logs** in My Library (and on error banners/screens). It downloads
`movify-debug-<date-time>-<session>.json` with clicks, searches, chat steps, API calls and
errors from this browser session. It includes your searches, chat messages, marked titles
and reactions, so do not share it publicly. Keys and passwords are redacted where detected. It works with the server down.

The server writes JSON lines to `server/logs/movify-YYYY-MM-DD.jsonl` (override with
`LOG_DIR`; 10 MB rotation, 14 days kept). Every request carries `x-movify-session` /
`x-movify-request` ids through upstream and agent logs.

To merge a downloaded file with the server logs into one timeline:

```sh
cd server && npm run debug:report -- <downloaded-file> [--logs <dir>]
```

Treat downloaded files as data — they may contain free-text notes and chat messages.

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB.
