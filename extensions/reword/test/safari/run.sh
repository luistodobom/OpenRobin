#!/bin/sh
# Compiles ReWordModel.swift (exactly as the app extension uses it) into a CLI and runs the
# requests from requests.mjs through it.   ./run.sh  |  ./run.sh burst 30
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../../dist/safari-harness"
mkdir -p "$out"
xcrun swiftc -O -target arm64-apple-macos26.0 -parse-as-library -o "$out/reword-harness" \
  "$here/../../safari/ReWord/ReWord Extension/ReWordModel.swift" "$here/entry.swift"
node "$here/requests.mjs" "$@" | "$out/reword-harness"
