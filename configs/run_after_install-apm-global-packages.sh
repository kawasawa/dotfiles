#!/bin/bash

# ******************************************************************************
# APM グローバルパッケージ インストールスクリプト
# ******************************************************************************

set -euo pipefail

echo "=== run_after_install-apm-global-packages ==="

if ! type apm > /dev/null 2>&1; then
    echo "apm not installed, skipped"
    exit 1
fi

apm install --update --global
apm compile --global
