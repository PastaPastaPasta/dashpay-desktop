#!/usr/bin/env bash
# Make a tested stable pre-release the Latest release, or take a bad one back (docs/release/STABLE-SIGNING.md). Nothing
# else in this repository makes a pre-release Latest.
#
#   ci/release/promote.sh vX.Y.Z --repo owner/name
#       runs promotion-gate.sh and refuses unless it passes; then one API call makes the release Latest and replaces the
#       notice on its page by the gate's record. For a version that is released already, it only makes sure that the newest
#       released one is Latest
#   ci/release/promote.sh --take-back vX.Y.Z --reason "<what is wrong>" --repo owner/name
#       one call makes it a pre-release again and puts a warning on its page, a second one makes the version before it
#       Latest. If there is none, nothing is Latest until the next version. Needs no gate. The version never becomes
#       Latest again
#
# Both can be run again after a failure. Run it from an up-to-date checkout of main, with a login that may edit releases.
# shellcheck disable=SC2016 # jq programs in single quotes
set -euo pipefail

tag=
repo=
reason=
back=0
while (($#)); do
  case "$1" in
    --take-back) back=1; shift ;;
    --reason) reason=${2:?}; shift 2 ;;
    --repo) repo=${2:?}; shift 2 ;;
    v*) [[ -z "$tag" ]] || { echo "promote: one version at a time" >&2; exit 1; }; tag=$1; shift ;;
    *) echo "promote: unknown option: $1" >&2; exit 1 ;;
  esac
done
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
die() { echo "::error::promote: $*" >&2; exit 1; }
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "name a stable version vX.Y.Z (got '$tag')"
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "--repo must be owner/name"
# shellcheck source=ci/release/gate-lib.sh
source "$here/gate-lib.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The repository this script is in, whatever directory it is called from.
cd "$here/../.."

release() { gh api "repos/$repo/releases/tags/$1"; }
# edit ID JQ-ARGS...: one PATCH with everything that changes.
edit() {
  local id=$1
  shift
  jq -n "$@" > "$work/edit.json"
  local -a headers=()
  [[ -z "${edit_etag:-}" ]] || headers=(-H "If-Match: $edit_etag")
  gh api -X PATCH "repos/$repo/releases/$id" "${headers[@]}" --input "$work/edit.json" --silent
}
release_with_etag() { # release_with_etag TAG FILE: fetch a release and its ETag for an optimistic conditional write
  local response=$work/release-with-headers
  gh api --include "repos/$repo/releases/tags/$1" > "$response" || return
  etag=$(sed -n 's/^[Ee][Tt][Aa][Gg]:[[:space:]]*//p' "$response" | tail -1 | tr -d '\r')
  [[ -n "$etag" ]] || die "cannot read the ETag of the release $1"
  awk 'BEGIN { body=0 } body { print; next } /^\r?$/ { body=1; next }' "$response" > "$2"
}
baseline_now() {
  local all
  read_latest
  all=$(gh api "repos/$repo/releases" --paginate \
    --jq '.[] | select((.draft | not) and .prerelease and (.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+$")) and ((.body // "") | test("(^|\\n)<!-- taken-back -->"))) | .tag_name') || die "cannot list the versions that were taken back"
  back_now=$(printf '%s\n' "$latest" "$all" "$tag" | grep . | sort -t. -k1.2,1n -k2,2n -k3,3n -u |
    awk -v from="$latest" -v to="$tag" '$0 == to { exit } from == "" || seen { print } $0 == from { seen = 1 }')
  printf 'latest=%s\ntaken-back=%s\n' "$latest" "$back_now"
}
latest_is() { # GitHub can answer from before the change for a moment
  local n
  for n in 1 2 3 4 5; do
    read_latest
    [[ "$latest" != "$1" ]] || return 0
    [[ $n == 5 ]] || sleep "${DW_RETRY_SECONDS:-3}"
  done
  return 1
}
state_of() { # state_of FILE: what the page of the release in FILE says
  jq -r '.body // ""' "$1" | python3 -I "$here/release-page.py" state
}
newer() { [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -1)" == "$1" ]]; }
# is_out FILE: does the full release in FILE count as released? Otherwise the reason goes to `why`. One that is under test or
# taken back was made a full release by hand; one that the workflow did not publish with the signed update manifest
# (release-publish.sh, DW_ALLOW_UNSIGNED_STABLE) would leave installed copies without updates.
is_out() {
  local state
  state=$(state_of "$1") || die "cannot tell what the page of $(jq -r .tag_name "$1") says"
  why=
  case "$state" in
    released | promoted) ;;
    under-test | taken-back) why="its page is '$state': somebody made it a full release by hand, and it never passed its gate"; return 1 ;;
    *) die "cannot tell what the page of $(jq -r .tag_name "$1") says" ;;
  esac
  jq -e '.author.login == "github-actions[bot]" and (["stable-update.json", "stable-update.json.asc"] - [.assets[].name] == [])' "$1" > /dev/null ||
    { why="the workflow did not publish it with a signed update manifest"; return 1; }
}
# What this script has just done itself. GitHub can answer from before a write for a moment, so these win over what it says.
is_known_out=
is_known_gone=
# newest_released [BEFORE]: the newest version that is out, older than BEFORE if that is given, goes to `newest`, and its
# release to newest.json.
newest_released() {
  local v all n
  for n in 1 2 3 4 5; do
    [[ $n == 1 ]] || sleep "${DW_RETRY_SECONDS:-3}"
    newest=
    all=$(gh api "repos/$repo/releases" --paginate \
      --jq '.[] | select((.draft or .prerelease | not) and (.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+$"))) | .tag_name') || die "cannot list the releases"
    while read -r v; do
      [[ -n "$v" && "$v" != "$is_known_gone" ]] || continue
      [[ -z "${1:-}" ]] || newer "$1" "$v" || continue
      release "$v" > "$work/newest.json" || die "cannot read the release $v"
      if is_out "$work/newest.json"; then newest=$v; break; fi
      [[ "$v" != "$is_known_out" ]] || break # from before this script promoted it
      echo "::warning::promote: $v does not count: $why. Take it back" >&2
    done < <(sort -t. -k1.2,1nr -k2,2nr -k3,3nr <<< "$all")
    [[ -n "$is_known_out" && "$newest" != "$is_known_out" ]] || return 0
    [[ -z "$newest" ]] || ! newer "$newest" "$is_known_out" || return 0
  done
  die "$is_known_out is released, but GitHub's list does not show it yet; run this again in a minute"
}
# settle: Latest is the newest version that is out. Two people can work at the same time, and the last write wins, also when
# it is the older version; and when a version is taken back, GitHub falls back to any other full release. So every change
# ends here, whoever came second puts it right, and running this script again does too.
settle() {
  local n
  newest_released
  read_latest
  for n in 1 2 3 4; do
    if [[ "$latest" == "$newest" ]]; then
      echo "promote: ${newest:-nothing} is Latest"
      [[ -n "$newest" ]] || echo "promote: no version is released: installed copies find no update until the next one"
      return
    fi
    if [[ -z "$newest" ]]; then
      latest_is "" || die "no version is released, but GitHub names $latest as Latest; take it back too, or check the releases page and run this again"
      continue
    fi
    edit "$(jq .id "$work/newest.json")" '{make_latest: "true"}'
    latest_is "$newest" || true
    newest_released # another one can have come out in the meantime
  done
  die "Latest does not settle: it is ${latest:-nothing}, and should be ${newest:-nothing}. Is somebody else changing releases? Run this again"
}

if ((back)); then
  ((${#reason} >= 20)) || die "--reason must tell users what is wrong (20 characters or more)"
  release "$tag" > "$work/release.json" || die "$tag has no published release"
  if [[ "$(state_of "$work/release.json")" != taken-back || "$(jq .prerelease "$work/release.json")" != true ]]; then
    newest_released "$tag"
    jq -r '.body // ""' "$work/release.json" |
      python3 -I "$here/release-page.py" taken-back "$tag" --reason "$reason" ${newest:+--use "$newest"} > "$work/page.md"
    edit "$(jq .id "$work/release.json")" --rawfile body "$work/page.md" '{prerelease: true, make_latest: "false", body: $body}'
    echo "promote: $tag is a pre-release again, with a warning on its page"
  fi
  is_known_gone=$tag
  settle
  exit 0
fi

[[ -z "$reason" ]] || die "--reason belongs to --take-back"
# The gate that decides is main's, not an older or edited copy.
git fetch --quiet origin '+refs/heads/main:refs/remotes/origin/main'
git diff --quiet refs/remotes/origin/main -- ci/release && [[ -z "$(git status --porcelain -- ci/release)" ]] ||
  die "ci/release differs from main: run this from an up-to-date checkout of main"
release "$tag" > "$work/release.json" || die "$tag has no published release"
if [[ "$(jq .prerelease "$work/release.json")" == false ]]; then
  is_out "$work/release.json" ||
    die "$tag is a full release, but $why. Installed copies may be offered it. Take it back now: ci/release/promote.sh --take-back $tag --reason \"...\" --repo $repo"
  echo "promote: $tag is released already"
  read_latest
  [[ "$latest" == "$tag" ]] || require_no_hold
  is_known_out=$tag
  settle
  exit 0
fi
"$here/promotion-gate.sh" --tag "$tag" --repo "$repo" --record "$work/record.md" --baseline "$work/baseline" || die "$tag stays a pre-release"
# The format comparison is tied to the Latest and taken-back versions observed by the gate.
require_no_hold
require_newer "$tag"
[[ "$(baseline_now)" == "$(cat "$work/baseline")" ]] ||
  die "the Latest or taken-back release set changed while the gate ran; run the gate again"
release_with_etag "$tag" "$work/release.json" || die "cannot read the release $tag"
[[ "$(jq .prerelease "$work/release.json")" == true ]] || die "somebody changed the release $tag while its gate ran; run this again"
jq -r '.body // ""' "$work/release.json" | python3 -I "$here/release-page.py" promoted "$tag" --record "$work/record.md" > "$work/page.md"
# If take-back changed this release after the read, GitHub rejects the conditional write.
edit_etag=$etag
edit "$(jq .id "$work/release.json")" --rawfile body "$work/page.md" '{prerelease: false, make_latest: "true", body: $body}' ||
  die "the release $tag changed while it was being promoted; run the gate again"
unset edit_etag
is_known_out=$tag
settle
