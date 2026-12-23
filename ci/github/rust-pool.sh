#!/usr/bin/env bash
# ci.yml, `changes`: prints `free=true` when the organization's build pool has room for this run's Rust jobs, else
# `free=false`, and they run on GitHub-hosted runners (docs/ci.md, "Runners"). GitHub has no fallback between runner
# labels, so the choice is made once, before the jobs start.
#
# Room is three runners idle beyond the jobs already waiting: a run has up to seven Rust jobs of 15 to 45 minutes, so
# it holds each runner for two or three. State that cannot be read, or is over ten minutes old, is no room.
#
#   rust-pool.sh         reads RUST_POOL_STATUS (the status board's CI endpoint); needs curl and jq
set -euo pipefail
pool=dash-x64-build
need=3
status=${RUST_POOL_STATUS:-https://status.testnet.networks.dash.org/api/ci}

# sum <url> <jq filter giving numbers>
sum() {
  curl -fsS --retry 2 --retry-all-errors --connect-timeout 5 --max-time 10 --retry-max-time 30 "$1" | jq -er --arg pool "$pool" "
    if now - (.at | sub(\"\\\\.[0-9]+Z\$\"; \"Z\") | fromdate) > 600 then error(\"stale\") else . end
    | [$2] | add // 0"
}

free=false
# shellcheck disable=SC2016 # $pool is jq's
if idle=$(sum "$status" '.pools[] | select((.labels | index($pool)) and (.stale or .draining | not)) | .online - .busy') &&
  waiting=$(sum "$status/queue" '.labels[] | select(.labels | index($pool)) | .waiting'); then
  if ((idle - waiting >= need)); then free=true; fi
  echo "$pool: $idle idle, $waiting jobs waiting" >&2
else
  echo "$pool: its state cannot be read" >&2
fi
echo "free=$free"
