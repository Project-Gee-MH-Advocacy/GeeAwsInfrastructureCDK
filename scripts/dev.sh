#!/usr/bin/env bash
# One operator profile, one DEV stack, one verified Lambda artifact.
set -euo pipefail
umask 077
readonly profile=project-g-dev
readonly region=ca-central-1
readonly stack=GeeAgentPipelineDev

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

usage() {
  printf '%s\n' 'Usage: bash scripts/dev.sh synth|diff|deploy|smoke' >&2
  exit 2
}

[[ $# == 1 ]] || usage
action=$1
case $action in
  synth|diff|deploy|smoke) ;;
  *) usage ;;
esac
[[ ${GEE_DEV_ACCOUNT:-} =~ ^[0-9]{12}$ ]] || fail 'Supply the 12-digit GEE_DEV_ACCOUNT.'
[[ ${GEE_AGENT_SHA256:-} =~ ^[0-9a-f]{64}$ ]] || fail 'Supply the lowercase hex GEE_AGENT_SHA256.'
[[ -f ${GEE_AGENT_JAR:-} && -r ${GEE_AGENT_JAR:-} && -s ${GEE_AGENT_JAR:-} ]] || fail 'Supply a readable nonempty GEE_AGENT_JAR.'

# Resolve relative paths from the operator's directory, before changing to the CDK project.
case $GEE_AGENT_JAR in
  /*) input=$GEE_AGENT_JAR ;;
  *) input=$PWD/$GEE_AGENT_JAR ;;
esac
cd "$(dirname "$0")/.."
tools=(openssl mktemp cp)
if [[ $action != synth ]]; then tools+=(aws); fi
if [[ $action != smoke ]]; then
  tools+=(node npm)
  [[ -s package-lock.json ]] || fail 'Missing package-lock.json.'
fi
if [[ $action == deploy || $action == smoke ]]; then tools+=(jq); fi
for tool in "${tools[@]}"; do
  command -v "$tool" >/dev/null || fail "Missing tool: $tool"
done

# The CDK SDK and AWS CLI must use the same local profile, region and standard endpoints.
for key in $(compgen -e); do
  case $key in
    AWS_PROFILE|AWS_DEFAULT_PROFILE) [[ ${!key} == "$profile" ]] || fail "Conflicting $key" ;;
    AWS_REGION|AWS_DEFAULT_REGION|CDK_DEFAULT_REGION) [[ ${!key} == "$region" ]] || fail "Conflicting $key" ;;
    CDK_DEFAULT_ACCOUNT) [[ ${!key} == "$GEE_DEV_ACCOUNT" ]] || fail 'Conflicting CDK_DEFAULT_ACCOUNT' ;;
    AWS_ACCESS_KEY*|AWS_SECRET_*|AWS_SESSION_TOKEN|AWS_SECURITY_TOKEN|AWS_ROLE_ARN|AWS_WEB_IDENTITY_*|\
    AWS_CONTAINER_CREDENTIALS_*|AWS_CONFIG_FILE|AWS_SHARED_CREDENTIALS_FILE|AWS_ENDPOINT_URL*|AWS_CA_BUNDLE)
      fail "Remove $key before running the DEV wrapper."
      ;;
  esac
done
export AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true AWS_EC2_METADATA_DISABLED=true AWS_PAGER=''
export AWS_REGION="$region" AWS_DEFAULT_REGION="$region" AWS_MAX_ATTEMPTS=1
export CDK_DEFAULT_ACCOUNT="$GEE_DEV_ACCOUNT" CDK_DEFAULT_REGION="$region"
export CDK_DISABLE_VERSION_CHECK=1 CDK_DISABLE_CLI_TELEMETRY=true
scratch=$(mktemp -d "${TMPDIR:-/tmp}/gee-dev.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
scratch=$(cd "$scratch" && pwd -P)
export GEE_AGENT_JAR="$scratch/agent.jar"
cp "$input" "$GEE_AGENT_JAR"
digest=$(openssl dgst -sha256 < "$GEE_AGENT_JAR")
[[ ${digest##* } == "$GEE_AGENT_SHA256" ]] || fail 'JAR digest mismatch. Rebuild and test the artifact.'
expected=$(openssl dgst -sha256 -binary < "$GEE_AGENT_JAR" | openssl base64 -A)

dev_aws() {
  aws --profile "$profile" --region "$region" "$@"
}

verify_account() {
  local actual
  actual=$(dev_aws sts get-caller-identity --query Account --output text)
  [[ $actual == "$GEE_DEV_ACCOUNT" ]] || fail 'DEV identity mismatch. No stack operation started.'
}

smoke() {
  local name deployed scenario outcome payload
  name=$(dev_aws cloudformation describe-stacks --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='FunctionName'].OutputValue | [0]" --output text)
  [[ $name =~ ^[A-Za-z0-9_-]{1,64}$ && $name != None ]] || fail 'Missing or invalid FunctionName output.'
  deployed=$(dev_aws lambda get-function-configuration --function-name "$name" \
    --query '[Runtime,CodeSha256]' --output json)
  jq -es --arg digest "$expected" '. == [["java21", $digest]]' <<< "$deployed" >/dev/null 2>&1 \
    || fail 'Expected the tested JAR on the Java 21 runtime.'
  for scenario in map unsupported missing stale unsafe cancel timeout interrupted extra-field; do
    printf -v payload '{"scenario":"%s"}' "$scenario"
    case $scenario in
      map) outcome=ready ;;
      unsupported|missing|stale|unsafe) outcome=unavailable ;;
      cancel) outcome=cancelled ;;
      timeout) outcome=timed_out ;;
      interrupted) outcome=interrupted ;;
      extra-field)
        payload='{"scenario":"map","extra":true}'
        outcome=unavailable
        ;;
      *) fail 'Unknown smoke scenario.' ;;
    esac
    # Do not reuse a previous success if an invocation returns no response body.
    : > "$scratch/reply"
    dev_aws lambda invoke --function-name "$name" --invocation-type RequestResponse \
      --cli-binary-format raw-in-base64-out --payload "$payload" \
      --output json "$scratch/reply" > "$scratch/status"
    jq -es 'length == 1 and (.[0] | .StatusCode == 200 and (has("FunctionError") | not))' \
      "$scratch/status" >/dev/null 2>&1 || fail "Invocation failed for $scenario."
    jq -es --arg result "$outcome" 'length == 1 and (.[0] | .outcome == $result and
      (if $result == "ready" then
         .coveragePercent == 100 and .citations == ["guide"] and
         .answer == "Printed maps are available at the welcome desk." and
         .ask == "Could you explain where to find a map?" and
         (keys == ["answer","ask","citations","coveragePercent","outcome"])
       else keys == ["outcome"] end))' "$scratch/reply" >/dev/null 2>&1 \
      || fail "Unexpected result for $scenario."
    printf 'Passed %s\n' "$scenario"
  done
}

printf '%s • %s • %s\n' "$stack" "$region" "$action"
if [[ $action != synth ]]; then
  export AWS_PROFILE="$profile" AWS_DEFAULT_PROFILE="$profile"
  verify_account
fi
if [[ $action == smoke ]]; then
  smoke
  exit 0
fi

# Build without credential discovery. CDK synth uses explicit account and region, never context lookups.
build_offline() (
  unset AWS_PROFILE AWS_DEFAULT_PROFILE
  export AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null
  npm ci --ignore-scripts --no-audit --no-fund
  npm run build
  if [[ $action == synth ]]; then
    "${cdk[@]}" synth "$stack" --quiet
  fi
)
cdk=(node_modules/.bin/cdk -a 'node dist/bin/dev.js' --no-lookups --no-notices --no-version-reporting)
build_offline
case $action in
  diff)
    "${cdk[@]}" diff "$stack" --profile "$profile" --exclusively --method=template
    ;;
  deploy)
    "${cdk[@]}" deploy "$stack" --profile "$profile" --exclusively --require-approval any-change
    verify_account
    smoke
    ;;
esac
