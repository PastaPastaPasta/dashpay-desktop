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

entries() { grep -vE '^(#|$)' || true; }
die() { echo "::error::stored-formats: $*" >&2; exit 1; }
has() { [[ -n "$(git ls-tree "$1" -- "$2")" ]]; } # has COMMIT PATH

# definition NAME: the Rust struct or enum NAME from stdin with its serde attributes, without comments and other attributes.
definition() {
  awk -v name="$1" '
    { gsub(/[[:space:]]+/, " "); sub(/^ /, "") }
    /^\/\// || /^#\[(derive|ts|doc|cfg|allow)/ || /^$/ { next }
    !on && /^#\[serde/ { attributes = attributes $0 "\n"; next }
    !on && $0 ~ "^(pub(\\([a-z]+\\))? )?(struct|enum) " name "( |<|\\(|;|$)" { printf "%s", attributes; on = 1; first = 1 }
    !on { attributes = ""; next }
    { sub(/ ?\/\/.*/, ""); print }
    /^}/ || (first && /;$/) { exit }
    { first = 0 }'
}

# What commit $1 has for the entry PATH ($2) and NAME ($3, may be empty). Nothing when it is not there.
value() {
  local text
  has "$1" "$2" || return 0
  if [[ -z "$3" ]]; then
    git ls-tree -r "$1" -- "$2"
    return
  fi
  text=$(git show "$1:$2") || die "cannot read $2 at $1"
  case $3 in
    type:*) definition "${3#type:}" <<< "$text" ;;
    *) grep -E "(^|[^A-Za-z0-9_])const $3: " <<< "$text" || true ;;
  esac
}

case ${1:-} in
changed)
  old=$(git rev-parse --verify "${2:?OLD}^{commit}") new=$(git rev-parse --verify "${3:?NEW}^{commit}")
  [[ -z "${4:-}" || "$4" == --phones ]] || { echo "unknown option: $4" >&2; exit 2; }
  # A constant can have moved since: the lists of both versions count, and the one here, which decides where they disagree.
  here=$(entries < "$list") || die "cannot read $list"
  [[ -n "$here" ]] || die "$list is empty"
  has "$new" "$list" || die "$3 has no $list, so nothing says what it stores"
  news=$(git show "$new:$list") || die "cannot read $list at $3"
  news=$(entries <<< "$news")
  [[ -n "$news" ]] || die "$list is empty at $3"
  olds= # a version from before the list
  if has "$old" "$list"; then olds=$(git show "$old:$list") || die "cannot read $list at $2"; olds=$(entries <<< "$olds"); fi
  all=$(printf '%s\n' "$here" "$news" "$olds" | awk 'NF { key = $0; sub(/^(-|phone) /, "", key); if (!seen[key]++) print }')
  compared=0
  while read -r path name rest; do
    line=$path${name:+ $name}${rest:+ $rest}
    [[ "$path" != - ]] || continue
    if [[ "$path" == phone ]]; then
      [[ "${4:-}" == --phones ]] || continue
      path=$name name=$rest
    fi
    was=$(value "$old" "$path" "$name")
    is=$(value "$new" "$path" "$name")
    if [[ -z "$was$is" ]]; then
      # Only on main: newer than both versions. In a list of theirs, it must be there.
      ! grep -qxF -- "$line" <<< "$news"$'\n'"$olds" || die "the list names $path${name:+ $name}, but neither $2 nor $3 has it"
      continue
    fi
    compared=$((compared + 1))
    [[ "$was" == "$is" ]] || echo "$path${name:+ $name}"
  done <<< "$all"
  ((compared)) || die "nothing to compare between $2 and $3"
  ;;
check)
  rc=0
  all=$(entries < "$list" | sed -E 's/^(-|phone) //')
  [[ -n "$all" ]] || die "$list is empty"
  listed=$(awk 'NF == 2 && $2 !~ /^type:/' <<< "$all" | LC_ALL=C sort)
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
  done < <(awk 'NF == 1' <<< "$all")
  # A stored type, and every type of ours inside it.
  while read -r path name; do
    [[ -n "$path" ]] || continue
    body=$([[ ! -f "$path" ]] || definition "${name#type:}" < "$path")
    [[ -n "$body" ]] || { echo "::error file=$list::$path has no ${name#type:}" >&2; rc=1; continue; }
    for inner in $(sed -E 's/#\[[^]]*\]//' <<< "$body" | tail -n +2 | grep -oE '[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*' | LC_ALL=C sort -u); do
      # A field's type, or what an enum's variant holds; not the variant's own name.
      grep -qE "(:|\\(|<|, ?)[^=]*(^|[^A-Za-z0-9_])$inner([^A-Za-z0-9_]|$)" <<< "$(tail -n +2 <<< "$body")" || continue
      git grep --untracked -qE "^(pub(\\([a-z]+\\))? )?(struct|enum) $inner( |<|\\(|;|$)" -- "$(cut -d/ -f1-3 <<< "$path")/src/*.rs" || continue
      grep -qE " type:$inner$" <<< "$all" || { echo "::error file=$list::$path ${name#type:} holds a $inner, which the list does not name" >&2; rc=1; }
    done
  done < <(awk '$2 ~ /^type:/' <<< "$all")
  exit "$rc"
  ;;
*) echo "usage: $0 changed OLD NEW [--phones] | check" >&2; exit 2 ;;
esac
