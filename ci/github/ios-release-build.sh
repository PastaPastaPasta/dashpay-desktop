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
# the revision pinned below, or the build fails before anything is staged.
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

# Unpack the iOS crates and pin SwiftPM before Xcode starts. Track the files
# created here so a failed build also leaves the checkout and registry clean.
cleanup_seeded() {
  while IFS= read -r path; do rm -f -- "$path"; done < "$work/seeded"
}
touch "$work/marker" "$work/seeded"
trap cleanup_seeded EXIT
cargo metadata --manifest-path "$root/rust/crates/dw-app/Cargo.toml" \
  --filter-platform aarch64-apple-ios --locked --format-version 1 > "$work/metadata.json"
python3 -I - "$work" "$SWIFT_RS_URL" "$SWIFT_RS_REV" "$SWIFT_RS_VERSION" > "$work/locks" <<'PY'
import json, pathlib, sys

work = pathlib.Path(sys.argv[1])
url, revision, version = sys.argv[2:]
metadata = json.loads((work / "metadata.json").read_text())
pin = {
    "package": "SwiftRs",
    "repositoryURL": url,
    "state": {"branch": None, "revision": revision, "version": version},
}
# Tauri's Swift tools version writes the version 1 lockfile format.
resolved = json.dumps({"object": {"pins": [pin]}, "version": 1}, indent=2) + "\n"
# Tauri's iOS API is built through local paths from the plugins' packages, so
# both the API and the plugin roots that resolve it need the pin.
manifests = {
    pathlib.Path(pkg["manifest_path"]).parent / relative
    for pkg in metadata["packages"]
    if pkg["name"] == "tauri" or pkg["name"].startswith("tauri-plugin-")
    for relative in ("mobile/ios-api/Package.swift", "ios/Package.swift")
}
manifests = sorted(path for path in manifests if path.is_file())
if not any(url.lower() in path.read_text().lower() for path in manifests):
    sys.exit("::error::ios-release-build: found no iOS Swift package that declares swift-rs")
with (work / "seeded").open("a") as seeded:
    for manifest in manifests:
        lock = manifest.with_name("Package.resolved")
        if lock.exists() or lock.is_symlink():
            doc = json.loads(lock.read_text())
            entries = doc.get("pins") or doc.get("object", {}).get("pins") or []
            entry = entries[0] if len(entries) == 1 else {}
            location = (entry.get("location") or entry.get("repositoryURL") or "").lower()
            state = entry.get("state") or {}
            if location != url.lower() or state.get("revision") != revision or state.get("version") != version:
                sys.exit(f"::error::ios-release-build: {lock} disagrees with the swift-rs pin")
        else:
            with lock.open("x") as file:
                print(lock, file=seeded, flush=True)
                file.write(resolved)
        print(lock)
PY
echo "ios-release-build: pinned swift-rs before resolution for $(wc -l < "$work/locks") Swift package(s)" >&2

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
    cat "$work/locks"
    find "${places[@]}" \( -path "$HOME/hostedtoolcache" -o -path "$HOME/Library" -o -path '*/.build/checkouts' \) -prune \
      -o -name Package.resolved -newer "$work/marker" -print 2>/dev/null
  } | LC_ALL=C sort -u
)
((${#resolved[@]})) || { echo "::error::ios-release-build: the build wrote no Package.resolved: cannot check the Swift pins" >&2; exit 1; }
python3 -I - "$SWIFT_RS_URL" "$SWIFT_RS_REV" "${resolved[@]}" >&2 <<'PY'
import json, sys
url, revision = sys.argv[1].lower(), sys.argv[2]
seen = set()
for path in sys.argv[3:]:
    doc = json.load(open(path))
    entries = doc.get("pins") or doc.get("object", {}).get("pins") or []
    for p in entries:
        # Keyed by repository: SwiftPM's identity for this one is "swiftrs", its package name "SwiftRs".
        loc = (p.get("location") or p.get("repositoryURL") or "").lower().rstrip("/")
        loc = loc[:-4] if loc.endswith(".git") else loc
        rev = (p.get("state") or {}).get("revision")
        print(f"ios-release-build: {path}: {p.get('identity') or p.get('package')} {loc} {(p.get('state') or {}).get('version')} {rev}")
        if loc != url or rev != revision:
            sys.exit(f"::error::ios-release-build: {path} resolves {loc} at {rev}, not a pinned revision ({revision})")
        seen.add(loc)
if url not in seen:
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
