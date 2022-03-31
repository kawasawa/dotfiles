#!/bin/bash

# ******************************************************************************
# Blender 用アドオン インストールスクリプト
# ******************************************************************************

set -euo pipefail

echo "=== run_after_install-blender-addon ==="

if ! type uvx > /dev/null 2>&1; then
    echo "uvx not installed, skipped"
    exit 0
fi

# MCP for Blender
uvx mcp-for-blender install-addon
uvx mcp-for-blender addon-paths
