#!/usr/bin/env bash
# Did the way a wallet is stored change between two releases? By the list in ci/release/stored-formats.txt, not by a
# person's judgement (docs/release/STABLE-SIGNING.md).
#
#   ci/release/stored-formats.sh changed OLD NEW [--phones]
#       prints each stored format that differs between the two commits; no output means none does. A format only one of
#       them has differs too. Formats of the phone apps count only with --phones: a stable release ships desktop files
#   ci/release/stored-formats.sh check
#       the list names every version constant in rust/, and nothing that is gone
#
# It sees declared versions and migrations. A change of an encoding whose version nobody raised goes unnoticed, as it
# would in the app itself.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
list=ci/release/stored-formats.txt

entries() { grep -vE '^(#|$)' "$list"; }

# What commit $1 has for the entry PATH ($2) and NAME ($3, may be empty).
value() {
  if [[ -z "$3" ]]; then
    git ls-tree -r "$1" -- "$2"
  elif git cat-file -e "$1:$2" 2> /dev/null; then
    git show "$1:$2" | { grep -E "(^|[^A-Za-z0-9_])const $3: " || true; }
  fi
}

case ${1:-} in
changed)
  old=$(git rev-parse --verify "${2:?OLD}^{commit}") new=$(git rev-parse --verify "${3:?NEW}^{commit}")
  [[ -z "${4:-}" || "$4" == --phones ]] || { echo "unknown option: $4" >&2; exit 2; }
  while read -r path name rest; do
    [[ "$path" != - ]] || continue
    if [[ "$path" == phone ]]; then
      [[ "${4:-}" == --phones ]] || continue
      path=$name name=$rest
    fi
    was=$(value "$old" "$path" "$name") is=$(value "$new" "$path" "$name")
    [[ "$was" == "$is" ]] || echo "$path${name:+ $name}"
  done < <(entries)
  ;;
check)
  rc=0
  listed=$(entries | sed -E 's/^(-|phone) //' | awk 'NF == 2' | LC_ALL=C sort)
  dup=$(uniq -d <<< "$listed")
  [[ -z "$dup" ]] || { echo "::error file=$list::listed twice: $dup" >&2; rc=1; }
  # Unit tests in files of their own are left out; their constants describe other versions' files.
  found=$(git grep --untracked -hoE --heading 'const ([A-Z0-9]+_)*(SCHEMA|FORMAT|VERSION|VER)(_[A-Z0-9]+)*: ' -- 'rust/crates/*.rs' 'rust/bin/*.rs' \
    ':!*/tests/*' ':!*/tests.rs' ':!*_tests.rs' ':!*/testing.rs' |
    awk '/^rust\// { path = $0; next } { sub(/^const /, ""); sub(/: $/, ""); print path, $0 }' | LC_ALL=C sort -u)
  while read -r line; do
    [[ -n "$line" ]] || continue
    echo "::error file=$list::$line is a version constant the list does not name: is it the version of something a wallet stores?" >&2
    rc=1
  done < <(LC_ALL=C comm -23 <(echo "$found") <(echo "$listed"))
  while read -r line; do
    [[ -n "$line" ]] || continue
    echo "::error file=$list::$line is gone: remove it, or name what replaced it" >&2
    rc=1
  done < <(LC_ALL=C comm -13 <(echo "$found") <(echo "$listed"))
  while read -r path; do
    [[ -e "$path" ]] || { echo "::error file=$list::$path is gone" >&2; rc=1; }
  done < <(entries | awk 'NF == 1')
  exit "$rc"
  ;;
*) echo "usage: $0 changed OLD NEW [--phones] | check" >&2; exit 2 ;;
esac
