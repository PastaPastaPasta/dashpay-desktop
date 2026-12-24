#!/usr/bin/env bash
# ci.yml (changes), on a pull request: do the changed files need android-check, ios-check and phone-ui? Prints android=,
# ios= and suite= (docs/ci.md, "The phone app"). Compares HEAD, the merge commit, with its first parent.
set -euo pipefail

# What the phone builds compile. The graph is the normal and build dependency
# closure of dw-app and tauri-plugin-dw-device. Tests, examples, the CLI and
# fuzz targets are not in the phone app.
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
phone_crates_file=$(mktemp)
graph_failed=false
if python3 "$here/phone-crates.py" > "$phone_crates_file"; then
  mapfile -t phone_crates < "$phone_crates_file"
else
  echo "phone-changes: dependency graph unavailable, checking all Rust paths" >&2
  graph_failed=true
  phone_crates=()
fi
phone_crate() {
  local crate=$1 wanted
  for wanted in "${phone_crates[@]}"; do [[ $crate == "$wanted" ]] && return 0; done
  return 1
}
phone='^ci/android/|^ci/github/(android-(sdk|gradle-setup|compile-check)|phone-changes|pool-runner|rust-toolchain-only|install-protoc|tenderdash-sources)\.sh$|^ci/github/phone-crates\.py$|^\.github/actions/(pinned-sources|pool-runner)/|^apps/desktop/scripts/android-check\.sh$|^\.github/workflows/ci\.yml$'
not_phone='^rust/(bin|fuzz)/|/tests?/|/(examples|benches|testdata|fixtures)/|(^|/)(tests?|[^/]*_tests?)\.(rs|swift)$|\.md$'
apple='\.swift$|^rust/Cargo\.lock$|^rust/crates/dw-app/gen/apple/|^rust/crates/tauri-plugin-dw-device/ios/|^ci/github/ios-(compile-check\.sh|swift-)'
# What runs the phone suite, which no other pull request job would try. Its specs and the renderer wait for main.
suite_itself='^\.github/workflows/phone-ui\.yml$|^apps/desktop/(scripts/phone-suite\.sh|playwright\.mobile\.config\.ts)$'
list=$(mktemp)
trap 'rm -f "$list" "$phone_crates_file"' EXIT
# NUL-separated: git quotes unusual names otherwise.
git diff --no-renames --name-only -z HEAD^1 HEAD > "$list"
android=false ios=false suite=false any=false
while IFS= read -r -d '' f; do
  any=true
  phone_file=false
  if [[ $f =~ $phone ]]; then
    phone_file=true
  elif [[ $f == rust/Cargo.toml || $f == rust/Cargo.lock || $f == rust/rust-toolchain.toml || $f == rust/.cargo/* || $f == rust/vendor/* ]]; then
    phone_file=true
  elif [[ $f =~ ^rust/crates/([^/]+)/ ]] && { [[ $graph_failed == true ]] || phone_crate "${BASH_REMATCH[1]}"; } && [[ ! $f =~ $not_phone ]]; then
    phone_file=true
  fi
  if [[ $phone_file == true && ! $f =~ $not_phone ]]; then
    # Shared Rust and manifests are built for both phone targets. Native source
    # is target-specific, so only its matching job is selected.
    if [[ $f =~ ^rust/crates/(dw-app/gen/android|tauri-plugin-dw-device/android)/ || $f =~ \.kt$ ]]; then
      android=true
    elif [[ $f =~ ^rust/crates/(dw-app/gen/apple|tauri-plugin-dw-device/ios)/ || $f =~ \.swift$ ]]; then
      ios=true
    else
      android=true
      ios=true
    fi
  fi
  if [[ $f =~ $apple ]]; then ios=true; fi
  if [[ $f =~ $suite_itself ]]; then suite=true; fi
done < "$list"
[[ $any == true ]] || android=true ios=true suite=true
printf 'android=%s\nios=%s\nsuite=%s\n' "$android" "$ios" "$suite"
