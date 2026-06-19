#!/usr/bin/env python3
"""Query Sentry EAP structured logs (the `ourlogs` dataset) from the CLI.

Why this exists: the Sentry MCP can't render/filter custom log attributes, and
there's no Sentry CLI for querying logs. This hits the Events API directly with a
read token pulled from Secret Manager. Stdlib only (urllib) — no deps.

Gotchas baked in:
- Org `monolith-ya`, region `https://us.sentry.io`, dataset `ourlogs`.
- Custom attributes are TYPED: `tags[<key>,number|string]`.
- The Python aligner namespaces its kwargs under `message.parameter.*` (sentry-sdk
  template-parameter convention); the TS app uses BARE keys. So aligner attrs use
  the default prefix; for app/TS events pass `--prefix ''`.

Examples:
  # aligner: per-paragraph alignment quality
  sentry_logs.py 'message:"align.done"' -f rtf,audio_sec,mean_score,n_sentences,preview:string
  # aligner: errors
  sentry_logs.py 'message:"align.failed"' -f seg,audio_key:string
  # app/TS event (bare keys)
  sentry_logs.py 'message:"seek.tap"' --prefix '' -f seg,sentence
"""

import argparse
import json
import subprocess
import sys
import urllib.parse
import urllib.request

ORG = "monolith-ya"
REGION = "https://us.sentry.io"
GCP_PROJECT = "reader-app-496702"
SECRET = "SENTRY_DEBUG_TOKEN"  # narrow read token in Secret Manager (claude-vps has access)


def _token() -> str:
    out = subprocess.run(
        ["gcloud", "secrets", "versions", "access", "latest", "--secret", SECRET, "--project", GCP_PROJECT],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    if not out:
        raise SystemExit("empty Sentry token from Secret Manager")
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description="Read Sentry structured logs (ourlogs).")
    ap.add_argument("query", help='Sentry search syntax, e.g. message:"align.done"')
    ap.add_argument("-f", "--fields", default="",
                    help="comma list of attribute names; suffix :string for string attrs (default number)")
    ap.add_argument("--prefix", default="message.parameter.",
                    help="attribute namespace prefix. Default = the Python aligner; pass --prefix '' for the TS app's bare keys.")
    ap.add_argument("-e", "--env",
                    help="environment filter, e.g. preview / production / development. "
                         "App (TS) events are tagged by Vercel env; the aligner's live revision "
                         "reports 'production' and its tagged preview revisions report 'preview'.")
    ap.add_argument("-p", "--period", default="1h", help="statsPeriod, e.g. 1h, 24h, 7d")
    ap.add_argument("-n", "--limit", type=int, default=10)
    ap.add_argument("--project", default="-1", help="numeric project id, or -1 for all")
    args = ap.parse_args()

    params = [
        ("dataset", "ourlogs"), ("statsPeriod", args.period), ("per_page", str(args.limit)),
        ("project", args.project), ("sort", "-timestamp"), ("query", args.query),
        ("field", "timestamp"), ("field", "message"), ("field", "environment"),
    ]
    if args.env:
        params.append(("environment", args.env))
    requested = []  # (display_name, api_key)
    for f in (x.strip() for x in args.fields.split(",") if x.strip()):
        name, _, typ = f.partition(":")
        key = f"tags[{args.prefix}{name},{typ or 'number'}]"
        params.append(("field", key))
        requested.append((name, key))

    url = f"{REGION}/api/0/organizations/{ORG}/events/?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {_token()}"})
    try:
        rows = json.load(urllib.request.urlopen(req, timeout=30)).get("data", [])
    except urllib.error.HTTPError as e:
        raise SystemExit(f"Sentry API {e.code}: {e.read().decode('utf-8','replace')[:300]}")

    for row in rows:
        out = {"ts": row.get("timestamp"), "env": row.get("environment"), "msg": row.get("message")}
        for name, key in requested:
            v = row.get(key)
            out[name] = (v[:6000] if isinstance(v, str) else v)
        print(json.dumps(out, default=str))
    if not rows:
        print("(no results)", file=sys.stderr)


if __name__ == "__main__":
    main()
