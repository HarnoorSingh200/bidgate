"""The online bid reader on your own computer, with stand-ins for AWS. Costs nothing, needs no login.

Everything in bid_reader.py is real except the AI, the scan reader and the background call. The
stand-in AI answers from the saved example bids, so upload one of those six PDFs to see a real result.
Run: python pipeline/local_reader.py   (listens on http://localhost:4200, key "local-key")
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.update(KEY_SHA256=hashlib.sha256(b"local-key").hexdigest())

import bid_reader as br  # noqa: E402

DATABASE = "http://localhost:4100/rest/rpc/"
SAVED = [json.loads(p.read_text(encoding="utf-8")) for p in br.eb.OUTPUT_BIDS_DIR.glob("*.json") if p.name != "index.json"]
FIELD_PARTS = ("value", "display", "status", "page", "section", "quote", "plainEnglish", "condition", "isMandatory")
META = ("title", "ownerAgency", "state", "cityOrCounty", "primarySector", "projectSummaryPlainEnglish")


def database(function, args, tries=1):
    req = urllib.request.Request(DATABASE + function, json.dumps(args).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read())


def fields_on(section, pages_sent, text):
    """The saved facts whose page and quote are in this prompt."""
    out = {}
    for key, f in section.items():
        if f.get("status") == "found" and f.get("page") in pages_sent and f.get("quote"):
            if br.eb.normalize_for_match(f["quote"])[:40] in text:
                out[key] = {k: f.get(k) for k in FIELD_PARTS}
    return out


class Bedrock:
    def converse(self, **kw):
        time.sleep(1.5)
        prompt = kw["messages"][0]["content"][0]["text"]
        pages_sent = {int(n) for n in re.findall(r"=== \[PAGE (\d+)\] ===", prompt)}
        text = br.eb.normalize_for_match(prompt)
        best, most = {}, 0
        for bid in SAVED:
            dates = fields_on(bid["keyDates"], pages_sent, text)
            reqs = fields_on(bid["structuredRequirements"], pages_sent, text)
            if len(dates) + len(reqs) > most:
                most = len(dates) + len(reqs)
                best = {**{k: bid[k] for k in META}, "keyDates": dates, "structuredRequirements": reqs}
        if prompt.startswith(br.KIND_PROMPT[:40]):
            best = {"kind": "construction_bid_package" if len(br.bid_terms([prompt[len(br.KIND_PROMPT):]])) >= br.MIN_BID_TERMS else "other"}
        return {
            "usage": {"inputTokens": len(prompt) // 3, "outputTokens": 900},
            "output": {"message": {"content": [{"text": json.dumps(best)}]}},
        }


class Textract:
    def detect_document_text(self, Document):
        time.sleep(0.5)
        words = ["BID BOND", "Each bid must include a bid bond of ten percent (10%) of the bid.", f"Picture of {len(Document['Bytes'])} bytes"]
        blocks = []
        for i, word in enumerate(words):
            box = {"Left": 0.1, "Top": 0.1 + i * 0.05, "Width": 0.6, "Height": 0.02}
            blocks.append({"BlockType": "LINE", "Text": word, "Geometry": {"BoundingBox": box}})
        return {"Blocks": blocks}


class Lambda:
    def invoke(self, FunctionName, InvocationType, Payload):
        threading.Thread(target=br.handler, args=(json.loads(Payload), None), daemon=True).start()


class Context:
    invoked_function_arn = "local"


class Http(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        event = {"requestContext": {}, "headers": {k.lower(): v for k, v in self.headers.items()}, "body": body}
        out = br.handler(event, Context())
        self.send_response(out["statusCode"])
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(out["body"].encode())


if __name__ == "__main__":
    br.database = database
    br._clients.update({"bedrock-runtime": Bedrock(), "textract": Textract(), "lambda": Lambda()})
    print("Stand-in bid reader on http://localhost:4200", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 4200), Http).serve_forever()
