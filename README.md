# Nolede

A news digest for New Zealand, for friends and family. A few times a day Nolede reads the public
feeds of New Zealand and world outlets, groups reports of the same event, and has Google's Gemini
(free tier) write a neutral headline, summary and paragraph for each story, linking back to the
outlets for the full reporting.

Sources: RNZ, Stuff, The Post, The Press, 1News, ODT, Newsroom, The Spinoff, interest.co.nz and
Waatea News; ABC (Australia), NPR, CBS News, PBS News, CNA, Euronews and the Japan Times.

Live at <https://nolede.satherley.org>.

## How it works

1. **Read feeds.** RSS/Atom (or, for The Spinoff, its sitemap), with an honest `NoledeBot` user
   agent. Article pages are read for their text where robots.txt allows; otherwise the feed's own
   text is used. A feed that fails, moves or blocks Nolede just gives nothing that update, and a site
   whose pages keep failing is left alone until the next one.
   Left out on purpose, because their published terms forbid summarising with AI or automated
   reading: NZ Herald and Newstalk ZB (NZME), BBC, Al Jazeera, DW, SBS, France 24, the Guardian and AP.
   A site can opt out at any time with `Content-Signal: ai-input=no` or by disallowing `NoledeBot`
   in its robots.txt; Nolede checks on every update.
2. **Summarise what's new.** Each article goes to Gemini once (results are kept by URL), twenty per
   request. With one grouping and one ranking request per update, a normal day is about 30 to 40
   requests.
   Summaries are written to be neutral: claims are attributed, loaded words are avoided, and opinion
   pieces are left out.
3. **Group the same event.** Gemini groups reports across outlets, because headlines differ too much
   for word matching. Earlier groupings are kept, so stories don't jump around between updates.
4. **Rank.** Once per update, every recent story goes to Gemini in one request, so it judges them
   against each other with the whole day as a baseline. It rates how much each matters to someone
   living in New Zealand (a world-changing event abroad still rates near the top), using fixed
   anchors so the numbers stay steady between days, and stories covered by more outlets get a boost. Importance is personal, so readers can turn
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
docker compose exec nolede node server/dist/cli.js regroup   # group duplicates and rank again (2 requests)
```

## Settings

| Variable | Default | |
|---|---|---|
| `GEMINI_API_KEY` | (none) | Free key. Without it Nolede shows the outlets' own summaries. |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` | Writes the summaries (the bulk of the requests). |
| `GEMINI_JUDGE_MODEL` | `gemini-flash-latest` | Groups duplicates and ranks: one request each per update. |
| `GEMINI_MAX_REQUESTS_PER_DAY` | `100` | Nolede's own safety cap. Google's free limits show in AI Studio. |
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
