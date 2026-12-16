#!/usr/bin/env bash
# release.yml (ios): the unsigned iOS app for testers, staged as OUT_DIR/dashpay-mobile-<version>-ios-arm64.ipa, and its
# path echoed. Testers re-sign it with their own Apple ID (docs/release/MOBILE-CANDIDATES.md).
#
#   ci/github/ios-release-build.sh OUT_DIR VERSION
#
# An `xcodebuild archive` of gen/apple for iphoneos (arm64) in the release configuration, with code signing off. The
# project's "Build Rust Code" phase (apps/desktop/scripts/ios-tauri.sh, with no Tauri CLI running) builds the renderer
# and dw-app for aarch64-apple-ios itself. The app's Info.plist then gets CFBundleShortVersionString X.Y.Z and
# CFBundleVersion from ci/github/mobile-version.sh (the committed plist says 1.0.0 for both), and the .app is zipped
# under Payload/ as an .ipa.
# SwiftPM resolves one remote package while the Tauri plugins' Swift code builds: swift-rs, which Tauri's iOS API
# package names `from: "1.0.9"`. Every Package.resolved the build leaves must pin it, and anything else it resolves, to
# a revision listed in SWIFT_PINS below, or the build fails before anything is staged.
# Needs macOS with Xcode (DEVELOPER_DIR or xcode-select), rustup with rust/rust-toolchain.toml's toolchain and the
# aarch64-apple-ios target, node and pnpm with apps/desktop's packages installed, and the pinned-sources protoc.
# Signing for TestFlight or the App Store is not here: see "Signed iOS builds (later)" in MOBILE-CANDIDATES.md.
set -euo pipefail

out=${1:?usage: $0 OUT_DIR VERSION}
version=${2:?usage: $0 OUT_DIR VERSION}

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
apple=$root/rust/crates/dw-app/gen/apple
# repository revision (git commit) and version of every remote Swift package the build may resolve.
SWIFT_PINS="https://github.com/brendonovich/swift-rs 207e4bfe5d36fdd0cc08f28d1849ff94ac7e24b8"
SWIFT_RS_URL="https://github.com/Brendonovich/swift-rs"
SWIFT_RS_REV="207e4bfe5d36fdd0cc08f28d1849ff94ac7e24b8"
SWIFT_RS_VERSION="1.0.9"

[[ "$(uname -s)" == Darwin ]] || { echo "ios-release-build: needs macOS" >&2; exit 1; }
xcodebuild -version >&2
code=$("$here/mobile-version.sh" code "$version")
short=$("$here/mobile-version.sh" short "$version")
work=${RUNNER_TEMP:-$(mktemp -d)}/ios-build
rm -rf "$work"
mkdir -p "$work"
# The project's resource folder `assets` is empty, so git keeps no copy; the Tauri CLI recreates it before a build
# (docs/mobile.md), and so does this.
mkdir -p "$apple/assets"

# The engine reads DW_BUILD_VERSION at compile time: in the environment and as a build setting, which Xcode exports
# to the build phase either way. protoc and node by path as well, in case the phase's PATH is Xcode's short one.
PROTOC=${PROTOC:-$(command -v protoc)} NODE_BINARY=${NODE_BINARY:-$(command -v node)}
export PROTOC NODE_BINARY
echo "ios-release-build: protoc $PROTOC, node $NODE_BINARY, pnpm $(command -v pnpm), cargo $(command -v cargo)" >&2

# Pin swift-rs BEFORE SwiftPM resolves anything (#2283): unpack every iOS dependency crate with `cargo metadata`
# and seed a Package.resolved next to every Swift package in the graph (Tauri's mobile/ios-api, the plugins' ios/,
# and rust/crates/tauri-plugin-dw-device/ios). Clean up any seeded file inside the repo checkout on exit.
seeded=()
cleanup_seeded() {
  for f in "${seeded[@]+"${seeded[@]}"}"; do
    [[ "$f" == "$root/"* ]] && rm -f "$f"
  done
}
trap cleanup_seeded EXIT

touch "$work/marker"
cargo metadata --manifest-path "$root/rust/crates/dw-app/Cargo.toml" \
  --filter-platform aarch64-apple-ios --locked --format-version 1 \
  > "$work/ios-cargo-metadata.json"
python3 -I - "$work/ios-cargo-metadata.json" "$SWIFT_RS_URL" "$SWIFT_RS_REV" "$SWIFT_RS_VERSION" \
  > "$work/seeded-packages.txt" <<'PY'
import json, pathlib, sys
meta_path, url, rev, ver = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
with open(meta_path, encoding="utf-8") as fh:
    meta = json.load(fh)
resolved_doc = json.dumps({
    "pins": [
        {
            "identity": "swiftrs",
            "kind": "remoteSourceControl",
            "location": url,
            "state": {
                "revision": rev,
                "version": ver,
            },
        }
    ],
    "version": 2,
}, indent=2) + "\n"
written = []
seen = set()
for pkg in meta.get("packages", []):
    pkg_dir = pathlib.Path(pkg["manifest_path"]).parent
    for ps in sorted(pkg_dir.rglob("Package.swift")):
        if ".build" in ps.parts or "target" in ps.parts:
            continue
        target = ps.parent / "Package.resolved"
        if target in seen:
            continue
        seen.add(target)
        target.write_text(resolved_doc, encoding="utf-8")
        written.append(str(target))
if not written:
    sys.exit("::error::ios-release-build: found no Swift Package.swift in the iOS dependency graph to pin")
for path in written:
    print(path)
PY
while IFS= read -r f; do
  [[ -n "$f" ]] && seeded+=("$f")
done < "$work/seeded-packages.txt"
((${#seeded[@]})) || { echo "::error::ios-release-build: seeded 0 Swift Package.resolved files before archive" >&2; exit 1; }
echo "ios-release-build: seeded Package.resolved before resolution for ${#seeded[@]} Swift package(s)" >&2

DW_BUILD_VERSION=$version xcodebuild -project "$apple/dw-app.xcodeproj" -scheme dw-app_iOS -configuration release \
  -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath "$work/dd" -archivePath "$work/DashPay.xcarchive" \
  archive CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM= \
  DW_BUILD_VERSION="$version" >&2

# Post-build verification: check every seeded Package.resolved AND every Package.resolved written during the build,
# wherever it went (the Tauri crates' Swift packages sit in the cargo registry, their build products under target).
places=("${CARGO_HOME:-$HOME/.cargo}" "$root/rust" "$work" "${RUNNER_TEMP:-$work}" "$HOME")
resolved=()
while IFS= read -r f; do
  [[ -n "$f" ]] && resolved+=("$f")
done < <(
  {
    printf '%s\n' "${seeded[@]}"
    find "${places[@]}" \( -path "$HOME/hostedtoolcache" -o -path "$HOME/Library" -o -path '*/.build/checkouts' \) -prune \
      -o -name Package.resolved -newer "$work/marker" -print 2>/dev/null
  } | LC_ALL=C sort -u
)
((${#resolved[@]})) || { echo "::error::ios-release-build: the build wrote no Package.resolved: cannot check the Swift pins" >&2; exit 1; }
python3 -I - "$SWIFT_PINS" "${resolved[@]}" >&2 <<'PY'
import json, sys
pins = dict(zip(*[iter(sys.argv[1].split())] * 2))
seen = set()
for path in sys.argv[2:]:
    doc = json.load(open(path))
    entries = doc.get("pins") or doc.get("object", {}).get("pins") or []
    for p in entries:
        # Keyed by repository: SwiftPM's identity for this one is "swiftrs", its package name "SwiftRs".
        loc = (p.get("location") or p.get("repositoryURL") or "").lower().rstrip("/")
        loc = loc[:-4] if loc.endswith(".git") else loc
        rev = (p.get("state") or {}).get("revision")
        print(f"ios-release-build: {path}: {p.get('identity') or p.get('package')} {loc} {(p.get('state') or {}).get('version')} {rev}")
        if pins.get(loc) != rev:
            sys.exit(f"::error::ios-release-build: {path} resolves {loc} at {rev}, not a pinned revision ({pins.get(loc)})")
        seen.add(loc)
if "https://github.com/brendonovich/swift-rs" not in seen:
    sys.exit("::error::ios-release-build: no Package.resolved names swift-rs: the Swift pins were not checked")
PY

app=$work/DashPay.xcarchive/Products/Applications/DashPay.app
[[ -d "$app" ]] || { echo "::error::ios-release-build: no $app" >&2; exit 1; }
plutil -replace CFBundleShortVersionString -string "$short" "$app/Info.plist"
plutil -replace CFBundleVersion -string "$code" "$app/Info.plist"
exe=$(plutil -extract CFBundleExecutable raw "$app/Info.plist")
id=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
[[ "$id" == org.dash.wallet.mobile ]] || { echo "::error::ios-release-build: bundle id $id, not org.dash.wallet.mobile" >&2; exit 1; }
archs=$(lipo -archs "$app/$exe")
[[ "$archs" == arm64 ]] || { echo "::error::ios-release-build: $exe is for '$archs', not arm64 alone" >&2; exit 1; }
grep -aqF "$version" "$app/$exe" || { echo "::error::ios-release-build: $exe does not carry version $version" >&2; exit 1; }
# Unsigned: no bundle signature and no signing identity. The linker's own ad-hoc signature of the arm64 executable
# ("adhoc,linker-signed") is not one, and a re-signing tool replaces it.
sig=$(codesign -dv "$app" 2>&1 || true)
echo "ios-release-build: codesign -dv: ${sig//$'\n'/; }" >&2
if [[ -e "$app/_CodeSignature" ]] || grep -q '^Authority=' <<<"$sig"; then
  echo "::error::ios-release-build: the app is signed" >&2
  exit 1
fi
echo "ios-release-build: $id $short ($code), $exe for $archs, unsigned" >&2

mkdir -p "$work/ipa/Payload" "$out"
cp -R "$app" "$work/ipa/Payload/"
dest="$(cd "$out" && pwd)/dashpay-mobile-$version-ios-arm64.ipa"
rm -f "$dest"
(cd "$work/ipa" && zip -qry -X "$dest" Payload)
echo "ios-release-build: $dest ($(wc -c <"$dest") bytes)" >&2
echo "$dest"
