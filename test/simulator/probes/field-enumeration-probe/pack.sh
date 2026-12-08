#!/usr/bin/env bash
# Packs the probe into a sideloadable zip.
set -euo pipefail
cd "$(dirname "$0")"
rm -f field-enumeration-probe.zip
zip -r field-enumeration-probe.zip manifest source components -x '*.DS_Store'
echo "Created $(pwd)/field-enumeration-probe.zip"
