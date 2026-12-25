# shellcheck shell=bash disable=SC2034,SC2154 # the variables are shared with the script that sources this
# What stable-gate.sh (may the tag be signed?) and promotion-gate.sh (may the release become Latest?) both require.
# Sourced, with `repo` set and a `die` that ends the script: whatever cannot be read is a refusal.

# The app tests a pre-release must pass: workflow, the start of the run's title, and a word for the command line.
app_tests=("macos-qa.yml|macOS app test|macos" "rc-smoke.yml|Windows app test|windows" "linux-smoke.yml|Linux app test|linux")

# counted_run WORKFLOW COMMIT: the newest run of ci.yml or nightly.yml on the commit goes to `counted` as "status
# conclusion id", or empty when there is none. A green run counts only when its suites passed: most merges run ci.yml's small
# suite, a scheduled run of it may run nothing (docs/ci.md, "Main"), and nightly.yml skips its suites when an earlier run on
# the commit had passed them. One of those is passed over for an older run. Sets nightly_note, the earlier nightly runs that
# were not green.
counted_run() {
  local wf=$1 runs run missing older want='["Rust tests (Linux)", "UI tests (Playwright, axe)", "Tauri E2E (tauri-driver, Linux)"]'
  # nightly.yml's `decide` skips all of its suites or none.
  [[ "$wf" == ci.yml ]] || want='["Regtest suites (T1)"]'
  runs=$(gh api "repos/$repo/actions/workflows/$wf/runs?head_sha=$2&per_page=100" \
    --jq '[.workflow_runs[] | select(.event != "pull_request")] | sort_by(.created_at, .id) | reverse | .[] | "\(.status) \(.conclusion) \(.id)"') ||
    die "cannot list the $wf runs on $2"
  counted=
  while read -r run; do
    if [[ "$run" == "completed success "* ]]; then
      missing=$(gh api "repos/$repo/actions/runs/${run##* }/jobs?per_page=100" \
        --jq "$want - [.jobs[] | select(.conclusion == \"success\") | .name] | length") || die "cannot list the jobs of $wf run ${run##* }"
      [[ "$missing" == 0 ]] || continue
    fi
    counted=$run
    break
  done <<< "$runs"
  [[ "$wf" == nightly.yml ]] || return 0
  older=$(awk 'NR > 1 && $0 !~ /^completed success / { printf "%s%s (%s)", sep, $3, ($1 == "completed" ? $2 : $1); sep = ", " }' <<< "$runs")
  nightly_note=${older:+earlier nightly runs on this commit that were not green: $older}
}

# require_green COMMIT TAG: the runs of ci.yml and nightly.yml that count succeeded. They go to ci_run and nightly_run.
require_green() {
  local wf
  for wf in ci.yml nightly.yml; do
    counted_run "$wf" "$1"
    [[ "$counted" == "completed success "* ]] ||
      die "$wf is not green on $1 (newest run that counts: ${counted:-none}); run it with: gh workflow run $wf --ref $2"
    if [[ "$wf" == ci.yml ]]; then ci_run=${counted##* }; else nightly_run=${counted##* }; fi
  done
}

# require_no_hold: no open issue is labelled release-blocker or release-hold.
require_no_hold() {
  local label open
  for label in release-blocker release-hold; do
    open=$(gh api "repos/$repo/issues?state=open&labels=$label&per_page=100" --jq '[.[].number | tostring] | join(" ")') ||
      die "cannot list the open $label issues"
    [[ -z "$open" ]] || die "open $label issues: $open"
  done
}

# state_of: what the title and the page of the release on stdin (GitHub's JSON) say: under-test, taken-back, promoted or
# released. A version that is taken back says so in its title too. A promotion never writes the title, so the word stays
# when the promotion's page goes over the warning.
title_mark=" (taken back)"
has_title_mark() { [[ "$(jq -r '.name // ""')" == *"$title_mark" ]]; }
page_of() { jq -r '.body // ""' | python3 -I "$here/release-page.py" state; }
state_of() {
  local json
  json=$(cat)
  if has_title_mark <<< "$json"; then echo taken-back; else page_of <<< "$json"; fi
}

# read_latest: the tag of the Latest release goes to `latest`, empty when there is none. Only a 404 means none.
read_latest() {
  local err rc=0
  err=$(mktemp)
  latest=$(gh api "repos/$repo/releases/latest" --jq .tag_name 2> "$err") || rc=$?
  if ((rc)); then
    grep -q 'HTTP 404' "$err" || { cat "$err" >&2; rm -f "$err"; die "cannot read the Latest release"; }
    latest=
  fi
  rm -f "$err"
}

# newer A B: version A is newer than version B.
newer() { [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -1)" == "$1" ]]; }

# is_out FILE: does the full release in FILE count as released? Otherwise the reason goes to `why`. One that is under test or
# taken back was made a full release by hand; one that the workflow did not publish with the signed update manifest
# (release-publish.sh, DW_ALLOW_UNSIGNED_STABLE) would leave installed copies without updates.
is_out() {
  local state
  state=$(state_of < "$1") || die "cannot tell what the page of $(jq -r .tag_name "$1") says"
  why=
  case "$state" in
    released | promoted) ;;
    under-test | taken-back) why="its page or title says '$state': somebody made it a full release by hand, and it never passed its gate"; return 1 ;;
    *) die "cannot tell what the page of $(jq -r .tag_name "$1") says" ;;
  esac
  jq -e '.author.login == "github-actions[bot]" and (["stable-update.json", "stable-update.json.asc"] - [.assets[].name] == [])' "$1" > /dev/null ||
    { why="the workflow did not publish it with a signed update manifest"; return 1; }
}
# taken_back_since LATEST TAG: the versions between them that were taken back go to `back`, the oldest first. They may still be
# installed.
taken_back_since() {
  back=$(gh api "repos/$repo/releases" --paginate --jq '.[] | select((.draft | not) and .prerelease and (.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+$"))
    and (((.body // "") | test("(^|\n)<!-- taken-back -->")) or ((.name // "") | endswith("'"$title_mark"'")))) | .tag_name') ||
    die "cannot list the versions that were taken back"
  back=$(printf '%s\n' "$1" "$back" "$2" | grep . | sort -t. -k1.2,1n -k2,2n -k3,3n -u |
    awk -v from="$1" -v to="$2" '$0 == to { exit } from == "" || seen { print } $0 == from { seen = 1 }')
}

# baseline_of TAG: what the gate compares the stored formats of TAG with.
baseline_of() {
  local latest back
  read_latest
  taken_back_since "$latest" "$1"
  echo "Latest ${latest:-nothing}, taken back ${back:-nothing}" | tr '\n' ' ' | sed 's/ $//'
}

# require_newer TAG: it is newer than the Latest release, whose tag goes to `latest`.
require_newer() {
  read_latest
  [[ -n "$latest" ]] || return 0
  [[ "$latest" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the Latest release is '$latest', not a stable version"
  [[ "$1" != "$latest" ]] || die "$1 is the Latest release already"
  newer "$1" "$latest" || die "$1 is older than the Latest release, $latest"
}
