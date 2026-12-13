#!/usr/bin/env bash
# release.yml (android-sign, in the `release-signing` environment): sign the candidate's APK with CI's candidate Android
# key, in two steps, so that nothing parses an APK while the key is in reach. Builds nothing: zipalign and apksigner
# from the pinned build tools (ci/github/android-sdk.sh build-tools), and the runner's Java.
#
#   ci/github/android-sign.sh sign UNSIGNED_APK SIGNED_APK      (the only step that gets the four secrets)
#   ci/github/android-sign.sh verify SIGNED_APK VERSION          (no secret)
#
# sign: the key comes from the environment's secrets ANDROID_RC_KEYSTORE_B64 (the keystore, base64),
# ANDROID_RC_KEYSTORE_PASSWORD, ANDROID_RC_KEY_ALIAS and ANDROID_RC_KEY_PASSWORD (docs/release/MOBILE-CANDIDATES.md).
# With none of the four set it signs nothing, warns, and writes configured=false to $GITHUB_OUTPUT: the candidate then
# publishes without an APK and its notes say why. There is no fallback key: an APK signed with another key cannot be
# installed over the candidates before it, and a tester who uninstalls to get it loses the wallet. With some but not
# all four set it fails. The keystore is written to a private temporary directory and deleted on exit; no key or
# password is printed. The APK was checked unsigned by android-apk-check.sh in an earlier step.
# verify: android-apk-check.sh signed, exactly one signer, and that signer's certificate must be the candidate key's:
#   - DW_ANDROID_RC_CERT_SHA256 (a repository variable), when set, is that certificate's SHA-256;
#   - otherwise the certificate of the newest APK already published on a candidate release of GITHUB_REPOSITORY (read
#     with the job's read-only token) is; the first signed candidate sets it.
# A different key fails the job, so the candidate publishes no APK rather than one testers could not update to.
# Appends signed=true and cert_sha256=<hex> to $GITHUB_OUTPUT.
set -euo pipefail

mode=${1:?usage: $0 sign UNSIGNED SIGNED | verify SIGNED VERSION}
: "${ANDROID_BUILD_TOOLS:?run ci/github/android-sdk.sh first}" "${GITHUB_OUTPUT:?}"
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# The certificate SHA-256s apksigner prints for an APK, one per line.
certs_of() {
  "$ANDROID_BUILD_TOOLS/apksigner" verify --print-certs "$1" |
    sed -n 's/^Signer #[0-9]* certificate SHA-256 digest: \([0-9a-f]\{64\}\)$/\1/p'
}

case "$mode" in
sign)
  in=${2:?} dest=${3:?}
  set_count=0
  for v in ANDROID_RC_KEYSTORE_B64 ANDROID_RC_KEYSTORE_PASSWORD ANDROID_RC_KEY_ALIAS ANDROID_RC_KEY_PASSWORD; do
    [[ -z "${!v:-}" ]] || set_count=$((set_count + 1))
  done
  if ((set_count == 0)); then
    echo "::warning::android-sign: the candidate Android signing key is not configured (ANDROID_RC_KEYSTORE_B64, ANDROID_RC_KEYSTORE_PASSWORD, ANDROID_RC_KEY_ALIAS, ANDROID_RC_KEY_PASSWORD in the release-signing environment): this candidate publishes no APK (docs/release/MOBILE-CANDIDATES.md)"
    echo "configured=false" >>"$GITHUB_OUTPUT"
    exit 0
  fi
  ((set_count == 4)) || { echo "::error::android-sign: $set_count of the four ANDROID_RC_* secrets are set; set all four or none" >&2; exit 1; }
  printf '%s' "$ANDROID_RC_KEYSTORE_B64" | base64 -d >"$tmp/candidate.keystore" 2>/dev/null ||
    { echo "::error::android-sign: ANDROID_RC_KEYSTORE_B64 is not base64" >&2; exit 1; }
  [[ -s "$tmp/candidate.keystore" ]] || { echo "::error::android-sign: ANDROID_RC_KEYSTORE_B64 decodes to nothing" >&2; exit 1; }
  mkdir -p "$(dirname "$dest")"
  # 16 KB pages for the native library (Android 15+ devices with 16 KB pages), 4-byte alignment for the rest.
  "$ANDROID_BUILD_TOOLS/zipalign" -f -P 16 4 "$in" "$tmp/aligned.apk"
  "$ANDROID_BUILD_TOOLS/apksigner" sign --ks "$tmp/candidate.keystore" \
    --ks-key-alias "$ANDROID_RC_KEY_ALIAS" --ks-pass env:ANDROID_RC_KEYSTORE_PASSWORD --key-pass env:ANDROID_RC_KEY_PASSWORD \
    --out "$dest" "$tmp/aligned.apk"
  rm -f "$dest.idsig"
  echo "configured=true" >>"$GITHUB_OUTPUT"
  ;;
verify)
  apk=${2:?} version=${3:?}
  "$ANDROID_BUILD_TOOLS/zipalign" -c -P 16 4 "$apk"
  "$here/android-apk-check.sh" "$apk" "$version" signed
  certs=()
  while IFS= read -r c; do certs+=("$c"); done < <(certs_of "$apk")
  ((${#certs[@]} == 1)) || { echo "::error::android-sign: expected one signer, found ${#certs[@]}" >&2; exit 1; }
  cert=${certs[0]}
  want=$(tr 'A-F' 'a-f' <<<"${DW_ANDROID_RC_CERT_SHA256:-}" | tr -d ': ')
  from="DW_ANDROID_RC_CERT_SHA256"
  if [[ -z "$want" ]]; then
    : "${GITHUB_REPOSITORY:?}"
    # The newest published candidate release that carries an APK, other than this one.
    # shellcheck disable=SC2016 # jq's own $r
    prev=$(gh api "repos/$GITHUB_REPOSITORY/releases" --paginate \
      --jq '.[] | select(.draft == false and (.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+-rc\\.[0-9]+$"))) |
        . as $r | .assets[] | select(.name | test("^dashpay-mobile-.*-android-arm64\\.apk$")) |
        [$r.published_at, $r.tag_name, .id, .name] | @tsv' |
      awk -F'\t' -v t="${GITHUB_REF_NAME:-}" '$2 != t' | LC_ALL=C sort -r | awk 'NR == 1')
    if [[ -n "$prev" ]]; then
      IFS=$'\t' read -r _ ptag pid pname <<<"$prev"
      gh api -H 'Accept: application/octet-stream' "repos/$GITHUB_REPOSITORY/releases/assets/$pid" >"$tmp/prev.apk"
      prev_certs=$(certs_of "$tmp/prev.apk")
      [[ "$prev_certs" =~ ^[0-9a-f]{64}$ ]] || { echo "::error::android-sign: $ptag's $pname has no single verified signer" >&2; exit 1; }
      want=$prev_certs
      from="$ptag's $pname"
    else
      echo "::notice::android-sign: no candidate has published an APK yet: this key ($cert) is the one every later candidate must carry"
    fi
  fi
  if [[ -n "$want" && "$cert" != "$want" ]]; then
    echo "::error::android-sign: the key's certificate SHA-256 is $cert, but $from says $want: testers could not install this APK over the last one. Restore the candidate key; to change it on purpose, set DW_ANDROID_RC_CERT_SHA256 (docs/release/MOBILE-CANDIDATES.md)" >&2
    exit 1
  fi
  echo "::notice::android-sign: $(basename "$apk") signed; certificate SHA-256 $cert${want:+ (matches $from)}"
  {
    echo "signed=true"
    echo "cert_sha256=$cert"
  } >>"$GITHUB_OUTPUT"
  ;;
*) echo "usage: $0 sign UNSIGNED SIGNED | verify SIGNED VERSION" >&2; exit 2 ;;
esac
