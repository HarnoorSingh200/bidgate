# BidGate web app

The site at **https://bidgate.amplify.app**: a homepage and a demo that checks a construction bid, one of six real public ones or your own PDF, against a contractor's company profile and answers GO, CONDITIONAL GO or NO-GO, with the page behind every answer.

## Run it on your computer
Needs Node 22.12 or newer.

```bash
cd web
npm ci
npm run dev
```

Open http://localhost:3000. No AWS account is needed. Waitlist sign-ups are saved to `web/.data/waitlist.jsonl`, which git ignores.

Checks: `npm test`, `npx tsc --noEmit -p .`, `npx eslint src tests`, `npm run build`.

## How it works
| Part | Where |
|---|---|
| Bid results read by the AI, saved once | `src/data/bids` |
| Verdict and score: fixed rules, no AI | `src/lib/scoring-engine.ts` |
| Highlight boxes, page images and full PDFs, made ahead of time | `src/data/highlights`, `public/pages`, `public/pdfs` |
| PDF report, made in the visitor's browser | `src/lib/report` |
| Checking your own PDF, in the browser | `src/lib/upload`, `src/components/UploadCard.tsx` |
| Checking your own PDF, on the server | `src/app/api/uploads`, then the Lambda in `../pipeline/bid_reader.py` |
| pdf.js helper files (fonts, image readers), copied from `node_modules/pdfjs-dist`; copy them again after an update | `public/pdfjs` |
| Waitlist | `src/app/api/waitlist`, `src/lib/waitlist-store.ts` |
| Tables, upload limits and the daily `ping()` check | `migrations` |

If a file in `src/data/bids` changes, run this from the project root to rebuild the highlights, page images and PDF copies:

```bash
python pipeline/prepare_web_assets.py
```

## Try uploads without an AWS account
Three small programs stand in for the database, the Lambda and the site's settings. The stand-in reader only knows the six example bids. From the project root, each in its own terminal:

```bash
node web/tests/stand-in-database.mjs
python pipeline/local_reader.py
node web/tests/stand-in-site.mjs
```

Open http://localhost:3200 and drop in `real-samples/springfield-or-complete-bid-book.pdf`.

## Deploy (AWS Amplify Gen 3)
Settings are in `amplify.jsonc`. From `web/`:

```bash
aws amplifygen3 deploy                  # preview
aws amplifygen3 deploy -e production    # public site
```

If a deploy stops with "The upload did not complete", the connection is slow. Add `--cli-connect-timeout 300`.

Preview and production have separate databases.

Uploads also need the reader, once per environment. Without it the site says uploads are closed.

```bash
bash ../infra/deploy-bid-reader.sh preview     # then deploy the site again
```

| Setting (`aws amplifygen3 var set`) | Meaning | If not set |
|---|---|---|
| `READER_URL`, `READER_KEY` | Where the reader is, and its key. The script sets both | Uploads closed |
| `UPLOAD_DAILY_BUDGET_USD` | Most the whole site may spend on uploads in a day. `0` closes them | 0.50 |
| `UPLOAD_MAX_PER_DAY` | Files per visitor per day | 2 |
| `UPLOAD_MAX_PAGES`, `UPLOAD_MAX_SCANNED` | Largest file, and most scanned pages in it | 250, 60 |

`../infra/keep-awake.yaml` is a small Lambda job that asks the production database for the time once a day, because the free plan pauses a database after 7 unused days.
