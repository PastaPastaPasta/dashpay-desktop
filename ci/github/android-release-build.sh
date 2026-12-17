#!/usr/bin/env bash
# release.yml (android): the unsigned release APK for phones (arm64-v8a only), staged as
# OUT_DIR/dashpay-mobile-<version>-android-arm64-unsigned.apk with its SBOM of the Maven libraries it packs,
# OUT_DIR/dashpay-mobile-<version>-android-sbom-gradle.cdx.json (ci/github/android-gradle-sbom.py), and the APK's path
# echoed. The android-sign job signs the APK; the SBOM is published with it.
#
#   ci/github/android-release-build.sh OUT_DIR VERSION
#
# Needs the SDK from ci/github/android-sdk.sh (ANDROID_HOME, NDK_HOME, ANDROID_BUILD_TOOLS), JDK 17 as `java`,
# rustup with rust/rust-toolchain.toml's toolchain, node and pnpm, and the pinned-sources protoc.
# Gradle is pinned three ways, all checked before it runs:
#   - the committed wrapper jar must be Gradle's own (its SHA-256 below, from services.gradle.org);
#   - the wrapper downloads exactly the distribution below and checks its SHA-256 (distributionSha256Sum, written
#     into gradle-wrapper.properties of this checkout only);
#   - every dependency Gradle resolves (plugins, the Android Gradle plugin and aapt2, the libraries in the APK, the
#     Tauri plugins' own) must match ci/android/verification-metadata.xml (Gradle dependency verification, SHA-256),
#     copied into the project for this build only. A new dependency or version fails the build until that file is
#     regenerated (docs/release/MOBILE-CANDIDATES.md).
# The version code comes from ci/github/mobile-version.sh; the version name is VERSION. Both reach the Tauri CLI as
# --config, and DW_BUILD_VERSION the engine. A local run leaves the two Gradle pins in gen/android (the
# distributionSha256Sum line and gradle/verification-metadata.xml): `git checkout` / delete them afterwards.
set -euo pipefail

out=${1:?usage: $0 OUT_DIR VERSION}
version=${2:?usage: $0 OUT_DIR VERSION}

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
gen=$root/rust/crates/dw-app/gen/android
: "${ANDROID_HOME:?run ci/github/android-sdk.sh first}" "${NDK_HOME:?run ci/github/android-sdk.sh first}"
: "${ANDROID_BUILD_TOOLS:?run ci/github/android-sdk.sh first}"

wrapper_jar_sha256=497c8c2a7e5031f6aa847f88104aa80a93532ec32ee17bdb8d1d2f67a194a9c7 # gradle-9.6.1-wrapper.jar
dist_url='https\://services.gradle.org/distributions/gradle-9.9.2-bin.zip'
dist_sha256=971fcd7150ca4ba04852c0b2ca0d2d0ab9468e14b03473eab19528809914c76b

got=$(sha256sum <"$gen/gradle/wrapper/gradle-wrapper.jar")
[[ "${got%% *}" == "$wrapper_jar_sha256" ]] ||
  { echo "::error::android-release-build: gradle-wrapper.jar is not the pinned Gradle wrapper (${got%% *})" >&2; exit 1; }
props=$gen/gradle/wrapper/gradle-wrapper.properties
[[ "$(sed -n 's/^distributionUrl=//p' "$props")" == "$dist_url" ]] ||
  { echo "::error::android-release-build: gradle-wrapper.properties names another Gradle than $dist_url: update the pins here" >&2; exit 1; }
if grep -q '^distributionSha256Sum=' "$props"; then
  [[ "$(sed -n 's/^distributionSha256Sum=//p' "$props")" == "$dist_sha256" ]] ||
    { echo "::error::android-release-build: gradle-wrapper.properties pins another distribution SHA-256" >&2; exit 1; }
else
  echo "distributionSha256Sum=$dist_sha256" >>"$props"
fi
if [[ -e "$gen/gradle/verification-metadata.xml" ]]; then
  cmp -s "$gen/gradle/verification-metadata.xml" "$root/ci/android/verification-metadata.xml" ||
    { echo "::error::android-release-build: gen/android/gradle/verification-metadata.xml differs from ci/android's" >&2; exit 1; }
else
  cp "$root/ci/android/verification-metadata.xml" "$gen/gradle/verification-metadata.xml"
fi

# Maven Central answers runners with 429 Too Many Requests at times: Gradle retries with backoff, worker count and
# JVM heap are capped so Gradle neither floods Maven Central nor crowds the Rust link out of runner memory (#2422),
# and buildSrc's dependencies (the first Gradle resolves) are fetched, verified against the same metadata, before
# the long Rust build, so a refusal costs seconds and is retried here. That copy of buildSrc builds nothing.
# Use a disposable Gradle home when the caller did not supply one so local runs never persist CI worker/heap limits
# into $HOME/.gradle/gradle.properties.
gradle_home_tmp=""
once_dir=""
cleanup_gradle_home() {
  [[ -z "$once_dir" ]] || rm -rf "$once_dir"
  if [[ -n "$gradle_home_tmp" ]]; then
    "$gen/gradlew" --stop >/dev/null 2>&1 || true
    rm -rf "$gradle_home_tmp"
  fi
}
trap cleanup_gradle_home EXIT
if [[ -z "${GRADLE_USER_HOME:-}" ]]; then
  gradle_home_tmp=$(mktemp -d)
  export GRADLE_USER_HOME="$gradle_home_tmp"
fi
gradle_home=$GRADLE_USER_HOME
mkdir -p "$gradle_home"
# Kotlin compiles inside the Gradle daemon: a separate Kotlin daemon would stay resident through the library's
# second link, the build's memory peak.
cat >>"$gradle_home/gradle.properties" <<'PROPS'
systemProp.org.gradle.internal.repository.max.retries=8
systemProp.org.gradle.internal.repository.initial.backoff=10000
org.gradle.workers.max=2
org.gradle.jvmargs=-Xmx1536m -XX:MaxMetaspaceSize=512m -Dfile.encoding=UTF-8
org.gradle.vfs.watch=false
kotlin.compiler.execution.strategy=in-process
PROPS
warm=$(mktemp -d)
mkdir -p "$warm/gradle"
cp -R "$gen/buildSrc/build.gradle.kts" "$gen/buildSrc/src" "$warm/"
: >"$warm/settings.gradle.kts"
cp "$root/ci/android/verification-metadata.xml" "$warm/gradle/"
for attempt in 1 2 3 4 5 6; do
  if "$gen/gradlew" --project-dir "$warm" --no-configuration-cache --max-workers=2 -q dependencies >/dev/null; then break; fi
  ((attempt < 6)) || { echo "::error::android-release-build: buildSrc's dependencies did not resolve" >&2; exit 1; }
  echo "android-release-build: buildSrc's dependencies did not resolve (attempt $attempt); again in $((attempt * 60)) s" >&2
  sleep $((attempt * 60))
done
"$gen/gradlew" --project-dir "$warm" --stop >/dev/null 2>&1 || true
rm -rf "$warm"

code=$("$here/mobile-version.sh" code "$version")
config=$(jq -cn --arg v "$version" --argjson c "$code" '{version: $v, bundle: {android: {versionCode: $c}}}')
echo "android-release-build: version $version, versionCode $code" >&2
# What apps/desktop/scripts/android-build.sh does for `release aarch64`, plus the version as a --config argument: the
# CLI reads no TAURI_CONFIG from the environment for the Gradle project's tauri.properties.
sysroot=$(find "$NDK_HOME/toolchains/llvm/prebuilt" -mindepth 2 -maxdepth 2 -name sysroot -type d | head -n 1)
[[ -d "$sysroot" ]] || { echo "::error::android-release-build: no sysroot in $NDK_HOME" >&2; exit 1; }
(cd "$root/rust" && rustup target add aarch64-linux-android >&2)
(cd "$root/apps/desktop" && pnpm install --frozen-lockfile >&2)
# The CLI builds the library, then Gradle asks for the same build: mobile-cargo builds it once (#2520). A second
# thin-LTO link took 16-28 min beside the Gradle daemon, the job's memory peak.
once_dir=$(mktemp -d)
# The CLI asks nothing in CI; a local run of this script needs it too.
(cd "$root/apps/desktop" &&
  CI=true DW_MOBILE_CARGO_ONCE="$once_dir/built" DW_BUILD_VERSION=$version CARGO_PROFILE_RELEASE_STRIP=symbols \
    CFLAGS_aarch64_linux_android="--sysroot=$sysroot" \
    node scripts/tauri.mjs android build --apk --target aarch64 --config "$config" >&2)

apk=$gen/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk
[[ -f "$apk" ]] || { echo "::error::android-release-build: no $apk" >&2; exit 1; }
mkdir -p "$out"
dest="$(cd "$out" && pwd)/dashpay-mobile-$version-android-arm64-unsigned.apk"
cp "$apk" "$dest"
"$here/android-apk-check.sh" "$dest" "$version" unsigned >&2
python3 -I "$here/android-registrar-check.py" "$dest" >&2
python3 -I "$here/android-gradle-sbom.py" "$gen" "$version" "$(dirname "$dest")/dashpay-mobile-$version-android-sbom-gradle.cdx.json"
echo "$dest"
