#!/usr/bin/env bash
# release-sign-stable.yml, `gate` job (no secret in reach): may the stable tag be signed? It fails closed; a check that
# cannot be read counts as a refusal (docs/release/STABLE-SIGNING.md).
#
#   ci/release/stable-gate.sh --tag vX.Y.Z --run-id <release.yml run> --repo owner/name [--expedite "<reason>"]
#
# Run it from a full-history checkout of main. It requires that:
#   1. the tag's commit is on main, and the pinned identities on main are the ones at the tag;
#   2. a release candidate vX.Y.Z-rc.N of that very commit is published, and has been out for 48 hours. --expedite with a
#      reason lowers that to 2 hours, for a security fix, a broken stable release or the first release;
#   3. ci.yml and nightly.yml each have a run on that commit, and the newest of each succeeded.
#      A green ci.yml run counts only when its Rust, Playwright and Tauri E2E jobs passed: most merges run a small suite,
#      and a scheduled run may run nothing (docs/ci.md, "Main"). One of those is passed over for an older run.
#      A nightly whose only red job is "Windows (engine)", and that one only for its time limit, counts with a green
#      nightly-windows.yml run of the same commit: see windows_limit_only below;
#   4. release.yml's run --run-id built that tag and succeeded;
#   5. no open issue is labelled release-blocker or release-hold.
set -euo pipefail

tag=
run_id=
repo=
expedite=
while (($#)); do
  case "$1" in
    --tag) tag=${2:?}; shift 2 ;;
    --run-id) run_id=${2:?}; shift 2 ;;
    --repo) repo=${2:?}; shift 2 ;;
    --expedite) expedite=${2-}; shift 2 ;;
    *) echo "stable-gate: unknown option: $1" >&2; exit 1 ;;
  esac
done

die() { echo "::error::stable-gate: $*" >&2; exit 1; }

[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "--tag must be a stable vX.Y.Z (got '$tag')"
[[ "$run_id" =~ ^[0-9]+$ ]] || die "--run-id must be numeric (got '$run_id')"
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "--repo must be owner/name"
[[ -z "${WIN_REF:-}" || "$WIN_REF" =~ ^[0-9a-f]{40}$ ]] || die "the Windows signature must be a full 40-hex commit"
soak_hours=48
if [[ -n "$expedite" ]]; then
  ((${#expedite} >= 20)) || die "--expedite needs a reason a reader can check (20 characters or more)"
  soak_hours=2
fi

git fetch --quiet origin "+refs/tags/$tag:refs/tags/$tag" '+refs/heads/main:refs/remotes/origin/main'
sha=$(git rev-parse --verify "refs/tags/$tag^{commit}")
git merge-base --is-ancestor "$sha" refs/remotes/origin/main || die "$tag ($sha) is not on main"
git diff --quiet "$sha" refs/remotes/origin/main -- docs/release/signing-identities.json docs/release/release-key.asc \
  docs/release/release-backup-key.asc docs/release/windows-ca.pem ||
  die "the pinned signing identities on main differ from the ones at $tag"

# The candidates of this very commit that are published prereleases; the oldest one counts.
git fetch --quiet origin "+refs/tags/$tag-rc.*:refs/tags/$tag-rc.*"
published=
candidate=
while IFS= read -r rc; do
  [[ "$rc" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-rc\.[0-9]+$ ]] || continue
  [[ "$(git rev-parse --verify "refs/tags/$rc^{commit}")" == "$sha" ]] || continue
  at=$(gh api "repos/$repo/releases/tags/$rc" --jq 'select(.prerelease and (.draft | not)) | .published_at' 2>/dev/null) || continue
  [[ -n "$at" ]] || continue
  if [[ -z "$published" || "$at" < "$published" ]]; then
    published=$at
    candidate=$rc
  fi
done < <(git tag --list "$tag-rc.*")
[[ -n "$published" ]] || die "no published candidate $tag-rc.N was built from $sha; ship a candidate of this commit first"
age=$(jq -rn --arg at "$published" '((now - ($at | fromdate)) / 3600) | floor')
((age >= soak_hours)) || die "$candidate has been out for $age h; $tag needs $soak_hours h"

# windows_job JOBS ID WHERE [older]: the "Windows (engine)" job ID failed by its time limit alone. Its test step is the only
# one that was not green, and two sources agree on the reason: the step's times, which GitHub records, reach the limit,
# and the log has the runner's own line and no failed test or crash. With `older`, a job cancelled before anything failed
# is fine too. The reason for a no is in $why.
windows_job() {
  local step='cargo test --workspace (without dw-app)' limit=100 where="Windows (engine) of $3" state log
  state=$(jq -r --argjson id "$2" --arg step "$step" --argjson limit "$limit" --arg older "${4:-}" '.jobs[] | select(.id == $id)
    | if $older != "" and (.conclusion == "cancelled" or .conclusion == "skipped") and all(.steps[]?; .conclusion != "failure") then
        (if any(.steps[]?; .name == $step and .conclusion != "skipped") then "cancelled" else "never tested" end)
      else .steps | if [.[] | select(.conclusion != "success" and .conclusion != "skipped") | .name] != [$step] then "another step than its tests was not green"
        elif ([.[] | select(.conclusion == "success") | .name] | index("cargo test --workspace (without dw-app, build)") and index("cargo clippy (the Windows code paths)") | not)
          then "its build or clippy did not pass"
        elif (.[] | select(.name == $step) | (.completed_at | fromdate) - (.started_at | fromdate)) < $limit * 60 then "its tests ended before the limit"
        else "at the limit" end end' <<< "$1") || state="its steps cannot be read"
  case $state in
    "never tested") return 0 ;;
    "at the limit" | cancelled) ;;
    *) why="$where: $state"; return 1 ;;
  esac
  # curl, because some versions of gh refuse to print a log with terminal colours. It drops the token on the redirect.
  log=$(curl -fsSL --retry 3 --max-time 120 -H @- "https://api.github.com/repos/$repo/actions/jobs/$2/logs" \
    <<< "Authorization: Bearer ${GH_TOKEN:-$(gh auth token)}" | LC_ALL=C tr -d '\r' | LC_ALL=C sed -E $'s/\x1b\\[[0-9;]*m//g; s/^[^ ]*Z //') ||
    { why="the log of $where cannot be read"; return 1; }
  # Some versions of curl end well after an HTTP error, so the log must show the test step's own start.
  [[ "$(LC_ALL=C grep -cxF '##[group]Run cargo test --workspace --exclude dw-app --locked --no-fail-fast' <<< "$log")" == 1 ]] ||
    { why="the log of $where cannot be read, or lacks its tests"; return 1; }
  if [[ "$state" != cancelled && "$(LC_ALL=C grep -F '##[error]' <<< "$log")" != "##[error]The action '$step' has timed out after $limit minutes." ]]; then
    why="the log of $where does not show the time limit alone"
    return 1
  fi
  LC_ALL=C grep -qE 'FAILED|error: test failed|error: [0-9]+ targets? failed|process didn.t exit successfully' <<< "$log"
  [[ $? -eq 1 ]] || { why="the log of $where shows a failure"; return 1; }
}

# windows_limit_only NIGHTLY_RUN...: the nightly runs of this commit, the newest first. The newest is red only because
# "Windows (engine)" ran out of its own time, and the same tests have since passed on this very commit with a longer
# limit. Everything it cannot read or does not recognise is a no, with the reason in $why. It runs in a condition, where
# `set -e` is off, so each command is checked.
#
# In the last attempt of the newest run every other job passed. In every attempt of every run, no job failed but
# "Windows (engine)", and that one only by the limit (windows_job): a red test is not hidden by a rerun or a new run. A
# job that was cancelled in an older run, with nothing failed by then, says nothing either way.
#
# The newest run of nightly-windows.yml for the commit must be a green one, dispatched on main at a commit of main, with
# main's present copy of the workflow. Its title names the commit: GitHub sets it from the input that the checkout uses,
# before a job starts, so nothing the run executes can change it.
why=
windows_limit_only() {
  local newest=$1 workflow=.github/workflows/nightly-windows.yml
  local nightly attempts attempt jobs red id ids where runs run others head conclusion rerun
  for nightly in "$@"; do
    attempts=$(gh api "repos/$repo/actions/runs/$nightly" --jq 'select(.status == "completed") | .run_attempt') || attempts=
    [[ "$attempts" =~ ^[1-9][0-9]*$ ]] || { why="run $nightly has not finished, or cannot be read"; return 1; }
    for ((attempt = 1; attempt <= attempts; attempt++)); do
      where="run $nightly, attempt $attempt"
      jobs=$(gh api "repos/$repo/actions/runs/$nightly/attempts/$attempt/jobs?per_page=100" --jq 'select(.total_count == (.jobs | length))') &&
        [[ -n "$jobs" ]] || { why="the jobs of $where cannot be read"; return 1; }
      if [[ "$nightly" == "$newest" ]]; then
        id=$(jq -r '[.jobs[] | select(.name == "Windows (engine)")] | select(length == 1) | .[0].id' <<< "$jobs") &&
          [[ -n "$id" ]] || { why="$where has no single Windows (engine) job"; return 1; }
        if ((attempt == attempts)); then
          red=$(jq -r '[.jobs[] | select(.conclusion != "success" and
            ((.name == "Report the nightly'"'"'s result" and .conclusion == "skipped") | not)) | .name] | join(", ")' <<< "$jobs") || red=unreadable
          [[ "$red" == "Windows (engine)" ]] || { why="these jobs of $where did not pass: $red"; return 1; }
        fi
      fi
      # A cancelled job may have failed first: then one of its steps did.
      red=$(jq -r '[.jobs[] | select(.name != "Windows (engine)" and .conclusion != "success" and
        ((.conclusion != "skipped" and .conclusion != "cancelled") or any(.steps[]?; .conclusion == "failure"))) | .name] | join(", ")' <<< "$jobs") || red=unreadable
      [[ -z "$red" ]] || { why="these jobs of $where failed: $red"; return 1; }
      ids=$(jq -r '.jobs[] | select(.name == "Windows (engine)" and .conclusion != "success") | .id' <<< "$jobs") ||
        { why="the jobs of $where cannot be read"; return 1; }
      for id in $ids; do
        windows_job "$jobs" "$id" "$where" "$([[ "$nightly" == "$newest" ]] || echo older)" || return 1
      done
    done
  done

  runs=$(gh api "repos/$repo/actions/workflows/${workflow##*/}/runs?per_page=100" \
    --jq '[.workflow_runs[] | select(.display_title == "Windows engine tests at '"$sha"'")] | sort_by(.created_at) | reverse
      | (.[0] | select(. != null) | [.id, .path, .event, .head_branch, .status, .conclusion, .head_sha] | map(tostring) | join(" ")),
        "\(.[0].run_attempt) \([.[1:][] | select(.conclusion != "success") | .id | tostring] | join(","))"') ||
    { why="the ${workflow##*/} runs cannot be listed"; return 1; }
  others=${runs##*$'\n'}
  run=
  [[ "$runs" != *$'\n'* ]] || run=${runs%%$'\n'*}
  [[ -n "$run" ]] || { why="only the time limit of Windows (engine) is red; test it with: gh workflow run ${workflow##*/} --ref main -f sha=$sha"; return 1; }
  head=${run##* }
  [[ "$run" == "${run%% *} $workflow workflow_dispatch main completed success $head" && "$head" =~ ^[0-9a-f]{40}$ ]] ||
    { why="the newest ${workflow##*/} run for this commit is not a green one on main: $run"; return 1; }
  if ! git merge-base --is-ancestor "$head" refs/remotes/origin/main 2> /dev/null ||
    [[ "$(git rev-parse --verify --quiet "$head:$workflow")" != "$(git rev-parse --verify "refs/remotes/origin/main:$workflow")" ]]; then
    why="${workflow##*/} run ${run%% *} did not use main's present copy of the workflow"
    return 1
  fi
  # An earlier red longer run or attempt does not refuse, but the approver sees it.
  windows_run="${run%% *}, attempt ${others%% *}"
  rerun=
  for ((attempt = 1; attempt < ${others%% *}; attempt++)); do
    conclusion=$(gh api "repos/$repo/actions/runs/${run%% *}/attempts/$attempt" --jq '.conclusion | strings') && [[ -n "$conclusion" ]] ||
      { why="attempt $attempt of ${workflow##*/} run ${run%% *} cannot be read"; return 1; }
    [[ "$conclusion" == success ]] || rerun+="${rerun:+, }$attempt ($conclusion)"
  done
  [[ -z "$rerun" ]] || windows_run+="; earlier attempts that did not pass: $rerun"
  [[ -z "${others#* }" ]] || windows_run+="; earlier runs of it that did not pass: ${others#* }"
}

windows_run=
nightly_older=
full_ci='["Rust tests (Linux)", "UI tests (Playwright, axe)", "Tauri E2E (tauri-driver, Linux)"]'
for wf in ci.yml nightly.yml; do
  runs=$(gh api "repos/$repo/actions/workflows/$wf/runs?head_sha=$sha&per_page=100" \
    --jq '[.workflow_runs[] | select(.event != "pull_request")] | sort_by(.created_at) | reverse | .[] | "\(.status) \(.conclusion) \(.id)"') ||
    die "cannot list the $wf runs on $sha"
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
  else
    nightly_older=$(awk 'NR > 1 && $0 !~ /^completed success / { printf "%s%s (%s)", sep, $3, ($1 == "completed" ? $2 : $1); sep = ", " }' <<< "$runs")
  fi
  [[ "$counted" != "completed success "* ]] || continue
  if [[ "$wf" == nightly.yml && "$counted" == "completed failure "* ]]; then
    # shellcheck disable=SC2046 # one run id a word
    if [[ $(wc -l <<< "$runs") -ge 100 ]]; then why="too many nightly runs to check"; elif windows_limit_only $(awk '{ print $3 }' <<< "$runs"); then continue; fi
  fi
  die "$wf is not green on $sha (newest run that counts: ${counted:-none}${why:+; $why}); run it with: gh workflow run $wf --ref $tag"
done
nightly_note=
[[ -z "$windows_run" ]] || nightly_note="Windows (engine) hit its time limit in the nightly and passed in run $windows_run"
[[ -z "$nightly_older" ]] || nightly_note+="${nightly_note:+; }earlier nightly runs on this commit that were not green: $nightly_older"

run=$(gh api "repos/$repo/actions/runs/$run_id" --jq '[.path, .event, .head_branch, .head_sha, .conclusion] | @tsv') ||
  die "cannot read run $run_id"
[[ "$run" == ".github/workflows/release.yml"$'\t'"push"$'\t'"$tag"$'\t'"$sha"$'\t'"success" ]] ||
  die "run $run_id is not the green release.yml run of $tag at $sha (got: $run)"

for label in release-blocker release-hold; do
  open=$(gh api "repos/$repo/issues?state=open&labels=$label&per_page=100" --jq '[.[].number | tostring] | join(" ")') ||
    die "cannot list the open $label issues"
  [[ -z "$open" ]] || die "open $label issues: $open"
done

echo "stable-gate: $tag ($sha) may be signed: $candidate out for $age h (needs $soak_hours h), CI and Nightly green, no hold"
[[ -z "$nightly_note" ]] || echo "::warning::stable-gate: $nightly_note"
[[ -z "$expedite" ]] || echo "::warning::stable-gate: expedited: ${expedite//$'\n'/ }"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "tag_sha=$sha" >> "$GITHUB_OUTPUT"; fi
# What the approver of the signing job reads first.
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "## May $tag be signed? The gate says yes"
    echo
    echo "| | |"
    echo "|---|---|"
    echo "| Commit | \`$sha\` |"
    echo "| Tested as | $candidate, out for $age h (needs $soak_hours h) |"
    [[ -z "$nightly_note" ]] || echo "| Nightly | $nightly_note |"
    echo "| Expedited | ${expedite:+yes: }$(tr -d '\n\r|<>\`' <<<"${expedite:-no}") |"
    echo "| Release run | $run_id |"
    echo "| Windows signature | \`${WIN_REF:-not given}\` |"
    echo "| Workflow and scripts from main at | \`${GITHUB_SHA:-unknown}\` |"
    echo
    echo "Before approving: docs/release/STABLE-SIGNING.md, \"What the approver checks\"."
  } >> "$GITHUB_STEP_SUMMARY"
fi
