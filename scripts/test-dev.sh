#!/bin/sh
set -eu
umask 077
[ "$#" -eq 0 ] || exit 2
cd "$(dirname "$0")/.."
classes=$(mktemp -d "${TMPDIR:-/tmp}/gee-classes.XXXXXXXX")
trap 'rm -rf -- "$classes"' EXIT
jdk=${JAVA_HOME_21_X64:+$JAVA_HOME_21_X64/bin/}
"${jdk}javac" --release 21 -Xlint:all -Werror -d "$classes" scripts/Dev.java test/DevTest.java
"${jdk}java" -cp "$classes" DevTest
