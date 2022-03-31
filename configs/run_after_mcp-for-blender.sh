#!/bin/bash

# ******************************************************************************
# MCP for Blender アドオン インストールスクリプト
# ******************************************************************************

set -euo pipefail

echo "=== run_after_mcp-for-blender ==="

if ! type uvx > /dev/null 2>&1; then
    echo "uvx not installed, skipped"
    exit 0
fi

uvx mcp-for-blender install-addon
uvx mcp-for-blender addon-paths
