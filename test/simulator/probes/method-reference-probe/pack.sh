#!/usr/bin/env bash
# Packs the probe into a sideloadable zip.
set -euo pipefail
cd "$(dirname "$0")"
rm -f method-reference-probe.zip
zip -r method-reference-probe.zip manifest source -x '*.DS_Store'
echo "Created $(pwd)/method-reference-probe.zip"
