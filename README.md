# Nolede

A news digest for New Zealand. A few times a day Nolede reads the public feeds of RNZ, Stuff,
the NZ Herald, 1News, the BBC, ABC, NPR and CBS, groups reports of the same event, and has
Google's Gemini (free tier) write a short headline, summary and paragraph for each story.

Live at <https://nolede.satherley.org>.

## How it works

1. **Read feeds.** RSS/Atom only, with an honest `NoledeBot` user agent. Article pages are read for
   their text where robots.txt allows; otherwise the feed's own text is used. Sites that refuse
   automated readers (the Guardian, AP) are left out rather than worked around.
2. **Summarise what's new.** Each article goes to Gemini once (results are kept by URL), eight per
   request, so a normal day is about 40 requests: far inside the free tier.
3. **Group the same event.** Gemini groups reports across outlets, because headlines differ too much
   for word matching. Earlier groupings are kept, so stories don't jump around between updates.
4. **Rank.** Gemini rates each story's impact and relevance to New Zealand against fixed anchors,
   and stories covered by more outlets get a boost. Importance is personal, so readers can turn
   sections up, down or off, drop outlets and mute words under **Tune** (saved in their browser).

If Gemini is unavailable (no key, the free daily limit, an outage) nothing breaks: stories appear
in the outlets' own words and are summarised at the next update.

## Running it

```bash
cp .env.example .env      # add a free key from https://aistudio.google.com/apikey
docker compose up -d      # http://127.0.0.1:3050
```

Development: `npm install`, a local MongoDB, then `npm run dev:server` and `npm run dev:client`
(http://localhost:5173).

Admin commands (inside the container; there is deliberately no web button for these):

```bash
docker compose exec nolede node server/dist/cli.js status    # counts and the last updates
docker compose exec nolede node server/dist/cli.js run       # update now
docker compose exec nolede node server/dist/cli.js rescore   # re-rate importance at the next update
```

## Settings

| Variable | Default | |
|---|---|---|
| `GEMINI_API_KEY` | (none) | Free key. Without it Nolede shows the outlets' own summaries. |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` | Any Gemini model your key can use. |
| `GEMINI_MAX_REQUESTS_PER_DAY` | `200` | Nolede's own cap, under the free tier's. |
| `CRON_SCHEDULE` | `30 6,12,17,21 * * *` | When to update, in `TIMEZONE`. Semicolon-separated for several. |
| `TIMEZONE` | `Pacific/Auckland` | |
| `MONGODB_URI` | `mongodb://localhost:27017/nolede` | Set by docker-compose. |

## Keeping itself tidy

- Articles are deleted 4 days after publication, stories 8 days after their last report and update
  records after 14 days (MongoDB TTL indexes).
- Container logs are capped at 3 × 10 MB each, and MongoDB runs with `--quiet` so it doesn't log
  every connection.
- No headless browser: the image is about 200 MB.

## Licence

Nolede Noncommercial Copyleft License: non-commercial use only, derivatives under the same terms.
See [LICENSE](LICENSE).
