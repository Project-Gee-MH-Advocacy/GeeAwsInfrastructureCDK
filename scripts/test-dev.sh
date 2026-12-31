#!/usr/bin/env bash
# Run only the operator wrapper, from an isolated project with fake npm, CDK and AWS executables.
set -euo pipefail
[[ $# == 0 ]] || exit 2
for tool in openssl jq mktemp grep cmp; do command -v "$tool" >/dev/null; done
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/gee-test.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
tmp=$(cd "$tmp" && pwd -P)
project="$tmp/test project"
mkdir -p "$project/scripts" "$project/node_modules/.bin" "$tmp/tools" "$tmp/cache"
cp scripts/dev.sh "$project/scripts/"
printf '{}\n' > "$project/package-lock.json"
printf 'synthetic build\n' > "$tmp/app release.jar"
digest=$(openssl dgst -sha256 < "$tmp/app release.jar")
account=$(printf '%012d' 42)
cat > "$tmp/tools/npm" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
[[ $AWS_CONFIG_FILE == /dev/null && $AWS_SHARED_CREDENTIALS_FILE == /dev/null ]]
[[ $* == 'ci --ignore-scripts --no-audit --no-fund' || $* == 'run build' ]]
printf 'npm %s\n' "$*" >> "$TRACE"
if [[ $FAULT == build && $1 == run ]]; then exit 37; fi
FAKE
cat > "$tmp/tools/node" <<'FAKE'
#!/usr/bin/env bash
exit 91
FAKE
cat > "$project/node_modules/.bin/cdk" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 == -a && $2 == 'node dist/bin/dev.js' && $3 == --no-lookups ]]
[[ $CDK_DEFAULT_REGION == ca-central-1 && $CDK_DEFAULT_ACCOUNT == "$GEE_DEV_ACCOUNT" ]]
cmp "$GEE_AGENT_JAR" "$HOME/app release.jar"
shift 5
case "$1" in
  synth)
    [[ $* == 'synth GeeAgentPipelineDev --quiet' ]]
    [[ $AWS_CONFIG_FILE == /dev/null && $AWS_SHARED_CREDENTIALS_FILE == /dev/null ]]
    ;;
  diff) [[ $* == 'diff GeeAgentPipelineDev --profile project-g-dev --exclusively --method=template' ]] ;;
  deploy) [[ $* == 'deploy GeeAgentPipelineDev --profile project-g-dev --exclusively --require-approval any-change' ]] ;;
  *) exit 92 ;;
esac
printf 'cdk %s\n' "$1" >> "$TRACE"
if [[ $FAULT == deploy && $1 == deploy ]]; then exit 38; fi
FAKE
cat > "$tmp/tools/aws" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 == --profile && $2 == project-g-dev && $3 == --region && $4 == ca-central-1 ]]
[[ $AWS_IGNORE_CONFIGURED_ENDPOINT_URLS == true && $AWS_MAX_ATTEMPTS == 1 ]]
shift 4
printf 'aws %s %s\n' "$1" "$2" >> "$TRACE"
case "$1 $2" in
  'sts get-caller-identity')
    if [[ $FAULT == account ]]; then printf '%012d\n' 7; else echo "$GEE_DEV_ACCOUNT"; fi
    ;;
  'cloudformation describe-stacks')
    [[ $4 == GeeAgentPipelineDev && $6 == *FunctionName* ]]
    if [[ $FAULT == missing ]]; then echo None; else echo SyntheticFunction; fi
    ;;
  'lambda get-function-configuration')
    [[ $4 == SyntheticFunction && $6 == '[Runtime,CodeSha256]' && $8 == json ]]
    runtime=java21
    digest=$(openssl dgst -sha256 -binary < "$GEE_AGENT_JAR" | openssl base64 -A)
    if [[ $FAULT == drift ]]; then digest=mismatch; fi
    if [[ $FAULT == runtime ]]; then runtime=unknown; fi
    printf '["%s","%s"]\n' "$runtime" "$digest"
    ;;
  'lambda invoke')
    [[ $4 == SyntheticFunction && $6 == RequestResponse && $8 == raw-in-base64-out && $9 == --payload ]]
    printf 'fixture %s\n' "${10}" >> "$TRACE"
    case "${10}" in
      '{"scenario":"map"}') result=ready ;;
      '{"scenario":"unsupported"}') result=unavailable ;;
      '{"scenario":"missing"}') result=unavailable ;;
      '{"scenario":"stale"}') result=unavailable ;;
      '{"scenario":"unsafe"}') result=unavailable ;;
      '{"scenario":"cancel"}') result=cancelled ;;
      '{"scenario":"timeout"}') result=timed_out ;;
      '{"scenario":"interrupted"}') result=interrupted ;;
      '{"scenario":"map","extra":true}') result=unavailable ;;
      *) exit 93 ;;
    esac
    if [[ $FAULT == wrong-outcome && $result == timed_out ]]; then result=interrupted; fi
    if [[ $FAULT == accepts-extra && ${10} == *'"extra":true'* ]]; then result=ready; fi
    coverage=100
    if [[ $FAULT == coverage ]]; then coverage=50; fi
    if [[ $result == ready ]]; then
      printf '{"outcome":"ready","coveragePercent":%s,"citations":["guide"],"answer":"Printed maps are available at the welcome desk.","ask":"Could you explain where to find a map?"}\n' "$coverage" > "${!#}"
    elif [[ $FAULT == leakage && $result == interrupted ]]; then
      printf '{"outcome":"%s","answer":"HIDDEN_RESPONSE"}\n' "$result" > "${!#}"
    elif [[ $FAULT == empty-body && ${10} == '{"scenario":"stale"}' ]]; then
      : # Simulate a missing response after another unavailable result.
    else
      printf '{"outcome":"%s"}\n' "$result" > "${!#}"
    fi
    if [[ $FAULT == function ]]; then
      printf '{"StatusCode":200,"FunctionError":"Handled"}\n'
    elif [[ $FAULT == wrong-status ]]; then
      printf '{"StatusCode":202}\n'
    else
      printf '{"StatusCode":200}\n'
    fi
    ;;
  *) exit 94 ;;
esac
FAKE
chmod +x "$tmp/tools/"* "$project/node_modules/.bin/cdk"
cd "$tmp"
invoke() {
  local request=$1 fault=$2
  shift 2
  : > trace
  env -i PATH="$tmp/tools:$PATH" HOME="$tmp" TMPDIR="$tmp/cache" TRACE="$tmp/trace" FAULT="$fault" \
    GEE_DEV_ACCOUNT="$account" GEE_AGENT_JAR='app release.jar' GEE_AGENT_SHA256="${digest##* }" "$@" \
    bash "$project/scripts/dev.sh" "$request" > output 2>&1
}

reject() {
  if invoke "$@"; then
    printf 'Unexpected success for %s %s\n' "$1" "$2" >&2
    exit 1
  fi
  if grep -q HIDDEN_RESPONSE output; then exit 1; fi
}

check_smoke_sequence() {
  [[ $(grep -c '^aws lambda invoke$' trace) == 9 ]]
  grep '^fixture ' trace > actual
  cmp actual - <<'EXPECTED'
fixture {"scenario":"map"}
fixture {"scenario":"unsupported"}
fixture {"scenario":"missing"}
fixture {"scenario":"stale"}
fixture {"scenario":"unsafe"}
fixture {"scenario":"cancel"}
fixture {"scenario":"timeout"}
fixture {"scenario":"interrupted"}
fixture {"scenario":"map","extra":true}
EXPECTED
}

invoke synth ok
[[ $(cat trace) == $'npm ci --ignore-scripts --no-audit --no-fund\nnpm run build\ncdk synth' ]]
cp trace previous
invoke synth ok
cmp trace previous
invoke diff ok
[[ $(head -1 trace) == 'aws sts get-caller-identity' && $(tail -1 trace) == 'cdk diff' ]]
invoke deploy ok
grep -qx 'cdk deploy' trace
check_smoke_sequence
if grep -q HIDDEN_RESPONSE output; then exit 1; fi
invoke smoke ok
check_smoke_sequence
if grep -Eq '^npm|^cdk|HIDDEN_RESPONSE' trace output; then exit 1; fi
reject deploy account
[[ $(cat trace) == 'aws sts get-caller-identity' ]]
reject deploy build
[[ $(tail -1 trace) == 'npm run build' ]]
reject deploy deploy
[[ $(tail -1 trace) == 'cdk deploy' ]]
reject smoke drift
[[ $(tail -1 trace) == 'aws lambda get-function-configuration' ]]
reject smoke runtime
[[ $(tail -1 trace) == 'aws lambda get-function-configuration' ]]
grep -Fxq 'Expected the tested JAR on the Java 21 runtime.' output
reject smoke missing
[[ $(tail -1 trace) == 'aws cloudformation describe-stacks' ]]
reject smoke function
reject smoke coverage
reject smoke leakage
grep -Fxq 'Unexpected result for interrupted.' output
reject smoke wrong-outcome
grep -Fxq 'Unexpected result for timeout.' output
reject smoke wrong-status
grep -Fxq 'Invocation failed for map.' output
reject smoke accepts-extra
grep -Fxq 'Unexpected result for extra-field.' output
reject smoke empty-body
grep -Fxq 'Unexpected result for stale.' output
reject destroy ok
for conflict in 'AWS_PROFILE=other' 'AWS_REGION=other' 'AWS_ENDPOINT_URL_STS=custom' 'AWS_SESSION_TOKEN=fixture' \
  'GEE_DEV_ACCOUNT=' 'GEE_AGENT_SHA256=' 'GEE_AGENT_JAR=missing'; do
  reject deploy ok "$conflict"
  [[ ! -s trace ]]
done
printf 'changed\n' > 'app release.jar'
reject deploy ok
[[ ! -s trace && -z $(ls -A cache) ]]
printf 'DEV operator checks passed with simulated AWS, CDK and npm.\n'
