#!/usr/bin/env bash
# Tests phone-changes.sh and its Cargo dependency-graph walk. No network.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
git init -q "$work/repo"
cd "$work/repo"
mkdir -p ci/github rust/crates/{dw-app,dw-engine,dw-core,dw-target-only,tauri-plugin-dw-device,dw-testutil,dw-fuzz}/src rust/.cargo
cp "$here/phone-changes.sh" "$here/phone-crates.py" ci/github/
cat > rust/crates/dw-app/Cargo.toml <<'EOF'
[package]
name = "dw-app"
[dependencies]
dw-engine = { path = "../dw-engine" }
tauri-plugin-dw-device = { path = "../tauri-plugin-dw-device" }
[dev-dependencies]
dw-testutil = { path = "../dw-testutil" }
EOF
cat > rust/crates/dw-engine/Cargo.toml <<'EOF'
[package]
name = "dw-engine"
[dependencies]
dw-core = { path = "../dw-core" }
[target.'cfg(target_os = "android")'.dependencies]
dw-target-only = { path = "../dw-target-only" }
EOF
for crate in dw-core dw-target-only tauri-plugin-dw-device dw-testutil dw-fuzz; do
  printf '[package]\nname = "%s"\n[dependencies]\n' "$crate" > "rust/crates/$crate/Cargo.toml"
done
printf x > rust/crates/dw-app/src/lib.rs
printf x > rust/crates/dw-engine/src/lib.rs
printf x > rust/crates/dw-core/src/lib.rs
printf x > rust/crates/dw-target-only/src/lib.rs
printf x > rust/crates/tauri-plugin-dw-device/src/lib.rs
printf x > rust/crates/dw-testutil/src/lib.rs
printf x > rust/crates/dw-fuzz/src/lib.rs
printf x > rust/Cargo.lock
printf x > rust/rust-toolchain.toml
printf x > rust/.cargo/config.toml
git add .
base=$(git commit-tree "$(git write-tree)" -m base)

expect() {
  local name=$1 want_android=$2 want_ios=$3 file=$4
  git read-tree -u --reset "$base"
  mkdir -p "${file%/*}"
  if [[ $file == ci/github/phone-crates.py ]]; then
    printf '\n# changed\n' >> "$file"
  else
    printf y > "$file"
  fi
  git add -- "$file"
  git update-ref HEAD "$(git commit-tree "$(git write-tree)" -p "$base" -m change)"
  local got
  got=$(ci/github/phone-changes.sh)
  [[ $got == *"android=$want_android"* && $got == *"ios=$want_ios"* ]] || {
    echo "FAIL: $name: expected android=$want_android ios=$want_ios, got $got"
    return 1
  }
  echo "ok: $name"
}

expect "a transitive phone crate runs both compiles" true true rust/crates/dw-core/src/lib.rs
expect "a target-table phone crate runs both compiles" true true rust/crates/dw-target-only/src/lib.rs
expect "the app runs both compiles" true true rust/crates/dw-app/src/lib.rs
expect "a dev-only crate is skipped" false false rust/crates/dw-testutil/src/lib.rs
expect "the fuzz workspace is skipped" false false rust/crates/dw-fuzz/src/lib.rs
expect "a test source is skipped" false false rust/crates/dw-engine/src/restore_tests.rs
expect "the Android native project runs Android only" true false rust/crates/dw-app/gen/android/app/src/main/AndroidManifest.xml
expect "the iOS native project runs iOS only" false true rust/crates/dw-app/gen/apple/Sources/Generated.swift
expect "the toolchain runs both compiles" true true rust/rust-toolchain.toml
expect "the graph helper runs both compiles" true true ci/github/phone-crates.py
expect "the CI workflow runs both compiles" true true .github/workflows/ci.yml
echo "ok: the dependency graph excludes dev-only and independent crates"
