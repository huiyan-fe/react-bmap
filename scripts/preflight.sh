#!/usr/bin/env bash
# 上线前自动门禁；与 npm publish 使用相同的入口。
# 真实 SDK 冒烟（npm run test:e2e）单独执行。
set -euo pipefail

# 本机 node 工具链不在默认 PATH 上，补上再跑。
export PATH="/usr/local/bin:$PATH"

cd "$(dirname "$0")/.."

npm run preflight

echo "✓ preflight 全部通过；发版前请另跑真实 SDK 冒烟（npm run test:e2e）"
