#!/usr/bin/env bash
# Set up or update the online bid reader (infra/bid-reader.yaml) for one environment of the site.
#
#   bash infra/deploy-bid-reader.sh preview           first time: makes the stack, a new key and the site's settings
#   bash infra/deploy-bid-reader.sh preview --code    only new code from pipeline/
#
# Afterwards deploy the site once more, so it picks up READER_URL and READER_KEY.
# To close uploads at once: aws amplifygen3 var set UPLOAD_DAILY_BUDGET_USD 0 -e <env>, then deploy the site.
# To remove it all: aws cloudformation delete-stack --stack-name bidgate-reader-<env>
set -euo pipefail

ENVIRONMENT="${1:-}"
MODE="${2:-}"
APP=bidgate
export AWS_PROFILE="${AWS_PROFILE:-hackathon}" AWS_REGION=us-east-1 CI=true
[[ "$ENVIRONMENT" == preview || "$ENVIRONMENT" == production ]] || { echo "Say which: preview or production"; exit 1; }
[[ -z "$MODE" || "$MODE" == --code ]] || { echo "Unknown option: $MODE"; exit 1; }
cd "$(dirname "$0")/.."
NAME="bidgate-reader-$ENVIRONMENT"

echo "1. Packing the code"
BUILD="$(mktemp -d)"
python -m pip install --quiet --disable-pip-version-check --no-deps --target "$BUILD/code" "json_repair==0.64.10"
cp pipeline/bid_reader.py pipeline/extract_bids.py "$BUILD/code/"
python - "$BUILD/code" "$BUILD/reader.zip" <<'PY'
import pathlib, sys, zipfile
src, out = map(pathlib.Path, sys.argv[1:])
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(src.rglob("*")):
        if f.is_file() and "__pycache__" not in f.parts:
            z.write(f, f.relative_to(src).as_posix())
print(f"   {out.stat().st_size // 1024} KB")
PY

if [[ -z "$MODE" ]]; then
  echo "2. Making the stack $NAME"
  BACKEND_URL="$(aws amplifygen3 backend info --app "$APP" -e "$ENVIRONMENT" --output json --query BackendUrl | tr -d '"')"
  [[ "$BACKEND_URL" == https://* ]] || { echo "No database address for $ENVIRONMENT"; exit 1; }
  KEY="$(python -c 'import secrets; print(secrets.token_urlsafe(36))')"
  KEY_SHA256="$(printf %s "$KEY" | sha256sum | cut -d' ' -f1)"
  aws cloudformation deploy --stack-name "$NAME" --template-file infra/bid-reader.yaml \
    --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
    --parameter-overrides "Environment=$ENVIRONMENT" "BackendUrl=$BACKEND_URL" "AppId=$APP" "KeySha256=$KEY_SHA256"
fi

echo "3. Sending the code"
ZIP="$BUILD/reader.zip"
command -v cygpath >/dev/null && ZIP="$(cygpath -m "$ZIP")"
aws lambda update-function-code --function-name "$NAME" --zip-file "fileb://$ZIP" --query CodeSize --output text
aws lambda wait function-updated-v2 --function-name "$NAME"

if [[ -z "$MODE" ]]; then
  echo "4. Telling the site where it is"
  URL="$(aws cloudformation describe-stacks --stack-name "$NAME" --query "Stacks[0].Outputs[?OutputKey=='ReaderUrl'].OutputValue" --output text)"
  aws amplifygen3 var set READER_URL "$URL" --app "$APP" -e "$ENVIRONMENT"
  printf %s "$KEY" | aws amplifygen3 var set READER_KEY --secret --app "$APP" -e "$ENVIRONMENT"
fi
echo "Done. Now deploy the site to $ENVIRONMENT."
