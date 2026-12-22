#!/usr/bin/env bash
# main-result.yml (phone-candidate): a release candidate publishes without a phone file whose job failed
# (docs/release/MOBILE-CANDIDATES.md), so one open issue labelled nightly-failure says so until a later candidate has
# both phone apps.
#
#   phone-candidate-issue.sh WORKFLOW_ID      release.yml's id
#
# Reports the newest candidate that built the phone apps, whichever run started this one. Needs gh (GH_TOKEN with
# actions: read and issues: write) and GH_REPO.
set -euo pipefail
workflow=${1:?release.yml workflow id}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source="phone builds of a release candidate"

runs=$(gh api "repos/$GH_REPO/actions/workflows/$workflow/runs?event=push&status=completed&per_page=100" \
  --jq '[.workflow_runs[] | select((.head_branch // "") | test("^v[0-9]+\\.[0-9]+\\.[0-9]+-rc\\.[0-9]+$"))]
    | sort_by(.created_at) | reverse | .[:10][] | "\(.id) \(.head_branch) \(.html_url) \(.conclusion)"')
while read -r run tag url ended; do
  [[ -n "$run" ]] || continue
  jobs=$(gh api "repos/$GH_REPO/actions/runs/$run/jobs?per_page=100" --jq '[.jobs[] | {name, conclusion, html_url}]')
  phone=$(jq '[.[] | select(.name | test("^(Android APK|iOS IPA)"))]' <<<"$jobs")
  # No phone app was built: a candidate signed through DW_SIGN_RC=1.
  jq -e 'any(.conclusion != "skipped")' <<<"$phone" >/dev/null || continue
  published=$(jq 'any(.name[:7] == "Publish" and .conclusion == "success")' <<<"$jobs")
  # GitHub reports a job that ran out of time as cancelled.
  failed=$(jq -r '.[] | select(.conclusion == "failure" or .conclusion == "timed_out" or .conclusion == "cancelled") | "- [\(.name)](\(.html_url))"' <<<"$phone")
  built=$(jq '[.[] | select(.conclusion == "success") | .name] | any(startswith("Android APK (")) and any(startswith("iOS IPA"))' <<<"$phone")
  broke=$(jq 'any(.conclusion == "failure" or .conclusion == "timed_out")' <<<"$phone")
  if [[ -z "$failed" && "$built" == true ]]; then
    "$here/nightly-issue.sh" green "$source" "$tag built both phone apps: $url"
  elif [[ -z "$failed" ]]; then
    echo "phone-candidate-issue: $tag has no result for both phone apps; nothing to report"
  elif [[ "$ended" == cancelled && "$published" == false && "$broke" == false ]]; then
    echo "phone-candidate-issue: $tag was cancelled before it published; nothing to report"
  else
    outcome="was published without a phone app"
    [[ "$published" == true ]] || outcome="lost a phone app (and published nothing)"
    "$here/nightly-issue.sh" failed "$source" "$tag $outcome: $url"$'\n\n'"These jobs failed or ran out of time:"$'\n\n'"$failed"$'\n\n'"The next candidate that builds both phone apps closes this issue."
  fi
  exit 0
done <<<"$runs"
echo "phone-candidate-issue: no recent candidate built the phone apps; nothing to report"
