#!/usr/bin/env bash
# The Windows signature of a stable tag, made with the YubiKey (docs/release/STABLE-SIGNING.md, "Ship a version", step 2).
# Downloads and checks the tag's build, signs its installer and pushes the detached signature to detached-sigs/<tag>.
#
#   ci/release/windows-signature.sh vX.Y.Z --run-id <release.yml run> --repo owner/name
#
# Run it on the machine that has the YubiKey. It asks for the PIV PIN. This is the one step of a release that knows who holds
# the Windows key: whatever replaces it only has to push the same file to the same branch, and ship.sh goes on from there.
set -euo pipefail
tag=${1:?name the tag}
shift
run_id='' repo=''
while (($#)); do
  case "$1" in
    --run-id) run_id=${2:?}; shift 2 ;;
    --repo) repo=${2:?}; shift 2 ;;
    *) echo "windows-signature: unknown option: $1" >&2; exit 1 ;;
  esac
done
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$run_id" =~ ^[0-9]+$ && -n "$repo" ]] || { echo "usage: $0 vX.Y.Z --run-id N --repo owner/name" >&2; exit 1; }
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
git fetch --quiet origin "+refs/tags/$tag:refs/tags/$tag"
git verify-tag "$tag"
sha=$(git rev-parse "refs/tags/$tag^{commit}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
ci/release/fetch-unsigned.sh --tag "$tag" --tag-sha "$sha" --run-id "$run_id" --repo "$repo" --unsigned-dir "$work/unsigned" --sigs-dir "$work/sigs"
ci/release/sign-windows.sh --version "${tag#v}" --unsigned-dir "$work/unsigned" --sigs-dir "$work/sigs" --out-dir "$work/out" \
  --pkcs11-module "$(brew --prefix yubico-piv-tool)/lib/libykcs11.dylib" \
  --pkcs11-cert "pkcs11:id=%01;object=X.509%20Certificate%20for%20PIV%20Authentication;type=cert" --pkcs11-key "pkcs11:id=%01;type=private" \
  --chain docs/release/windows-chain.pem --tsa http://timestamp.digicert.com
pushed=$(ci/release/push-detached-sigs.sh --tag "$tag" --sigs-dir "$work/sigs")
echo "Windows signature: $pushed"
