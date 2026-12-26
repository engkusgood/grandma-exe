# 🧶 GRANDMA.EXE

**Your personal agent. She lives on a Fly.io Sprite. She knits your GitHub into a
sweater so ugly it needs its own postcode — then tells you exactly what to fix first.**

Built during **Fly.io Hack-mas** (26 Dec 2026 – 1 Jan 2027) for the
**Ugliest Sweater Award** — most gloriously tacky agent: interface, design, concept.
Grandma is all three, on purpose, with measurements.

## What she does

Give her a GitHub username and she knits, deterministically, from live data:

- **Languages → clashing rows** of yarn (each language keeps its real GitHub colour)
- **Stars → sequins**, forks → extra tassels
- **Open issues → moth holes**, and she ranks the three repos to darn first
  (open issues × attention) — the useful bit hiding inside the tinsel
- **Ugliness score /100**, computed from language clash, moth holes and sequins
- A **verdict in Grandma's voice**, written by a model reached through a
  **Sprites connector** (see below)
- **She remembers you.** Every sweater and every fridge-note is saved on the
  Sprite's persistent disk, which survives sleeps and restarts. Knit the same
  person twice and she compares sweaters.

Extras, because tacky is a discipline: blinking bulbs, tinsel borders, a
"squeeze the reindeer" button that plays a gloriously off-key jingle in
WebAudio, and a *make it tasteful (coward mode)* toggle.

## Hack-mas requirements, and how they're met

| Requirement | How |
|---|---|
| Personal agent | GRANDMA.EXE: persistent memory, per-person history, fridge notes, one clear next action per sweater |
| Runs on a Sprite | Zero-dependency Node server (`server.js` + `index.html`) running as a service on a Fly.io Sprite, public HTTPS URL |
| Uses ≥1 Sprites connector | **Google Drive / Box connector** (OAuth) — every finished pattern is filed via the connector; Gemini connector writes the verdict; GitHub connector for yarn when configured. At runtime the agent discovers gateways with `sprite-env connectors find <provider> --json` and calls them with **no Authorization header** — the gateway attaches the credential. No token/key ever enters the Sprite: not in env, not in code, nothing to leak. |
| Built during Hack-mas | First built and committed 26 Dec 2026, day one of the event |
| One entry | This is the one. Grandma does not share. |

If the connector is unreachable (e.g. running this repo locally), Grandma falls
back to her own knitting-basket verdict generator and **labels it as such** in
the UI and API (`verdict_source`). `GET /api/health` reports live connector
status, so judges can verify the connector path in one request.

## Run it

```sh
node server.js          # PORT env, default 8080
node test.js            # deterministic-knit + scoring tests
```

No dependencies. Node ≥ 18 (uses global `fetch`).

On a Sprite: connect the Google Drive (or Box) connector for the organization,
grant this Sprite access (name prefix / label / allow-all), then run the
server as a Sprite service on port 8080. Optionally set
`OPENROUTER_GATEWAY_URL` / `OPENROUTER_MODEL` to override discovery/model.

## API

- `GET /` — the sweater parlour
- `GET /api/health` — agent + connector status + memory size
- `POST /api/knit {"username":"torvalds"}` — sweater, score, verdict, priorities, memory note
- `POST /api/remember {"note":"…"}` — pin a note to the fridge (persistent)

## Why it should win Ugliest Sweater

Most tacky entries are a skin. Grandma's tackiness is **load-bearing**: the
clash is your actual language mix, the sequins are your actual stars, the moth
holes are your actual open issues, and the score is computed, reproducible,
and comparable across visits because she remembers. It is a personal agent
you would genuinely run every Monday — wearing the sweater is just the price
of admission.
