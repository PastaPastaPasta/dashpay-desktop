#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
workflow="$root/.github/workflows/windows-artifact-signing-dry-run.yml"
stable="$root/.github/workflows/release-sign-stable.yml"

python3 - "$workflow" "$stable" <<'PY'
import re
import sys
from pathlib import Path

dry, stable = (Path(p).read_text() for p in sys.argv[1:])

assert re.search(r"(?m)^on:\n  workflow_dispatch:", dry)
assert "github.ref == 'refs/heads/main'" in dry
assert "refs/heads/main" in dry
assert "id-token: write" in dry
assert "azure/login@053f7285eb20bf5469ef084617b0b24d3cec53fc" in dry
assert "azure/artifact-signing-action@c7ab2a863ab5f9a846ddb8265964877ef296ee82" in dry
assert "AZURE_TEST_SIGNING_ENDPOINT" in dry and "AZURE_TEST_SIGNING_ACCOUNT" in dry and "AZURE_TEST_SIGNING_PROFILE" in dry
assert "Get-AuthenticodeSignature" in dry
assert "gh release" not in dry and "contents: write" not in dry
assert "JSIGN_VERSION: \"7.6\"" in stable
assert "JSIGN_SHA256: 6cf58aa080e7ff82656f320cff8d4a3bff30408df8766806dcba3740dd839fa5" in stable
assert "azure/login@053f7285eb20bf5469ef084617b0b24d3cec53fc" in stable
assert "id-token: write" in stable
assert "windows_sig_ref" in stable and "required: false" in stable
assert "ci/release/sign-windows.sh" in stable and "--jsign-storetype TRUSTEDSIGNING" in stable
assert "windows_signer" in stable and "windows_leaf_sha256" in stable
print("windows-artifact-signing: workflow pins, OIDC permissions, main guard and fallback checks pass")
PY
