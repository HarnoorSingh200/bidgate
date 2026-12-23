# BidGate

**Know if you should bid before you read the bid.**

Live: **https://bidgate.amplify.app** (open demo, no sign-up)

Public construction bid packages run to hundreds of pages, and one missed line about insurance, bonding or a deadline can sink a contractor. BidGate checks a bid against a contractor's company profile and answers **GO**, **CONDITIONAL GO** or **NO-GO**, with the PDF page behind each finding.

Built for the AWS Builder Center *Amplify Your Ideas* hackathon.

## Try it in a minute
1. Open the [demo](https://bidgate.amplify.app/demo) and pick a sample company, or enter your own numbers.
2. Pick one of six real US public bids (1,579 pages in total).
3. Read the verdict. Click any page number to see the quote highlighted on the real page.
4. Go back, change a number such as the bonding limit, and watch how the result changes.

## The main idea: AI reads, fixed rules decide
The AI only pulls requirements out of the PDF and quotes them. It never decides the verdict. Plain TypeScript rules compare those requirements with the company profile, so the same inputs always give the same answer.

Each quote is checked against its page, and a number must appear in its own quote. If it doesn't, it is marked "Needs review" and doesn't affect the verdict.

```text
Once per bid, on a computer (pipeline/)
  bid PDF -> page text, with Amazon Textract for scanned pages
          -> Amazon Bedrock (Nova Pro) in three passes
          -> fixed checks on every quote and number
          -> saved results, highlight boxes and page images

Live site on AWS Amplify Gen 3 (web/)
  Next.js pages and saved files
    |-- verdict and score: TypeScript rules, in the browser
    |-- PDF report: made in the browser
    `-- waitlist: one server route -> Amplify Postgres
  Daily: EventBridge Scheduler -> Lambda -> database check (infra/)
```

The live site makes no AI calls, so it answers fast and costs almost nothing to run.

## Run it
You need Node 22.12 or newer. No AWS account is needed.

```bash
cd web
npm ci
npm run dev
```

Open http://localhost:3000. More on the web app and how to deploy it: [web/README.md](web/README.md).

## Test it
The Python tests use the saved results, so they need no AWS account either.

```bash
pip install -r pipeline/requirements.txt
python pipeline/test_section4_values.py
python pipeline/test_phase1_checks.py
python pipeline/test_phase2_checks.py
python pipeline/test_step1_checks.py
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
- The demo covers six saved bids. You can't upload your own yet.

BidGate helps you decide what to read first. It doesn't replace reading the bid.

## Folders
| Folder | What's in it |
|---|---|
| `web/` | Next.js site, scoring rules, database migrations |
| `pipeline/` | PDF reading, AI extraction, checks and tests |
| `infra/` | The daily database check (CloudFormation) |
| `real-samples/` | The six public bid PDFs |
| `proof/` | Install screenshots for the AWS Agent Toolkit and its `aws-amplify` skill, and Amplify deploy logs |

## Licence
The code is under the [MIT licence](LICENSE). The bid PDFs, and the page images and text taken from them, belong to the agencies and authors that published them and are not covered by it.
