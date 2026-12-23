# BidGate web app

The site at **https://bidgate.amplify.app**: a homepage and a demo that checks six real public US construction bids against a contractor's company profile and answers GO, CONDITIONAL GO or NO-GO, with the page behind every answer.

## Run it on your computer
Needs Node 22.12 or newer.

```bash
cd web
npm ci
npm run dev
```

Open http://localhost:3000. No AWS account is needed. Waitlist sign-ups are saved to `web/.data/waitlist.jsonl`, which git ignores.

Checks: `npx tsc --noEmit -p .`, `npx eslint src`, `npm run build`.

## How it works
| Part | Where |
|---|---|
| Bid results read by the AI, saved once | `src/data/bids` |
| Verdict and score: fixed rules, no AI | `src/lib/scoring-engine.ts` |
| Highlight boxes, page images and full PDFs, made ahead of time | `src/data/highlights`, `public/pages`, `public/pdfs` |
| PDF report, made in the visitor's browser | `src/lib/report` |
| Waitlist, the only server code | `src/app/api/waitlist`, `src/lib/waitlist-store.ts` |
| Waitlist table and the daily `ping()` check | `migrations` |

If a file in `src/data/bids` changes, run this from the project root to rebuild the highlights, page images and PDF copies:

```bash
python pipeline/prepare_web_assets.py
```

## Deploy (AWS Amplify Gen 3)
Settings are in `amplify.jsonc`. From `web/`:

```bash
aws amplifygen3 deploy                  # preview
aws amplifygen3 deploy -e production    # public site
```

Preview and production have separate databases.

`../infra/keep-awake.yaml` is a small Lambda job that asks the production database for the time once a day, because the free plan pauses a database after 7 unused days.
