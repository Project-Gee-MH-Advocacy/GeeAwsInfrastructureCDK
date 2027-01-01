#!/bin/sh
set -eu
umask 077
if [ "$#" -ne 1 ]; then
  echo 'Usage: sh scripts/dev.sh synth|diff|deploy|smoke' >&2
  exit 2
fi
# Resolve a relative archive against the caller's directory before entering the CDK project.
case ${GEE_AGENT_JAR:-} in
  ''|/*) ;;
  *) export GEE_AGENT_JAR="$PWD/$GEE_AGENT_JAR" ;;
esac
cd "$(dirname "$0")/.."
exec "${JAVA_HOME_21_X64:+$JAVA_HOME_21_X64/bin/}java" --source 21 scripts/Dev.java "$@"
