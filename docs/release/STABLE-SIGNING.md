# Signing a stable release

From 1.0.0, agents cut stable releases and CI signs them. This page is the runbook, and it replaces the owner's
by-hand steps. Where [`SIGNING.md`](SIGNING.md) or [`CHECKLIST.md`](CHECKLIST.md) says that the owner signs the
checksums or the update manifest on their own machine, this page wins. The owner decided this on 2026-12-21.

## The keys

| Signature | Key | Where it lives |
|---|---|---|
| `SHA256SUMS.asc` and the stable update manifest | the stable release key, `ECD49C103E7D3D731285265B0A6C10C8E8E3EF6E` (`pgp_fingerprint`) | the `stable-signing` environment, nowhere else: GitHub never shows a secret again, and no copy was kept |
| the update manifest, when the release key cannot sign | the owner's own key, `29590362EC878A81FD3C202B52527BEDABE87984` (`pgp_backup_fingerprint`) | the owner's hardware, never in CI |
| macOS app and disk image | CI's Developer ID | the `release-signing` environment |
| Windows installer | the code-signing certificate in PIV slot **9a** | the owner's YubiKey. Slot 9c holds an unrelated key |

Installed copies trust the first two keys and no other. **If the release key is lost or leaked**, the owner signs one
update manifest with the backup key, for a release that pins a new release key (`ci/release/pin-release-keys.sh`).

## What guards the stable key

- The `stable-signing` environment takes **`main` only**. The signing workflow and its scripts are therefore the
  reviewed ones on `main`, and a pushed tag or branch with a changed workflow cannot reach the key.
- It needs an approval from `thepastaclaw`, which cannot be the account that started the run. Administrators cannot
  skip it.
- `main` changes only through a pull request, and a change to the signing, updater or build files needs the approval of
  the same second account ([`CODEOWNERS`](../../.github/CODEOWNERS)).
- Before anyone is asked, `ci/release/stable-gate.sh` must pass without a secret in reach, and it runs again right before
  the key is used. It needs a published candidate
  of the same commit that has been out for 48 hours, green CI and Nightly runs on that commit (with one exception for the
  Windows time limit, below), the green Release run of
  the tag, and no open issue labelled `release-blocker` or `release-hold`.
- The signing job checks the build attestations, the macOS signature and the Windows publisher before it imports the key.
  It builds nothing and cannot write to the repository.
- `release-publish-signed.yml` checks every signature again, against the identities pinned at the tag.

**What this does not stop.** A GitHub token with admin rights on the repository can change the environment's rules. The
daily [settings check](../../.github/workflows/settings-drift.yml) reports such a change, but only afterwards. Agents
should work with accounts that cannot administer this repository.

**To hold a release**, open an issue labelled `release-hold`. Signing is refused until it is closed.

**When only the Windows time limit is red.** A tag cannot raise the limits its own nightly runs under. If the nightly's
only red job is "Windows (engine)", stopped by its 100-minute limit with no test failed, run the same commands on the same
commit with a longer one: `gh workflow run nightly-windows.yml --ref main -f sha=<the tag's full commit>`. The gate then
accepts the pair, warns, and names the longer run in the summary the approver reads. It refuses:

- a failed test, a crash or any other red job in any attempt of any nightly run on the commit, so that a rerun or a new
  nightly cannot hide one;
- a newest nightly in which another job did not pass or the Windows job was cancelled (so let a rerun finish). An older
  nightly that was cancelled is fine if no step had failed by then and the Windows log shows no failed test. The gate
  does not read the other cancelled jobs' logs;
- a longer run that is not the newest for the commit, not green, or not dispatched on `main` with `main`'s present copy of
  the workflow.

A longer run that was red and then rerun or replaced by a green one is accepted. The summary names those runs and
attempts, and the approver opens them before approving. `windows_limit_only` in `stable-gate.sh` has the reasoning. The
workflow refuses a commit that is not on `main`, and one whose nightly runs other Windows commands. All this is for
candidates from before #2722: since then the nightly's own limit is 210 minutes, and the gate knows only the old one.

## What the approver checks

The approver works from its own checkout and its own account, and it is not the agent that cut the release. It approves
only when all of these hold, and otherwise rejects the run and says why:

1. The run is `release-sign-stable.yml` on `main`, and its commit is on `main`.
2. The signing files have changed since the last stable release only through pull requests it can account for:
   `git log <last stable tag>..<the run's commit> -- .github/workflows ci/release ci/github scripts docs/release/*.asc
   docs/release/signing-identities.json`.
3. The run's summary names the tag, commit and candidate that were announced, and `stable-gate.sh` passes from its own
   checkout.
4. The tag is annotated and signed by a known key: `git verify-tag vX.Y.Z`.
5. An expedite reason, if there is one, is true.
6. The summary's Nightly row, if there is one, is accounted for: open the longer Windows run and every run or attempt
   the row says was not green, and know why each one was red.

## Cut a stable release

`TAG` is `vX.Y.Z`, on the exact commit of a published candidate.

1. **Prepare.** `docs/release/X.Y.Z-notes.md` was final in the candidate: a later edit would be another commit, and need
   another candidate. The file holds both wordings between markers, and publishing picks the right one
   (`stable_notes` in `release-publish.sh`). CI and Nightly are green on the commit. Run
   them on the candidate's tag: `gh workflow run ci.yml --ref <candidate tag>`, and the same for `nightly.yml`. The run
   a merge started is usually CI's small suite, which the gate does not count (`docs/ci.md`, "Main").
   If the commit is still the head of `main`, the schedule may start a full run on it, and the gate then waits for that
   one, as the newest.
2. **Tag** the candidate's commit with a signed, annotated tag and push it. `release.yml` builds, signs the macOS app,
   attests everything and publishes nothing.
3. **Sign Windows** on the machine that has the YubiKey, from a checkout of the tag. Agents ask for the PIN through a
   private prompt; it never goes into a chat, a log or a file that stays.

   ```sh
   R=dashpay/dashpay-desktop; VERSION=${TAG#v}; SHA=$(git rev-parse "$TAG^{commit}"); W=$(mktemp -d)
   RUN=$(gh run list -R "$R" --workflow release.yml --branch "$TAG" --event push --limit 1 --json databaseId --jq '.[0].databaseId')
   ci/release/fetch-unsigned.sh --tag "$TAG" --tag-sha "$SHA" --run-id "$RUN" --repo "$R" --unsigned-dir "$W/unsigned" --sigs-dir "$W/sigs"
   ci/release/sign-windows.sh --version "$VERSION" --unsigned-dir "$W/unsigned" --sigs-dir "$W/sigs" --out-dir "$W/out" \
     --pkcs11-module "$(brew --prefix yubico-piv-tool)/lib/libykcs11.dylib" \
     --pkcs11-cert "pkcs11:id=%01;type=cert" --pkcs11-key "pkcs11:id=%01;type=private" \
     --chain docs/release/windows-chain.pem --tsa http://timestamp.digicert.com
   WIN=$(ci/release/push-detached-sigs.sh --tag "$TAG" --sigs-dir "$W/sigs")
   ```

4. **Sign the release.** The approver checks the run's tag, commit and gate output before approving.

   ```sh
   gh workflow run release-sign-stable.yml -R "$R" --ref main -f tag="$TAG" -f release_run_id="$RUN" -f windows_sig_ref="$WIN"
   ```

   `-f expedite_reason="…"` lowers the 48 hours to 2. Use it only for a security fix, a broken stable release, or the
   first release.
5. **Rehearse, then publish**, with the `sigs_ref` that the last job printed:

   ```sh
   gh workflow run release-publish-signed.yml -R "$R" --ref "$TAG" -f tag="$TAG" -f release_run_id="$RUN" -f sigs_ref="$SIGS" -f dry_run=true
   gh workflow run release-publish-signed.yml -R "$R" --ref "$TAG" -f tag="$TAG" -f release_run_id="$RUN" -f sigs_ref="$SIGS"
   ```

6. **Verify the public files** ([`CHECKLIST.md`](CHECKLIST.md) section 7), on all three systems.

A bad release: [`CHECKLIST.md`](CHECKLIST.md) section 8.
