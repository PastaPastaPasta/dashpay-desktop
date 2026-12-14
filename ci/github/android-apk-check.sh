#!/usr/bin/env bash
# release.yml (android, android-sign): what a phone APK must be before it goes on.
#
#   ci/github/android-apk-check.sh APK VERSION unsigned|signed
#
# Package org.dash.wallet.mobile, versionName VERSION, versionCode from ci/github/mobile-version.sh, minSdk 24, one
# native ABI (arm64-v8a) whose libdw_app.so carries VERSION (the engine's DW_BUILD_VERSION), and either no signature
# at all (unsigned) or one that apksigner verifies with the v2 scheme (signed; its certificate is printed). Uses aapt2
# and apksigner from ANDROID_BUILD_TOOLS (ci/github/android-sdk.sh).
set -euo pipefail

apk=${1:?usage: $0 APK VERSION unsigned|signed}
version=${2:?}
want=${3:?}
: "${ANDROID_BUILD_TOOLS:?run ci/github/android-sdk.sh first}"
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
fail() { echo "::error::android-apk-check: $(basename "$apk"): $*" >&2; exit 1; }

code=$("$here/mobile-version.sh" code "$version")
badging=$("$ANDROID_BUILD_TOOLS/aapt2" dump badging "$apk")
pkg=$(grep -m1 '^package:' <<<"$badging")
echo "$pkg"
[[ "$pkg" == *" name='org.dash.wallet.mobile' "* ]] || fail "package is not org.dash.wallet.mobile"
[[ "$pkg" == *" versionCode='$code' "* ]] || fail "versionCode is not $code"
[[ "$pkg" == *" versionName='$version' "* ]] || fail "versionName is not $version"
grep -qx "minSdkVersion:'24'" <<<"$badging" || fail "minSdkVersion is not 24"
native=$(grep '^native-code:' <<<"$badging" || true)
[[ "$native" == "native-code: 'arm64-v8a'" ]] || fail "native code is '${native#native-code: }', not arm64-v8a alone"
grep -E "^(minSdkVersion|targetSdkVersion|native-code):" <<<"$badging"
# Whole reads, not `| grep -q`: grep stopping early kills the writer, and pipefail would call that a failure.
lib=$(mktemp)
trap 'rm -f "$lib"' EXIT
unzip -p "$apk" lib/arm64-v8a/libdw_app.so >"$lib"
grep -aqF "$version" "$lib" || fail "libdw_app.so does not carry version $version"

case "$want" in
unsigned)
  if [[ $(unzip -Z1 "$apk" | grep -cE '^META-INF/[^/]+\.(RSA|DSA|EC|SF)$' || true) -ne 0 ]]; then fail "has a JAR signature"; fi
  if "$ANDROID_BUILD_TOOLS/apksigner" verify "$apk" >/dev/null 2>&1; then fail "is signed"; fi
  echo "android-apk-check: unsigned, as built"
  ;;
signed)
  "$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --print-certs "$apk" | grep -vE '^WARNING:.*(META-INF|not protected by signature)' || true
  "$ANDROID_BUILD_TOOLS/apksigner" verify --min-sdk-version 24 "$apk" >/dev/null 2>&1 || fail "apksigner does not verify it"
  [[ $("$ANDROID_BUILD_TOOLS/apksigner" verify --verbose "$apk" | grep -cx 'Verified using v2 scheme (APK Signature Scheme v2): true' || true) -eq 1 ]] ||
    fail "not signed with APK Signature Scheme v2"
  ;;
*) echo "usage: $0 APK VERSION unsigned|signed" >&2; exit 2 ;;
esac
echo "android-apk-check: $(basename "$apk") ($(wc -c <"$apk") bytes) passed"
