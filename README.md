# BidGate

**Know if you should bid before you read the bid.**

Live: **https://bidgate.amplify.app** (open demo, no sign-up)

Public construction bid packages run to hundreds of pages, and one missed line about insurance, bonding or a deadline can sink a contractor. BidGate checks a bid against a contractor's company profile and answers **GO**, **CONDITIONAL GO** or **NO-GO**, with the PDF page behind each finding.

Built for the AWS Builder Center *Amplify Your Ideas* hackathon.

## Try it in a minute
1. Open the [demo](https://bidgate.amplify.app/demo) and pick a sample company, or enter your own numbers.
2. Pick one of six real US public bids (1,579 pages in total), or drop in your own bid PDF.
3. Read the verdict. Click any page number to see the quote highlighted on the real page.
4. Go back, change a number such as the bonding limit, and watch how the result changes.

## The main idea: AI reads, fixed rules decide
The AI only pulls requirements out of the PDF and quotes them. It never decides the verdict. Plain TypeScript rules compare those requirements with the company profile, so the same inputs always give the same answer.

Each quote is checked against its page, and a number must appear in its own quote. If it doesn't, it is marked "Needs review" and doesn't affect the verdict.

```text
The six example bids: read once, on a computer (pipeline/)
  bid PDF -> page text, with Amazon Textract for scanned pages
          -> Amazon Bedrock (Nova Pro) in three passes
          -> fixed checks on every quote and number
          -> saved results, highlight boxes and page images

Your own bid: read live
  Browser   pdf.js reads the PDF. The file itself never leaves the computer.
     |      Scanned pages go out one at a time, as pictures.
  Amplify   Next.js server routes check the limits in Amplify Postgres first
     |
  Lambda    Textract reads the scans, Nova Pro reads the text in the background,
     |      and the same fixed checks run on every quote and number
  Postgres  holds progress and the result for about a day, then deletes it
     |
  Browser   the same TypeScript rules decide; quotes open on your own pages

Live site on AWS Amplify Gen 3 (web/)
  verdict, score and PDF report: made in the browser
  waitlist: one server route -> Amplify Postgres
```

### What keeps the cost down
Every upload reserves its highest possible cost in one database step before any AI call, so many uploads at once can't pass the daily limit. The Lambda also counts its tokens and stops at the amount reserved.

### Only construction bids get a report
A lease, an insurance policy or a catering tender can also contain a due date or a bond. So a file must pass three checks: fixed code looks for the words bid documents use, the AI names the kind of document, and the reading must find real bid facts. `python pipeline/check_guardrail.py` tests this with the real AI: it turned away all 15 look-alike documents and let in all six real bids.

### Limits
| Limit | Value |
|---|---|
| File size | 25 MB |
| Pages in a file | 250 |
| Scanned pages in a file | 60 |
| Files per visitor per day | 2 |
| AI spending for the whole site per day | $0.50, about 2 bids |

After a limit, the page says so, and the six example bids still work.

## Run it
You need Node 22.12 or newer. No AWS account is needed.

```bash
cd web
npm ci
npm run dev
```

The six example bids work straight away. Uploads need the reader; [web/README.md](web/README.md) shows how to try them with stand-ins and no AWS account.

Open http://localhost:3000. More on the web app and how to deploy it: [web/README.md](web/README.md).

## Test it
The Python tests use the saved results, so they need no AWS account either.

```bash
pip install -r pipeline/requirements.txt
python pipeline/test_section4_values.py
python pipeline/test_phase1_checks.py
python pipeline/test_phase2_checks.py
python pipeline/test_step1_checks.py
python pipeline/test_quote_repair.py
python pipeline/test_bid_reader.py
```

The web tests cover the scoring rules, the upload limits (the real SQL, run in a small Postgres) and the highlighting:

```bash
cd web
npm test
```

`test_section4_values.py` compares 24 values with ones read by hand from the six PDFs.

## Read a bid again with AI
This calls Amazon Textract and Amazon Bedrock on your own AWS account, costs money, and replaces the saved results.

```bash
python pipeline/extract_bids.py --single real-samples/<file>.pdf --profile <your AWS profile>
python pipeline/prepare_web_assets.py
```

## What it can't do yet
- It doesn't understand drawings, and complex tables can be missed.
- Addenda (late changes to a bid) are only simulated, on one bid.
- Uploads are checked for requirements and dates only, not for risky contract terms.
- A file that is mostly scans, or over 250 pages, is turned away.

BidGate helps you decide what to read first. It doesn't replace reading the bid.

## Folders
| Folder | What's in it |
|---|---|
| `web/` | Next.js site, scoring rules, database migrations |
| `pipeline/` | PDF reading, AI extraction, checks and tests |
| `infra/` | The bid reader and the daily database check (CloudFormation) |
| `real-samples/` | The six public bid PDFs |
| `proof/` | Install screenshots for the AWS Agent Toolkit and its `aws-amplify` skill, and Amplify deploy logs |

## Licence
The code is under the [MIT licence](LICENSE). The bid PDFs, and the page images and text taken from them, belong to the agencies and authors that published them and are not covered by it.
