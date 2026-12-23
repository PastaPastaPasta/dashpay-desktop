#!/usr/bin/env bash
# Tests ci/github/pr-jobs.sh on merge commits in a throwaway repository. No network.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
git init -q "$work/repo"
cd "$work/repo"
moves=rust/crates/dw-engine/src/platform/platform_moves.rs
mkdir -p apps/desktop/{e2e/{mobile,visual.spec.ts-snapshots},src/{styles,screens,api/generated}} rust/crates/{dw-engine/src/platform,dw-units/src} docs/contracts ci
printf '{\n  "name": "app",\n  "version": "1.0.0",\n  "dependencies": {\n    "a": "1.0.0"\n  }\n}\n' > apps/desktop/package.json
printf '[package]\nversion = "1"\n[features]\n# fuzzing\nfee-meter = ["drive/full"]\n' > rust/crates/dw-engine/Cargo.toml
printf '[package]\n' > rust/crates/dw-units/Cargo.toml
printf 'platform = { git = "https://github.com/o/platform", rev = "1" }\nserde = "1"\n' > rust/Cargo.toml
printf 'fn a() {}\n/// What the fee source keeps: the band.\n    bound: (1, 2),\nfn label() {}\n' > "$moves"
echo x | tee apps/desktop/src/styles/app.css apps/desktop/src/screens/Home.tsx apps/desktop/src/api/generated/commands.ts docs/ci.md \
  apps/desktop/e2e/{home.spec.ts,axe.ts,mobile/{home.spec,phone}.ts,visual.spec.ts-snapshots/home.png} apps/desktop/playwright.config.ts \
  docs/contracts/a.md ci/a.sh rust/crates/dw-units/src/lib.rs rust/crates/dw-engine/src/platform/{credit_costs,withdrawal}.rs > /dev/null
git add apps rust docs ci
base=$(git commit-tree "$(git write-tree)" -m base)

# expect NAME "key=value ..." FILE SED: the outputs for a pull request that edits FILE with SED, or removes it (SED `-`).
expect() {
  local got want line
  git read-tree -u --reset "$base"
  if [[ $4 == - ]]; then
    git rm -q --cached "$3"
  else
    sed "$4" "$3" > "$work/new"
    cp "$work/new" "$3"
    git add -- "$3"
  fi
  git update-ref HEAD "$(git commit-tree "$(git write-tree)" -p "$base" -m merge)"
  if ! got=$("$here/pr-jobs.sh" 2> "$work/err"); then
    echo "FAIL: $1: $(tail -n 1 "$work/err")"
    fail=1
    return
  fi
  for want in $2; do
    line=$(grep "^${want%%=*}=" <<< "$got")
    [[ $line == "$want" ]] || { echo "FAIL: $1: expected $want, got $line"; fail=1; return; }
  done
  echo "ok: $1"
}

css=apps/desktop/src/styles/app.css pkg=apps/desktop/package.json engine=rust/crates/dw-engine
expect "a document runs nothing" "rust=false lint=false renderer=false ui=false fees=false" docs/ci.md 's/x/y/'
expect "a contract runs everything but the UI tests" "rust=true lint=true renderer=true ui=false crates=" docs/contracts/a.md 's/x/y/'
expect "a screen runs the renderer job only" "rust=false renderer=true ui=false" apps/desktop/src/screens/Home.tsx 's/x/y/'
expect "a generated binding runs the Rust jobs too" "rust=true renderer=true ui=false" apps/desktop/src/api/generated/commands.ts 's/x/y/'
expect "a stylesheet runs the UI tests" "rust=false renderer=true ui=true" "$css" 's/x/y/'
expect "a removed stylesheet does too" "renderer=true ui=true" "$css" -
expect "a version bump in package.json does not" "renderer=true ui=false" "$pkg" 's/"version": "1.0.0"/"version": "1.0.1"/'
expect "a dependency in package.json does" "ui=true" "$pkg" 's/"a": "1.0.0"/"a": "1.0.1"/'
expect "so does a version bump with a dependency" "ui=true" "$pkg" 's/1\.0\.0/1.0.1/'
expect "so does a nested version key" "ui=true" "$pkg" 's/    "a": "1.0.0"/    "version": "1.0.1"/'
e2e=apps/desktop/e2e
expect "a UI test runs the UI tests" "rust=false renderer=true ui=true" $e2e/home.spec.ts 's/x/y/'
expect "a removed UI test does too" "ui=true" $e2e/home.spec.ts -
expect "so does a helper of theirs" "ui=true" $e2e/axe.ts 's/x/y/'
expect "so does their configuration" "ui=true" apps/desktop/playwright.config.ts 's/x/y/'
expect "a phone test does not: that suite skips it" "renderer=true ui=false" $e2e/mobile/home.spec.ts 's/x/y/'
expect "a phone helper does: that suite imports some" "ui=true" $e2e/mobile/phone.ts 's/x/y/'
expect "a screenshot does not: only the nightly compares" "renderer=true ui=false" $e2e/visual.spec.ts-snapshots/home.png 's/x/y/'
expect "a crate tests that crate" "rust=true crates=dw-units fees=false" rust/crates/dw-units/src/lib.rs 's/x/y/'
expect "a script tests the whole workspace" "rust=true crates=" ci/a.sh 's/x/y/'
expect "a fee bound runs the fee tests" "crates=dw-engine fees=true" $engine/src/platform/credit_costs.rs 's/x/y/'
expect "another engine file does not" "crates=dw-engine fees=false" $engine/src/platform/withdrawal.rs 's/x/y/'
expect "a bound in platform_moves.rs does" "fees=true" "$moves" 's/(1, 2)/(1, 3)/'
expect "its other code does not" "fees=false" "$moves" 's/fn label/fn name/'
expect "nor does a comment about a bound" "fees=false" "$moves" 's/the band/a band/'
expect "the fee-meter feature does" "fees=true" $engine/Cargo.toml 's/drive.full/drive/'
expect "the rest of that manifest does not" "fees=false" $engine/Cargo.toml 's/fuzzing/fuzz/'
expect "a new Platform revision does" "fees=true crates=" rust/Cargo.toml 's/rev = "1"/rev = "2"/'
expect "another dependency does not" "fees=false crates=" rust/Cargo.toml 's/serde = "1"/serde = "2"/'
FUNDS_FULL_SUITE=true expect "the funds switch runs everything on a funds path" "rust=true ui=true crates=" rust/crates/dw-units/src/lib.rs 's/x/y/'
exit "$fail"
