# shellcheck shell=bash disable=SC2034,SC2154 # the variables are shared with the script that sources this
# What stable-gate.sh (may the tag be signed?) and promotion-gate.sh (may the release become Latest?) both require.
# Sourced, with `repo` set and a `die` that ends the script: whatever cannot be read is a refusal.

# require_green COMMIT TAG: ci.yml and nightly.yml each have a run on the commit, and the newest of each succeeded. A
# green ci.yml run counts only when its Rust, Playwright and Tauri E2E jobs passed: most merges run a small suite, and a
# scheduled run may run nothing (docs/ci.md, "Main"). One of those is passed over for an older run.
# Sets ci_run and nightly_run, the runs that count, and nightly_note, the earlier nightly runs that were not green.
require_green() {
  local wf runs run counted missing older=
  local full_ci='["Rust tests (Linux)", "UI tests (Playwright, axe)", "Tauri E2E (tauri-driver, Linux)"]'
  for wf in ci.yml nightly.yml; do
    runs=$(gh api "repos/$repo/actions/workflows/$wf/runs?head_sha=$1&per_page=100" \
      --jq '[.workflow_runs[] | select(.event != "pull_request")] | sort_by(.created_at) | reverse | .[] | "\(.status) \(.conclusion) \(.id)"') ||
      die "cannot list the $wf runs on $1"
    counted=${runs%%$'\n'*}
    if [[ "$wf" == ci.yml ]]; then
      counted=
      while read -r run; do
        if [[ "$run" == "completed success "* ]]; then
          missing=$(gh api "repos/$repo/actions/runs/${run##* }/jobs?per_page=100" \
            --jq "$full_ci - [.jobs[] | select(.conclusion == \"success\") | .name] | length") || die "cannot list the jobs of $wf run ${run##* }"
          [[ "$missing" == 0 ]] || continue
        fi
        counted=$run
        break
      done <<< "$runs"
      ci_run=${counted##* }
    else
      older=$(awk 'NR > 1 && $0 !~ /^completed success / { printf "%s%s (%s)", sep, $3, ($1 == "completed" ? $2 : $1); sep = ", " }' <<< "$runs")
      nightly_run=${counted##* }
    fi
    [[ "$counted" != "completed success "* ]] || continue
    die "$wf is not green on $1 (newest run that counts: ${counted:-none}); run it with: gh workflow run $wf --ref $2"
  done
  nightly_note=${older:+earlier nightly runs on this commit that were not green: $older}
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

# require_newer TAG: it is newer than the Latest release, whose tag goes to `latest`.
require_newer() {
  read_latest
  [[ -n "$latest" ]] || return 0
  [[ "$latest" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the Latest release is '$latest', not a stable version"
  [[ "$1" != "$latest" ]] || die "$1 is the Latest release already"
  [[ "$(printf '%s\n%s\n' "$1" "$latest" | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -1)" == "$1" ]] ||
    die "$1 is older than the Latest release, $latest"
}
