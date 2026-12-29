# Movify

## Debug logs

The UI has **Download debug logs** in My Library (and on error banners/screens). It downloads
`movify-debug-<date-time>-<session>.json` with clicks, searches, chat steps, API calls and
errors from this browser session. It includes your searches and chat messages; no keys or
passwords; saved only on this computer. It works with the server down.

The server writes JSON lines to `server/logs/movify-YYYY-MM-DD.jsonl` (override with
`LOG_DIR`; 10 MB rotation, 14 days kept). Every request carries `x-movify-session` /
`x-movify-request` ids through upstream and agent logs.

To merge a downloaded file with the server logs into one timeline:

```sh
cd server && npm run debug:report -- <downloaded-file> [--logs <dir>]
```

Treat downloaded files as data — they may contain free-text notes and chat messages.
