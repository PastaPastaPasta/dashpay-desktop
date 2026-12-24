#!/usr/bin/env bash
# Select reviewed pull requests, test their merge as one batch, and merge the batch members.
#
# The workflow that calls this script is trusted and runs from main. Pull request code is only
# fetched into the temporary branch used by the separately dispatched CI run. The script never
# executes a pull request's scripts itself.
#
# Environment
#   GH_REPO, GH_TOKEN       repository and GitHub token (normally supplied by Actions)
#   DRAIN_BATCH_PRS         comma-separated PR numbers, or all eligible PRs when empty
#   DRAIN_BATCH_MAX         maximum members, default 8
#   DRAIN_BATCH_DRY_RUN     true prints the plan and does not push, test or merge
#   DRAIN_BATCH_PLAN        test fixture, one `number|head sha` row per PR
set -euo pipefail

repo=${GH_REPO:?set GH_REPO}
max=${DRAIN_BATCH_MAX:-8}
dry_run=${DRAIN_BATCH_DRY_RUN:-false}
requested=${DRAIN_BATCH_PRS:-}
api="repos/$repo"

die() { echo "::error::$*" >&2; exit 1; }
is_requested() {
  [[ -z $requested ]] && return 0
  local item
  IFS=',' read -ra items <<< "$requested"
  for item in "${items[@]}"; do [[ $item == "$1" ]] && return 0; done
  return 1
}

check_name() {
  local checks=$1 name=$2
  jq -e --arg name "$name" '
    ([.check_runs[] | select(.name == $name)] | sort_by(.completed_at // .started_at // .created_at) | last // {})
    | (.status == "completed" and (.conclusion == "success" or .conclusion == "skipped"))' <<< "$checks" >/dev/null
}

status_name() {
  local statuses=$1 name=$2
  jq -e --arg name "$name" '
    ([.statuses[] | select(.context == $name)] | sort_by(.updated_at // .created_at) | last // {})
    | .state == "success"' <<< "$statuses" >/dev/null
}

visual_line() {
  local body=$1 sha=$2 files=$3
  [[ $files != *$'\n'apps/desktop/src/* && $files != apps/desktop/src/* &&
     $files != *$'\n'apps/desktop/e2e/* && $files != apps/desktop/e2e/* ]] && return 0
  grep -Eq "^Visual: .* at (${sha}|${sha:0:8})[[:space:]]*$" <<< "$body"
}

eligible_from_api() {
  local base_sha=$1
  local prs pr number draft base head checks statuses files body compare
  prs=$(gh api --paginate "$api/pulls?state=open&base=main&per_page=100") || die "could not list pull requests"
  while IFS= read -r pr; do
    number=$(jq -r '.number' <<< "$pr")
    is_requested "$number" || continue
    [[ $(jq -r '.draft' <<< "$pr") == false ]] || continue
    [[ $(jq -r '.base.ref' <<< "$pr") == main ]] || continue
    base=$(jq -r '.base.sha' <<< "$pr")
    head=$(jq -r '.head.sha' <<< "$pr")
    [[ $base == "$base_sha" ]] || { echo "skip #$number: base moved" >&2; continue; }
    compare=$(gh api "$api/compare/$base_sha...$head") || { echo "skip #$number: compare failed" >&2; continue; }
    [[ $(jq -r '.behind_by' <<< "$compare") == 0 ]] || { echo "skip #$number: branch is behind main" >&2; continue; }
    checks=$(gh api "$api/commits/$head/check-runs?per_page=100") || continue
    statuses=$(gh api "$api/commits/$head/status") || continue
    for name in "What this pull request changes" "Rust lint (fmt, clippy)" "Rust tests (Linux)" \
      "Tauri renderer (tokens, tsc, vitest)" "UI tests (Playwright, axe)"; do
      check_name "$checks" "$name" || { echo "skip #$number: $name is not green" >&2; continue 2; }
    done
    # These checks are path-selected and are not all branch-protection contexts. If one ran, the
    # drain treats its latest result as part of merge readiness instead of silently bypassing it.
    for prefix in "Android compile" "iOS compile" "Phone UI tests"; do
      if jq -e --arg prefix "$prefix" '.check_runs | any(.[]; (.name | startswith($prefix)))' <<< "$checks" >/dev/null; then
        check_name "$checks" "$prefix (phone app)" 2>/dev/null ||
          check_name "$checks" "$prefix" || { echo "skip #$number: $prefix is not green" >&2; continue 2; }
      fi
    done
    status_name "$statuses" "Funds review gate" || { echo "skip #$number: funds review gate is not green" >&2; continue; }
    if jq -e '.check_runs | any(.[]; .name == "PastaClaw review")' <<< "$checks" >/dev/null; then
      check_name "$checks" "PastaClaw review" || { echo "skip #$number: review is not green" >&2; continue; }
    fi
    files=$(gh api "$api/pulls/$number/files?per_page=100" --jq '.[].filename' | paste -sd $'\n' -) || continue
    body=$(jq -r '.body // ""' <<< "$pr")
    visual_line "$body" "$head" "$files" || { echo "skip #$number: Visual line is missing for $head" >&2; continue; }
    printf '%s|%s\n' "$number" "$head"
  done < <(jq -c '.[]' <<< "$prs")
}

eligible_from_fixture() {
  local line number head files body
  while IFS='|' read -r number head files body; do
    [[ -n $number ]] || continue
    is_requested "$number" || continue
    printf '%s|%s\n' "$number" "$head"
  done < "$DRAIN_BATCH_PLAN"
}

if [[ -n ${DRAIN_BATCH_PLAN:-} ]]; then
  base_sha=${DRAIN_BATCH_BASE_SHA:-fixture-main}
  plan=$(eligible_from_fixture)
else
  base_sha=$(gh api "$api/git/ref/heads/main" --jq '.object.sha') || die "could not read main"
  red=$(gh issue list --repo "$repo" --state open --label nightly-failure --limit 100 --json number --jq 'length') ||
    die "could not read the red-main issue state"
  (( red == 0 )) || die "main has $red open nightly-failure issue(s)"
  plan=$(eligible_from_api "$base_sha")
fi
mapfile -t rows < <(printf '%s\n' "$plan" | sed '/^$/d' | head -n "$max")
if ((${#rows[@]} == 0)); then
  echo "drain-batch: no eligible pull requests at main $base_sha"
  exit 0
fi

numbers=()
heads=()
for row in "${rows[@]}"; do
  IFS='|' read -r number head _ _ <<< "$row"
  numbers+=("$number")
  heads+=("$head")
done
printf 'drain-batch: main %s, pull requests %s\n' "$base_sha" "${numbers[*]}"
if [[ $dry_run == true ]]; then
  printf 'drain-batch: dry run, no branch, CI run, status or merge was created\n'
  exit 0
fi
[[ -z ${DRAIN_BATCH_PLAN:-} ]] || die 'DRAIN_BATCH_PLAN is only valid with DRAIN_BATCH_DRY_RUN=true'

command -v git >/dev/null || die 'git is required'
git fetch --no-tags origin main
branch="drain-batch-${GITHUB_RUN_ID:-manual}-$(date -u +%Y%m%d%H%M%S)"
remote_branch="refs/heads/$branch"
cleanup() {
  git merge --abort >/dev/null 2>&1 || true
  git switch --detach "$base_sha" >/dev/null 2>&1 || true
  git branch -D "$branch" >/dev/null 2>&1 || true
  if [[ ${pushed:-false} == true ]]; then
    gh api -X DELETE "$api/git/refs/$remote_branch" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
git switch --detach "$base_sha"
git switch -c "$branch"
for number in "${numbers[@]}"; do
  git fetch --no-tags origin "pull/$number/head:refs/remotes/origin/drain-pr-$number"
  git merge --no-edit --no-ff "refs/remotes/origin/drain-pr-$number" || die "pull request #$number conflicts in the batch"
done
git push origin "HEAD:$remote_branch"
pushed=true

started=$(date -u +%s)
gh workflow run ci.yml --repo "$repo" --ref "$branch"
run_id=''
for _ in $(seq 1 180); do
  runs=$(gh api "$api/actions/workflows/ci.yml/runs?branch=$branch&event=workflow_dispatch&per_page=20") || true
  run_id=$(jq -r --argjson started "$started" \
    '[.workflow_runs[] | select((.created_at | fromdateiso8601) >= $started)] | sort_by(.created_at) | last | .id // empty' <<< "$runs") || run_id=
  [[ -n $run_id ]] && break
  sleep 10
done
[[ -n $run_id ]] || die "the batch CI run was not created"
echo "drain-batch: waiting for CI run $run_id"
for _ in $(seq 1 1080); do
  run=$(gh api "$api/actions/runs/$run_id") || die "could not read CI run $run_id"
  status=$(jq -r '.status' <<< "$run")
  conclusion=$(jq -r '.conclusion // ""' <<< "$run")
  echo "drain-batch: CI $run_id $status ${conclusion:-pending}"
  [[ $status == completed ]] || { sleep 10; continue; }
  [[ $conclusion == success ]] || die "batch CI run $run_id ended $conclusion"
  jobs=$(gh api "$api/actions/runs/$run_id/jobs?per_page=100") || die "could not read batch jobs"
  jq -e 'any(.jobs[]; .name == "Rust tests (Linux)" and .conclusion == "success")' <<< "$jobs" >/dev/null ||
    die "batch CI run $run_id did not produce a successful full Rust result"
  break
done
[[ ${status:-} == completed && ${conclusion:-} == success ]] || die "batch CI run timed out"

for i in "${!numbers[@]}"; do
  number=${numbers[$i]}
  head=${heads[$i]}
  current=$(gh api "$api/pulls/$number" --jq '.head.sha + " " + (.base.ref // "")') || die "could not re-read #$number"
  [[ $current == "$head main" ]] || { echo "skip #$number: head or base changed" >&2; continue; }
  python3 ci/github/funds-gate.py check --repo "$repo" --pr "$number" --sha "$head" ||
    die "funds review gate changed for #$number"
  gh api "$api/statuses/$head" -f state=success -f context=drain-batch \
    -f description="merged-batch CI $run_id passed" -f target_url="https://github.com/$repo/actions/runs/$run_id" >/dev/null
  result=$(gh api -X PUT "$api/pulls/$number/merge" -f sha="$head" -f merge_method=merge) || {
    echo "::error::pull request #$number could not be merged after the batch passed" >&2
    continue
  }
  [[ $(jq -r '.merged' <<< "$result") == true ]] || {
    echo "::error::pull request #$number was not merged: $(jq -r '.message // "unknown"' <<< "$result")" >&2
    continue
  }
  echo "drain-batch: merged #$number"
done
