#!/usr/bin/env bash
# Tests ci/github/rust-pool.sh on made-up pool states.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
# curl stand-in: the last argument is the URL.
mkdir "$work/bin"
cat > "$work/bin/curl" <<'EOF'
#!/usr/bin/env bash
case ${*: -1} in
  */queue) cat "$FAKE/queue" ;;
  *) cat "$FAKE/pools" ;;
esac
EOF
chmod +x "$work/bin/curl"
export PATH="$work/bin:$PATH" FAKE=$work
now=$(date -u +%Y-%m-%dT%H:%M:%S.123Z)
old=$(date -u -d '-11 minutes' +%Y-%m-%dT%H:%M:%S.123Z)

pools() { echo "{\"at\":\"$1\",\"pools\":[$2]}" > "$work/pools"; }
pool() { # pool <online> <busy> [stale] [draining] [label]
  echo "{\"labels\":[\"self-hosted\",\"${5:-dash-x64-build}\"],\"online\":$1,\"busy\":$2,\"stale\":${3:-false},\"draining\":${4:-false}}"
}
queue() { echo "{\"at\":\"$1\",\"labels\":[{\"labels\":[\"ubuntu-24.04\"],\"waiting\":90},{\"labels\":[\"dash-x64-build\"],\"waiting\":$2}]}" > "$work/queue"; }
expect() { # expect <name> <true|false>
  local got
  got=$("$here/rust-pool.sh" 2> /dev/null) || got="exit $?"
  if [[ $got == "free=$2" ]]; then echo "ok: $1"; else echo "FAIL: $1: got $got"; fail=1; fi
}

queue "$now" 0
pools "$now" "$(pool 4 1)"
expect "three idle runners" true
pools "$now" "$(pool 4 2)"
expect "two idle runners" false
pools "$now" "$(pool 4 2),$(pool 2 1)"
expect "three idle runners on two hosts" true
pools "$now" "$(pool 4 2),$(pool 12 0 false false dash-x64-light)"
expect "another pool's idle runners do not count" false
pools "$now" "$(pool 4 2),$(pool 4 0 true)"
expect "a host with stale state does not count" false
pools "$now" "$(pool 4 2),$(pool 4 0 false true)"
expect "a draining host does not count" false
pools "$now" "$(pool 6 1)"
queue "$now" 3
expect "waiting jobs take the idle runners" false
queue "$now" 2
expect "waiting jobs leave room" true
queue "$old" 0
expect "an old queue" false
queue "$now" 0
pools "$old" "$(pool 6 0)"
expect "old pools" false
pools "$now" ""
expect "no pool" false
echo '<html>' > "$work/pools"
expect "not JSON" false
rm "$work/pools"
expect "the board is down" false
exit "$fail"
