#!/usr/bin/env bash
# main-result.yml (phone-candidate): a release candidate publishes without a phone file whose job failed
# (docs/release/MOBILE-CANDIDATES.md), so one open issue labelled nightly-failure says so until a later candidate has
# both phone apps.
#
#   phone-candidate-issue.sh WORKFLOW_ID      release.yml's id
#
# Reports the newest candidate whose phone jobs ended, whichever run started this one. A candidate signed through
# DW_SIGN_RC=1 builds no phone app and says nothing. Needs gh (GH_TOKEN with actions: read and issues: write) and
# GH_REPO.
set -euo pipefail
workflow=${1:?release.yml workflow id}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source="phone builds of a release candidate"

runs=$(gh api "repos/$GH_REPO/actions/workflows/$workflow/runs?event=push&status=completed&per_page=100" \
  --jq '[.workflow_runs[] | select((.head_branch // "") | test("^v[0-9]+\\.[0-9]+\\.[0-9]+-rc\\.[0-9]+$"))]
    | sort_by(.created_at) | reverse | .[:10][] | "\(.id) \(.head_branch) \(.html_url)"')
while read -r run tag url; do
  [[ -n "$run" ]] || continue
  jobs=$(gh api "repos/$GH_REPO/actions/runs/$run/jobs?per_page=100" \
    --jq '[.jobs[] | select(.name | test("^(Android APK|iOS IPA)")) | {name, conclusion, html_url}]')
  failed=$(jq -r '.[] | select(.conclusion == "failure" or .conclusion == "timed_out") | "- [\(.name)](\(.html_url))"' <<<"$jobs")
  if [[ -n "$failed" ]]; then
    "$here/nightly-issue.sh" failed "$source" "$tag was built without a phone app, because these jobs failed: $url"$'\n\n'"$failed"$'\n\n'"The candidate is published without that file. The next candidate with both phone apps closes this issue."
    exit 0
  fi
  if jq -e '[.[] | select(.conclusion == "success") | .name[:7]] | index("Android") != null and index("iOS IPA") != null' <<<"$jobs" >/dev/null; then
    "$here/nightly-issue.sh" green "$source" "$tag built both phone apps: $url"
    exit 0
  fi
done <<<"$runs"
echo "phone-candidate-issue: no recent candidate built the phone apps; nothing to report"
