#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
fixture=$(mktemp)
out=$(mktemp)
trap 'rm -f "$fixture" "$out"' EXIT
cat >"$fixture" <<'EOF'
101|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
102|bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
103|cccccccccccccccccccccccccccccccccccccc
EOF
GH_REPO=dashpay/dashpay-desktop DRAIN_BATCH_PLAN="$fixture" DRAIN_BATCH_DRY_RUN=true \
  DRAIN_BATCH_MAX=2 ci/github/drain-batch.sh >"$out"
grep -q 'pull requests 101 102' "$out"
! grep -q '103' "$out"
grep -q 'dry run' "$out"
echo 'drain-batch dry run passed'
