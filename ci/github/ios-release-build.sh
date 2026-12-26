#!/usr/bin/env bash
# release.yml (ios): the unsigned iOS app for testers, staged as OUT_DIR/dashpay-mobile-<version>-ios-arm64.ipa, and its
# path echoed. TestFlight's manual-signing workflow can instead request a signed archive by setting
# IOS_SIGNED_ARCHIVE=1 and providing IOS_ARCHIVE_PATH, IOS_TEAM_ID and IOS_PROFILE_UUID.
#
#   ci/github/ios-release-build.sh OUT_DIR VERSION
#
# An `xcodebuild archive` of gen/apple for iphoneos (arm64) in the release configuration. The default has code signing
# off. IOS_SIGNED_ARCHIVE=1 enables manual App Store signing for the archive and leaves the .xcarchive in place. The
# project's "Build Rust Code" phase (apps/desktop/scripts/ios-tauri.sh, with no Tauri CLI running) builds the renderer
# and dw-app for aarch64-apple-ios itself. The app's Info.plist then gets CFBundleShortVersionString X.Y.Z and
# CFBundleVersion from ci/github/mobile-version.sh (the committed plist says 1.0.0 for both), and the .app is zipped
# under Payload/ as an .ipa.
# SwiftPM resolves one remote package while the Tauri plugins' Swift code builds: swift-rs, which Tauri's iOS API
# package names `from: "1.0.9"`. Every Package.resolved the build leaves must pin it, and anything else it resolves, to
# a revision listed in SWIFT_PINS (ci/github/ios-swift-seed.sh), or the build fails before anything is staged.
# Needs macOS with Xcode (DEVELOPER_DIR or xcode-select), rustup with rust/rust-toolchain.toml's toolchain and the
# aarch64-apple-ios target, node and pnpm with apps/desktop's packages installed, and the pinned-sources protoc.
# The TestFlight workflow supplies the temporary keychain, profile and signing settings for signed archives.
set -euo pipefail

out=${1:?usage: $0 OUT_DIR VERSION}
version=${2:?usage: $0 OUT_DIR VERSION}

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
apple=$root/rust/crates/dw-app/gen/apple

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

# shellcheck source=ci/github/ios-swift-seed.sh
source "$here/ios-swift-seed.sh"

# Create the build marker AFTER seeding so post-build verification requires actual build-time SwiftPM evidence
# (workspace-state.json / checkout HEAD or build-written Package.resolved), never untouched seeds alone.
touch "$work/marker"

archive_path=${IOS_ARCHIVE_PATH:-$work/DashPay.xcarchive}
if [[ ${IOS_SIGNED_ARCHIVE:-0} == 1 ]]; then
  : "${IOS_TEAM_ID:?IOS_TEAM_ID is required for a signed archive}"
  : "${IOS_PROFILE_UUID:?IOS_PROFILE_UUID is required for a signed archive}"
  DW_BUILD_VERSION=$version xcodebuild -project "$apple/dw-app.xcodeproj" -scheme dw-app_iOS -configuration release \
    -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath "$work/dd" -archivePath "$archive_path" \
    archive CODE_SIGNING_ALLOWED=YES CODE_SIGNING_REQUIRED=YES CODE_SIGN_IDENTITY='Apple Distribution' \
    DEVELOPMENT_TEAM="$IOS_TEAM_ID" CODE_SIGN_STYLE=Manual PROVISIONING_PROFILE_SPECIFIER="$IOS_PROFILE_UUID" \
    MARKETING_VERSION="$short" CURRENT_PROJECT_VERSION="$code" \
    DW_BUILD_VERSION="$version" >&2
else
  DW_BUILD_VERSION=$version xcodebuild -project "$apple/dw-app.xcodeproj" -scheme dw-app_iOS -configuration release \
    -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath "$work/dd" -archivePath "$archive_path" \
    archive CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM= \
    DW_BUILD_VERSION="$version" >&2
fi

# Post-build verification: verify all seeded lockfiles AND build-time SwiftPM resolution evidence
# (workspace-state.json and build-written/rewritten Package.resolved).
python3 -I "$here/ios-swift-pins.py" verify \
  --pins "$SWIFT_PINS" \
  --marker "$work/marker" \
  --journal "$seed_journal" \
  --search-root "${CARGO_HOME:-$HOME/.cargo}" \
  --search-root "$root/rust" \
  --search-root "$work" \
  --search-root "${RUNNER_TEMP:-$work}" \
  --search-root "$HOME" >&2

app=$archive_path/Products/Applications/DashPay.app
[[ -d "$app" ]] || { echo "::error::ios-release-build: no $app" >&2; exit 1; }
if [[ ${IOS_SIGNED_ARCHIVE:-0} == 1 ]]; then
  [[ "$(plutil -extract CFBundleShortVersionString raw -o - "$app/Info.plist")" == "$short" ]] || {
    echo "::error::ios-release-build: signed archive has the wrong short version" >&2
    exit 1
  }
  [[ "$(plutil -extract CFBundleVersion raw -o - "$app/Info.plist")" == "$code" ]] || {
    echo "::error::ios-release-build: signed archive has the wrong build number" >&2
    exit 1
  }
else
  plutil -replace CFBundleShortVersionString -string "$short" "$app/Info.plist"
  plutil -replace CFBundleVersion -string "$code" "$app/Info.plist"
fi
exe=$(plutil -extract CFBundleExecutable raw "$app/Info.plist")
id=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
[[ "$id" == org.dash.wallet.mobile ]] || { echo "::error::ios-release-build: bundle id $id, not org.dash.wallet.mobile" >&2; exit 1; }
min=$(plutil -extract MinimumOSVersion raw "$app/Info.plist")
[[ "$min" == 18.0 ]] || { echo "::error::ios-release-build: MinimumOSVersion is $min, not 18.0" >&2; exit 1; }
archs=$(lipo -archs "$app/$exe")
[[ "$archs" == arm64 ]] || { echo "::error::ios-release-build: $exe is for '$archs', not arm64 alone" >&2; exit 1; }
grep -aqF "$version" "$app/$exe" || { echo "::error::ios-release-build: $exe does not carry version $version" >&2; exit 1; }
sig=$(codesign -dv "$app" 2>&1 || true)
echo "ios-release-build: codesign -dv: ${sig//$'\n'/; }" >&2
if [[ ${IOS_SIGNED_ARCHIVE:-0} == 1 ]]; then
  grep -q '^Authority=Apple Distribution:' <<<"$sig" || {
    echo "::error::ios-release-build: signed archive has no Apple Distribution authority" >&2
    exit 1
  }
  echo "ios-release-build: $id $short ($code), $exe for $archs, signed archive $archive_path" >&2
  echo "$archive_path"
  exit 0
fi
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
