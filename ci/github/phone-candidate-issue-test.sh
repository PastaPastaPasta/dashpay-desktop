#!/usr/bin/env bash
# Tests phone-candidate-issue.sh with a fake gh: which candidate it reports, and when it opens or closes the issue.
# shellcheck disable=SC2016 # check evaluates its second argument.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin"
cat >"$work/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
if [[ $1 == api ]]; then
  [[ $3 == --jq ]] || exit 9
  case $2 in
    */workflows/7/runs*) jq -r "$4" "$FAKE/runs.json" ;;
    */runs/*/jobs*) id=${2#*/runs/}; jq -c "$4" "$FAKE/${id%%/*}.json" ;;
    *) exit 9 ;;
  esac
elif [[ $1 == issue && $2 == list ]]; then cat "$FAKE/issues.json"
else printf '%s\n' "$*" >>"$FAKE/calls"
fi
GH
chmod +x "$work/bin/gh"

# run ID TAG CREATED [CONCLUSION]
run() { jq -n --argjson id "$1" --arg b "$2" --arg at "$3" --arg c "${4:-success}" '{id: $id, head_branch: $b, created_at: $at, conclusion: $c, html_url: "https://x/\($id)"}'; }
# jobs RUN ANDROID SIGN IOS [PUBLISH]: the conclusions of a run's jobs
jobs() {
  jq -n --arg a "$2" --arg s "$3" --arg i "$4" --arg p "${5:-success}" '{jobs: [
    {name: "Windows NSIS .exe", conclusion: "failure", html_url: "https://x/w"},
    {name: "Android APK (unsigned, arm64)", conclusion: $a, html_url: "https://x/a"},
    {name: "Android APK signing (release candidates, CI'"'"'s candidate key)", conclusion: $s, html_url: "https://x/s"},
    {name: "iOS IPA (unsigned, arm64)", conclusion: $i, html_url: "https://x/i"},
    {name: "Publish (releases, continuous, attestations)", conclusion: $p, html_url: "https://x/p"}]}' >"$FAKE/$1.json"
}
reset() { FAKE=$work/$1; export FAKE; mkdir "$FAKE"; echo '[]' >"$FAKE/issues.json"; : >"$FAKE/calls"; }
runs() { jq -s '{workflow_runs: .}' >"$FAKE/runs.json"; }
open_issue() { echo '[{"number": 5, "title": "Nightly failure: phone builds of a release candidate"}]' >"$FAKE/issues.json"; }
report() { PATH=$work/bin:$PATH GH_REPO=o/r "$here/phone-candidate-issue.sh" 7 >"$FAKE/out"; }
check() {
  if (eval "$2"); then echo "ok   $1"; else echo "FAIL $1"; cat "$FAKE/calls" "$FAKE/out"; exit 1; fi
}

reset android
{ run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z; run 2 v1.0.0-rc.2 2026-12-02T00:00:00Z; run 3 v1.0.0-rc.3-x 2026-12-03T00:00:00Z; } | runs
jobs 1 success success success
jobs 2 failure skipped success
report
check "a failed APK of the newest candidate opens the issue, naming the job" \
  'grep -q "^issue create --title Nightly failure: phone builds of a release candidate --label nightly-failure" "$FAKE/calls" && grep -q "https://x/a" "$FAKE/calls" && grep -q "v1.0.0-rc.2 was published without" "$FAKE/calls"'
check "the desktop jobs and the working phone job are not named" '! grep -qE "https://x/(w|i|s)" "$FAKE/calls"'

reset signing
run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z | runs
jobs 1 success failure success
open_issue
report
check "a failed signing job counts, on the open issue" 'grep -q "^issue comment 5" "$FAKE/calls" && ! grep -q "issue create" "$FAKE/calls"'

reset timeout
{ run 2 v1.0.0-rc.2 2026-12-02T00:00:00Z; run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z; } | runs
jobs 1 success success success
jobs 2 success success cancelled
open_issue
report
check "an IPA job that ran out of time (cancelled) counts, and the older green candidate does not close the issue" \
  'grep -q "https://x/i" "$FAKE/calls" && grep -q "v1.0.0-rc.2 was published" "$FAKE/calls" && ! grep -q "issue close" "$FAKE/calls"'

reset unpublished
run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z failure | runs
jobs 1 failure skipped failure skipped
report
check "a candidate that published nothing is not called published" 'grep -q "lost a phone app (and published nothing)" "$FAKE/calls" && ! grep -q "was published" "$FAKE/calls"'

reset green
{ run 2 v1.0.0-rc.2 2026-12-02T00:00:00Z; run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z; } | runs
jobs 1 failure skipped success
jobs 2 success success success
open_issue
report
check "a candidate with both apps closes it" 'grep -q "^issue close 5" "$FAKE/calls"'

reset skipped
{ run 2 v1.0.0-rc.2 2026-12-02T00:00:00Z; run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z; } | runs
jobs 1 failure skipped failure
jobs 2 skipped skipped skipped
report
check "a candidate that builds no phone app leaves the one before it reported" 'grep -q "v1.0.0-rc.1 was published without" "$FAKE/calls"'

reset cancelled
{ run 2 v1.0.0-rc.2 2026-12-02T00:00:00Z cancelled; run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z; } | runs
jobs 1 success success success
jobs 2 success skipped cancelled skipped
open_issue
report
check "a run cancelled before it published neither opens nor closes it" '[[ ! -s "$FAKE/calls" ]]'

reset broke-then-cancelled
run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z cancelled | runs
jobs 1 failure skipped success cancelled
report
check "a phone job that failed before its run was cancelled counts" 'grep -q "https://x/a" "$FAKE/calls"'

reset half
run 1 v1.0.0-rc.1 2026-12-01T00:00:00Z | runs
jobs 1 success success skipped
open_issue
report
check "one phone app without the other closes nothing" '[[ ! -s "$FAKE/calls" ]]'

reset names
for name in 'Android APK (unsigned, arm64)' 'Android APK signing (' 'iOS IPA (unsigned, arm64)' 'Publish ('; do
  check "release.yml has the job \"$name\"" "grep -qF '    name: $name' '$here/../../.github/workflows/release.yml'"
done
