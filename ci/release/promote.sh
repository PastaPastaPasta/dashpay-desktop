#!/usr/bin/env bash
# Make a tested stable pre-release the Latest release, or take a bad one back (docs/release/STABLE-SIGNING.md). Nothing
# else in this repository makes a pre-release Latest.
#
#   ci/release/promote.sh vX.Y.Z --repo owner/name
#       runs promotion-gate.sh and refuses unless it passes; then one API call makes the release Latest and replaces the
#       notice on its page by the gate's record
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
  gh api -X PATCH "repos/$repo/releases/$id" --input "$work/edit.json" --silent
}
latest_is() { # GitHub can answer from before the change for a moment
  local n
  for n in 1 2 3 4 5; do
    [[ "$(gh api "repos/$repo/releases/latest" --jq .tag_name)" != "$1" ]] || return 0
    [[ $n == 5 ]] || sleep "${DW_RETRY_SECONDS:-3}"
  done
  return 1
}

if ((back)); then
  ((${#reason} >= 20)) || die "--reason must tell users what is wrong (20 characters or more)"
  release "$tag" > "$work/release.json" || die "$tag has no published release"
  # The newest released version before it. A pre-release never counts, nor one that was taken back, which is one again.
  before=$(gh api "repos/$repo/releases" --paginate --jq '.[] | select((.draft or .prerelease | not) and (.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+$"))) | .tag_name' |
    { cat; echo "$tag"; } | sort -t. -k1.2,1n -k2,2n -k3,3n -u | awk -v t="$tag" '$0 == t { print prev; exit } { prev = $0 }')
  page=$(jq -r '.body // ""' "$work/release.json" | python3 -I "$here/release-page.py" state)
  if [[ "$page" != taken-back || "$(jq .prerelease "$work/release.json")" != true ]]; then
    jq -r '.body // ""' "$work/release.json" |
      python3 -I "$here/release-page.py" taken-back "$tag" --reason "$reason" ${before:+--use "$before"} > "$work/page.md"
    edit "$(jq .id "$work/release.json")" --rawfile body "$work/page.md" '{prerelease: true, make_latest: "false", body: $body}'
    echo "promote: $tag is a pre-release again, with a warning on its page"
  fi
  read_latest
  if [[ -z "$before" ]]; then
    [[ "$latest" != "$tag" ]] || die "$tag is taken back, but GitHub still names it as Latest; check the releases page and run this again"
    echo "promote: no released version is older than $tag. ${latest:-Nothing} is Latest${latest:+ still}; ship the next version soon"
  # Only when nothing newer is out: taking back an old version leaves Latest alone.
  elif [[ -z "$latest" || "$latest" == "$tag" || "$latest" == "$before" ||
    "$(printf '%s\n%s\n' "$latest" "$before" | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -1)" == "$before" ]]; then
    release "$before" > "$work/before.json" || die "cannot read $before"
    edit "$(jq .id "$work/before.json")" '{make_latest: "true"}'
    latest_is "$before" || die "$tag is taken back, but GitHub does not name $before as Latest yet; check the releases page and run this again"
    echo "promote: $before is Latest"
  else
    echo "promote: $latest stays Latest"
  fi
  exit 0
fi

[[ -z "$reason" ]] || die "--reason belongs to --take-back"
# The gate that decides is main's, not an older or edited copy.
git fetch --quiet origin '+refs/heads/main:refs/remotes/origin/main'
git diff --quiet refs/remotes/origin/main -- ci/release && [[ -z "$(git status --porcelain -- ci/release)" ]] ||
  die "ci/release differs from main: run this from an up-to-date checkout of main"
read_latest
if [[ "$latest" == "$tag" ]]; then
  release "$tag" > "$work/release.json" || die "cannot read the release $tag"
  page=$(jq -r '.body // ""' "$work/release.json" | python3 -I "$here/release-page.py" state)
  [[ "$page" == released ]] ||
    die "$tag is Latest, but never passed its gate: its page is '$page', so somebody made it Latest by hand. Installed copies are offered it. Take it back now: ci/release/promote.sh --take-back $tag --reason \"...\" --repo $repo"
  echo "promote: $tag is Latest already"
  exit 0
fi
"$here/promotion-gate.sh" --tag "$tag" --repo "$repo" --record "$work/record.md" || die "$tag stays a pre-release"
release "$tag" > "$work/release.json" || die "cannot read the release $tag"
jq -r '.body // ""' "$work/release.json" | python3 -I "$here/release-page.py" promoted "$tag" --record "$work/record.md" > "$work/page.md"
edit "$(jq .id "$work/release.json")" --rawfile body "$work/page.md" '{prerelease: false, make_latest: "true", body: $body}'
latest_is "$tag" || die "GitHub does not name $tag as Latest yet; check the releases page and run this again"
echo "promote: $tag is Latest"
