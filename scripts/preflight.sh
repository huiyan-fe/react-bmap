#!/usr/bin/env bash
# 上线前自动门禁；与 CI 和 npm publish 使用相同的入口。
# 全绿才可发版。真实浏览器 E2E（npm run test:manual, L5）需手动另跑。
set -euo pipefail

# 本机 node 工具链不在默认 PATH 上，补上再跑。
export PATH="/usr/local/bin:$PATH"

cd "$(dirname "$0")/.."

npm run preflight

echo "✓ preflight 全部通过，可以发版（记得手动跑一次 npm run test:manual）"
