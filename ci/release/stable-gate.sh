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
#      and a scheduled run may run nothing (docs/ci.md, "Main"). One of those is passed over for an older run, and so is a
#      green nightly.yml run that skipped its suites because an earlier one had passed them: that one decides;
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

nightly_older=
full_ci='["Rust tests (Linux)", "UI tests (Playwright, axe)", "Tauri E2E (tauri-driver, Linux)"]'
# nightly.yml's `decide` skips all of its suites or none.
full_nightly='["Regtest suites (T1)"]'
for wf in ci.yml nightly.yml; do
  runs=$(gh api "repos/$repo/actions/workflows/$wf/runs?head_sha=$sha&per_page=100" \
    --jq '[.workflow_runs[] | select(.event != "pull_request")] | sort_by(.created_at) | reverse | .[] | "\(.status) \(.conclusion) \(.id)"') ||
    die "cannot list the $wf runs on $sha"
  want=$full_ci
  [[ "$wf" == ci.yml ]] || want=$full_nightly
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
  if [[ "$wf" == nightly.yml ]]; then
    nightly_older=$(awk 'NR > 1 && $0 !~ /^completed success / { printf "%s%s (%s)", sep, $3, ($1 == "completed" ? $2 : $1); sep = ", " }' <<< "$runs")
  fi
  [[ "$counted" != "completed success "* ]] || continue
  die "$wf is not green on $sha (newest run that counts: ${counted:-none}); run it with: gh workflow run $wf --ref $tag"
done
nightly_note=${nightly_older:+earlier nightly runs on this commit that were not green: $nightly_older}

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
