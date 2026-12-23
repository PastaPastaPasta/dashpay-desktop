#!/usr/bin/env bash
# Tests of ci/release/stable-gate.sh against a throwaway repository and a fake gh. No network.
#
#   ci/release/stable-gate-test.sh
# shellcheck disable=SC2016 # check() takes expressions as strings
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
check() {
  if eval "$2"; then echo "ok   $1"; else
    echo "FAIL $1"
    sed 's/^/     | /' "$work/out"
    fail=1
  fi
}

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_COUNT=0
git init -q --bare "$work/origin"
git init -q -b main "$work/repo"
cd "$work/repo"
git config user.name t
git config user.email t@example.invalid
git remote add origin "$work/origin"
mkdir -p docs/release
echo '{"pgp_fingerprint": "A"}' > docs/release/signing-identities.json
mkdir -p .github/workflows
echo "an older copy" > .github/workflows/nightly-windows.yml
save() { git add -A && git "$@"; }
save commit -q -m one
sha=$(git rev-parse HEAD)
git tag v1.0.0-rc.1 "$sha"
git tag v1.0.0 "$sha"
echo more > later && echo "main's copy" > .github/workflows/nightly-windows.yml && save commit -q -m two
later=$(git rev-parse HEAD)
git tag v1.1.0-rc.1 "$sha"
git tag v1.1.0 "$later"
git checkout -q -b side && echo x > side && save commit -q -m side
side=$(git rev-parse HEAD)
git tag v1.2.0
git checkout -q main
git push -q origin main --tags

mkdir "$work/bin"
cat > "$work/bin/gh" <<'FAKE'
#!/usr/bin/env bash
# gh api PATH --jq FILTER, over the JSON files in $F.
path=$2 filter=$4
case "$path" in
  */releases/tags/*) f=release-${path##*/}.json ;;
  */workflows/ci.yml/*) f=ci.json ;;
  */workflows/nightly.yml/*) f=nightly.json ;;
  */workflows/nightly-windows.yml/*) f=windows.json ;;
  */actions/runs/*/attempts/*/jobs*) f=${path#*/actions/runs/}; f=${f%/jobs*}; f=attempt-${f%%/*}-${f##*/}.json ;;
  */actions/runs/*/attempts/*) f=${path#*/actions/runs/}; f=longer-${f%%/*}-${f##*/}.json ;;
  */actions/runs/*/jobs*) f=${path#*/actions/runs/}; f=jobs-${f%%/*}.json ;;
  */actions/runs/7) f=run.json ;;
  */actions/runs/*) f=nightly-run-${path##*/}.json ;;
  *labels=release-blocker*) f=blocker.json ;;
  *labels=release-hold*) f=hold.json ;;
esac
[[ -f "$F/$f" ]] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
jq -r "$filter" "$F/$f"
FAKE
cat > "$work/bin/curl" <<'FAKE'
#!/usr/bin/env bash
# curl ... https://api.github.com/repos/o/r/actions/jobs/ID/logs
f=${!#}
f=${f%/logs}
[[ -f "$F/log-${f##*/}" ]] || exit "${CURL_MISSING:-22}"
cat "$F/log-${f##*/}"
FAKE
chmod +x "$work/bin/gh" "$work/bin/curl"
export PATH="$work/bin:$PATH" F=$work/f GH_TOKEN=x

# jobs ID CONCLUSION: a ci.yml run whose Rust, Playwright and E2E jobs all ended so.
jobs() { jq -n --arg c "$2" '{jobs: ([{name: "Rust lint (fmt, clippy)", conclusion: "success"}] + [
  "Rust tests (Linux)", "UI tests (Playwright, axe)", "Tauri E2E (tauri-driver, Linux)" | {name: ., conclusion: $c}])}' > "$F/jobs-$1.json"; }
# newer EVENT CONCLUSION: a newer ci.yml run on the commit, with id 4.
newer() { jq --arg e "$1" --arg c "$2" '.workflow_runs += [{event: $e, status: "completed", conclusion: $c, id: 4, created_at: "2026-01-04T00:00:00Z"}]' \
  "$F/ci.json" > "$F/r" && mv "$F/r" "$F/ci.json"; }
release() { jq -n --argjson h "$2" --argjson pre "${3:-true}" '{prerelease: $pre, draft: false, published_at: ((now - $h * 3600) | floor | todate)}' > "$F/release-$1.json"; }
runs() { jq -n --arg c "$2" '{workflow_runs: [
  {event: "push", status: "completed", conclusion: "failure", id: 1, created_at: "2026-01-01T00:00:00Z"},
  {event: "workflow_dispatch", status: "completed", conclusion: $c, id: 2, created_at: "2026-01-02T00:00:00Z"},
  {event: "pull_request", status: "completed", conclusion: "failure", id: 3, created_at: "2026-01-03T00:00:00Z"}]}' > "$F/$1.json"; }
good() {
  rm -rf "$F"
  mkdir "$F"
  release v1.0.0-rc.1 50
  runs ci success
  jobs 2 success
  runs nightly success
  jq -n --arg s "$sha" '{path: ".github/workflows/release.yml", event: "push", head_branch: "v1.0.0", head_sha: $s, conclusion: "success"}' > "$F/run.json"
  echo '[]' > "$F/blocker.json"
  echo '[]' > "$F/hold.json"
}
gate() { # gate TAG [args]: sets rc
  rc=0
  "$here/stable-gate.sh" --tag "$1" --run-id 7 --repo o/r "${@:2}" > "$work/out" 2>&1 || rc=$?
}
refused() { [[ $rc -ne 0 ]] && grep -q "$1" "$work/out"; }

good; gate v1.0.0
check "a tag whose candidate soaked, with CI and Nightly green and no hold, passes" '[[ $rc -eq 0 ]] && grep -q "may be signed" "$work/out"'
good; GITHUB_STEP_SUMMARY=$work/summary WIN_REF=$later gate v1.0.0 --expedite "Fixes a \`crash\` | on <opening>"
check "the approver's summary names the commit, the candidate, the reason and the Windows signature, with no markup from the reason" \
  '[[ $rc -eq 0 ]] && grep -qF "$sha" "$work/summary" && grep -q "v1.0.0-rc.1, out for 50 h" "$work/summary" && grep -qF "yes: Fixes a crash  on opening" "$work/summary" && grep -q "$later" "$work/summary"'
good; rm "$work/summary"; GITHUB_STEP_SUMMARY=$work/summary WIN_REF="$later"$'\n## Approved' gate v1.0.0
check "a Windows signature that is not a commit is refused, and writes no summary" 'refused "full 40-hex commit" && [[ ! -e "$work/summary" ]]'
good; release v1.0.0-rc.1 47; gate v1.0.0
check "47 hours is not 48" 'refused "needs 48 h"'
gate v1.0.0 --expedite "Fixes a crash when opening the wallet"
check "an expedited release needs only 2 hours, and says why" '[[ $rc -eq 0 ]] && grep -q "expedited: Fixes a crash" "$work/out"'
release v1.0.0-rc.1 1; gate v1.0.0 --expedite "Fixes a crash when opening the wallet"
check "an expedited release still needs its 2 hours" 'refused "needs 2 h"'
good; gate v1.0.0 --expedite "urgent"
check "an expedite reason that says nothing is refused" 'refused "needs a reason"'
good; gate v1.0.0 --expedite ""
check "an empty reason (the workflow's default) is a normal release" '[[ $rc -eq 0 ]] && grep -q "needs 48 h" "$work/out"'
good; rm "$F/release-v1.0.0-rc.1.json"; gate v1.0.0
check "a candidate that was tagged but never published does not count" 'refused "no published candidate"'
good; release v1.0.0-rc.1 50 false; gate v1.0.0
check "a candidate that is not a prerelease does not count" 'refused "no published candidate"'
good; release v1.1.0-rc.1 50; gate v1.1.0
check "a candidate of another commit does not count" 'refused "no published candidate"'
good; gate v1.2.0
check "a tag that is not on main is refused" 'refused "is not on main"'
for wf in ci nightly; do
  good; runs "$wf" failure; gate v1.0.0
  check "a red $wf on the commit is refused" 'refused "$wf.yml is not green"'
  good; echo '{"workflow_runs": []}' > "$F/$wf.json"; gate v1.0.0
  check "no $wf run on the commit is refused" 'refused "newest run that counts: none"'
  good; rm "$F/$wf.json"; gate v1.0.0
  check "a $wf listing that cannot be read is refused" 'refused "cannot list the $wf.yml runs"'
done
good; jobs 2 skipped; gate v1.0.0
check "a small CI run on the commit is no proof, and an older red one shows" 'refused "ci.yml is not green" && grep -q "failure 1" "$work/out"'
good; jobs 2 skipped; jq '.workflow_runs |= map(select(.id != 1))' "$F/ci.json" > "$F/r" && mv "$F/r" "$F/ci.json"; gate v1.0.0
check "a small CI run alone is no proof" 'refused "newest run that counts: none"'
good; runs ci failure; newer schedule success; jobs 4 skipped; gate v1.0.0
check "a scheduled run that ran nothing does not hide a red full run" 'refused "failure 2"'
good; newer push success; jobs 4 skipped; gate v1.0.0
check "a small green run after a full green one passes" '[[ $rc -eq 0 ]]'
good; newer push failure; gate v1.0.0
check "a small red run after a full green one is refused" 'refused "failure 4"'
for job in "Rust tests (Linux)" "UI tests (Playwright, axe)" "Tauri E2E (tauri-driver, Linux)"; do
  good; jq --arg n "$job" '.jobs |= map(select(.name != $n))' "$F/jobs-2.json" > "$F/r" && mv "$F/r" "$F/jobs-2.json"; gate v1.0.0
  check "a green CI run without $job is refused" 'refused "ci.yml is not green"'
done
good; rm "$F/jobs-2.json"; gate v1.0.0
check "a CI run whose jobs cannot be read is refused" 'refused "cannot list the jobs of ci.yml run 2"'
# The nightly whose Windows (engine) job ran out of time, and the run of nightly-windows.yml that makes up for it.
tests='cargo test --workspace (without dw-app)'
attempt() { # attempt RUN-N JOB_ID SECONDS: attempt N of a nightly run, whose Windows tests were stopped after SECONDS
  jq -n --argjson id "$2" --argjson secs "$3" --arg tests "$tests" '
    def step($n; $c; $s): {name: $n, conclusion: $c, started_at: "2026-01-02T01:00:00Z", completed_at: (("2026-01-02T01:00:00Z" | fromdate) + $s | todate)};
    [{id: 1, name: "macOS (engine)", conclusion: "success", steps: []}, {id: 5, name: "Report the nightly\u0027s result", conclusion: "skipped", steps: []},
     {id: $id, name: "Windows (engine)", conclusion: "failure", steps: [
       step("cargo test --workspace (without dw-app, build)"; "success"; 9), step("cargo clippy (the Windows code paths)"; "success"; 9),
       step($tests; "failure"; $secs), step("No cache save after a failed build"; "skipped"; 0)]}] | {total_count: length, jobs: .}' > "$F/attempt-$1.json"
  {
    printf '\xef\xbb\xbf2026-01-02T01:00:00.1234567Z ##[group]Run cargo test --workspace --exclude dw-app --locked --no-fail-fast\r\n'
    printf '2026-01-02T01:00:01.1234567Z test failed_open_tests::a_failed_open_keeps_its_wallets ... ok\r\n'
    printf '2026-01-02T02:40:00.1234567Z ##[error]The action '"'%s'"' has timed out after 100 minutes.\r\n' "$tests"
  } > "$F/log-$2"
}
windows() { # windows ID CONCLUSION [HEAD_BRANCH [HEAD_SHA [TESTED_SHA [EVENT [STATUS]]]]]: a nightly-windows.yml run; a higher ID is newer
  jq --argjson id "$1" --arg c "$2" --arg b "${3:-main}" --arg h "${4:-$later}" --arg t "${5:-$sha}" --arg e "${6:-workflow_dispatch}" --arg s "${7:-completed}" \
    '.workflow_runs = [{id: $id, path: ".github/workflows/nightly-windows.yml", event: $e, head_branch: $b, head_sha: $h, status: $s, conclusion: $c, run_attempt: 1,
      display_title: "Windows engine tests at \($t)", created_at: "2026-01-03T00:00:0\($id)Z"}] + .workflow_runs' "$F/windows.json" > "$F/r"
  mv "$F/r" "$F/windows.json"
}
finished() { echo "{\"status\": \"completed\", \"run_attempt\": $2}" > "$F/nightly-run-$1.json"; } # finished RUN ATTEMPTS
earlier() { # earlier CONCLUSION: an earlier nightly run, 6, on the commit, whose Windows tests hit the limit too
  edit nightly '.workflow_runs += [{event: "schedule", status: "completed", conclusion: "'"$1"'", id: 6, created_at: "2026-01-01T12:00:00Z"}]'
  finished 6 1
  attempt 6-1 61 6007
}
limit() {
  good
  runs nightly failure
  edit nightly '.workflow_runs |= map(select(.id != 1))'
  finished 2 1
  echo '{"workflow_runs": []}' > "$F/windows.json"
  attempt 2-1 31 6007
}
edit() { jq "$2" "$F/$1.json" > "$F/r" && mv "$F/r" "$F/$1.json"; }
say() { printf '2026-01-02T01:30:00.1234567Z %b\r\n' "$2" >> "$F/log-$1"; }

limit; windows 1 success; GITHUB_STEP_SUMMARY=$work/summary gate v1.0.0
check "a nightly red only for the Windows time limit passes with a green longer run, and the approver sees it" \
  '[[ $rc -eq 0 ]] && grep -q "passed in run 1, attempt 1$" "$work/out" && grep -q "| Nightly | Windows (engine) hit its time limit" "$work/summary"'
good; edit nightly '.workflow_runs |= map(select(.id != 1))'; GITHUB_STEP_SUMMARY=$work/summary2 gate v1.0.0
check "a green nightly alone says nothing about it" '[[ $rc -eq 0 ]] && ! grep -qi "time limit\|not green" "$work/out" "$work/summary2" && ! grep -q "| Nightly" "$work/summary2"'
limit; gate v1.0.0
check "the time limit alone is refused, with the command to run" 'refused "nightly-windows.yml --ref main -f sha=$sha"'
limit; windows 1 success; say 31 'test send::a_payment ... \x1b[31mFAILED\x1b[0m'; gate v1.0.0
check "a failed test before the limit is refused" 'refused "attempt 1 shows a failure"'
limit; windows 1 success; say 31 "error: test failed, to rerun pass \`-p dw-engine --lib\`"; gate v1.0.0
check "a test binary that failed or crashed is refused" 'refused "attempt 1 shows a failure"'
for line in "error: 2 targets failed:" "  process didn't exit successfully: (exit code: 0xc0000409, STATUS_STACK_BUFFER_OVERRUN)" \
  '\x1b[1m\x1b[91merror\x1b[0m: test failed, to rerun pass'; do
  limit; windows 1 success; say 31 "$line"; gate v1.0.0
  check "the log line '$line' is refused" 'refused "attempt 1 shows a failure"'
done
limit; windows 1 success; say 31 '\xff test send::a_payment ... FAILED'; LC_ALL=en_US.UTF-8 gate v1.0.0
check "a failed test on a line that is not UTF-8 is refused" 'refused "attempt 1 shows a failure"'
limit; windows 1 success; attempt 2-1 31 5400; gate v1.0.0
check "tests that ended before the limit are refused, whatever the log says" 'refused "its tests ended before the limit"'
limit; windows 1 success; grep -v timed "$F/log-31" > "$F/r"; mv "$F/r" "$F/log-31"; say 31 "##[error]Process completed with exit code 101."; gate v1.0.0
check "a log without the time limit is refused" 'refused "does not show the time limit alone"'
limit; windows 1 success; say 31 "##[error]Process completed with exit code 1."; gate v1.0.0
check "a second error in the log is refused" 'refused "does not show the time limit alone"'
limit; windows 1 success; { printf '2026-01-02T01:00:00.1234567Z ##[error]Process completed with exit code 1.\r\n'; cat "$F/log-31"; } > "$F/r"; mv "$F/r" "$F/log-31"; gate v1.0.0
check "an error before the time limit is refused" 'refused "does not show the time limit alone"'
limit; windows 1 success; rm "$F/log-31"; gate v1.0.0
check "a log that cannot be read is refused" 'refused "the log of Windows (engine) of run 2, attempt 1 cannot be read"'
limit; windows 1 success; edit attempt-2-1 '(.jobs[2].steps[1].conclusion) = "failure"'; gate v1.0.0
check "a red clippy beside the time limit is refused" 'refused "another step than its tests"'
for i in 0 1; do
  limit; windows 1 success; edit attempt-2-1 "(.jobs[2].steps[$i].conclusion) = \"skipped\""; gate v1.0.0
  check "a job that skipped its $( ((i)) && echo clippy || echo build) step is refused" 'refused "its build or clippy did not pass"'
done
limit; windows 1 success; edit attempt-2-1 '.jobs += [.jobs[2]] | .total_count = 4'; gate v1.0.0
check "two Windows (engine) jobs are refused" 'refused "has no single Windows (engine) job"'
limit; windows 1 success; echo '{"status": "in_progress", "run_attempt": 1}' > "$F/nightly-run-2.json"; gate v1.0.0
check "a nightly that is being rerun is refused" 'refused "run 2 has not finished"'
limit; windows 1 success; edit attempt-2-1 '(.jobs[2].conclusion) = "cancelled" | (.jobs[2].steps[2].conclusion) = "cancelled" | (.jobs[2].steps[2].completed_at) = "2026-01-02T01:20:00Z"'; gate v1.0.0
check "a cancelled Windows job is refused" 'refused "its tests ended before the limit"'
for c in failure cancelled skipped timed_out; do
  limit; windows 1 success; edit attempt-2-1 "(.jobs[0].conclusion) = \"$c\""; gate v1.0.0
  check "another job that ended $c is refused" 'refused "did not pass: macOS (engine), Windows (engine)"'
done
limit; windows 1 success; edit attempt-2-1 '.total_count = 101'; gate v1.0.0
check "a job list that is cut short is refused" 'refused "the jobs of run 2, attempt 1 cannot be read"'
limit; windows 1 success; finished 2 2; attempt 2-2 32 6007; gate v1.0.0
check "two attempts that both hit the limit pass" '[[ $rc -eq 0 ]]'
say 31 "test send::a_payment ... FAILED"; gate v1.0.0
check "a test that failed in an earlier attempt is refused" 'refused "attempt 1 shows a failure"'
limit; windows 1 success; edit attempt-2-1 '(.jobs[2].conclusion) = "skipped" | (.jobs[2].steps) = []'; gate v1.0.0
check "a skipped Windows job is refused" 'refused "another step than its tests"'
limit; windows 1 success; finished 2 2; cp "$F/attempt-2-1.json" "$F/attempt-2-2.json"; edit attempt-2-1 '(.jobs[0].conclusion) = "failure"'; gate v1.0.0
check "another job that failed in an earlier attempt is refused" 'refused "run 2, attempt 1 failed: macOS (engine)"'

limit; windows 1 success; earlier failure; GITHUB_STEP_SUMMARY=$work/summary3 gate v1.0.0
check "an earlier nightly run that hit only the limit passes, and is named" \
  '[[ $rc -eq 0 ]] && grep -q "not green: 6 (failure)$" "$work/out" && grep -q "not green: 6 (failure) |" "$work/summary3"'
say 61 "test send::a_payment ... FAILED"; gate v1.0.0
check "a test that failed in an earlier nightly run is refused" 'refused "run 6, attempt 1 shows a failure"'
limit; windows 1 success; earlier failure; edit attempt-6-1 '(.jobs[0].conclusion) = "failure"'; gate v1.0.0
check "another job that failed in an earlier nightly run is refused" 'refused "run 6, attempt 1 failed: macOS (engine)"'
limit; windows 1 success; earlier failure; finished 6 2; cp "$F/attempt-6-1.json" "$F/attempt-6-2.json"; edit attempt-6-1 '(.jobs[0].conclusion) = "failure"'; gate v1.0.0
check "so is one in an earlier attempt of it" 'refused "run 6, attempt 1 failed: macOS (engine)"'
limit; windows 1 success; earlier success; edit attempt-6-1 '(.jobs[2].conclusion) = "success"'; finished 6 2; cp "$F/attempt-6-1.json" "$F/attempt-6-2.json"; edit attempt-6-1 '(.jobs[0].conclusion) = "failure"'; gate v1.0.0
check "so is one that a rerun of the earlier run turned green" 'refused "run 6, attempt 1 failed: macOS (engine)"'
limit; windows 1 success; earlier cancelled; edit attempt-6-1 '.jobs |= map(.conclusion = "cancelled" | .steps = [])'; rm "$F/log-61"; gate v1.0.0
check "an earlier nightly run cancelled before it started passes, and is named" '[[ $rc -eq 0 ]] && grep -q "not green: 6 (cancelled)$" "$work/out"'
limit; windows 1 success; earlier cancelled; edit attempt-6-1 '(.jobs[0]) |= (.conclusion = "cancelled" | .steps = [{name: "l1-send", conclusion: "failure"}])'; gate v1.0.0
check "a cancelled job of an earlier run with a failed step is refused" 'refused "run 6, attempt 1 failed: macOS (engine)"'
limit; windows 1 success; earlier cancelled; edit attempt-6-1 '(.jobs[2].conclusion) = "cancelled" | (.jobs[2].steps[2].conclusion) = "cancelled"'; gate v1.0.0
check "an earlier run cancelled during its Windows tests, none failed, passes" '[[ $rc -eq 0 ]]'
say 61 "test send::a_payment ... FAILED"; gate v1.0.0
check "one cancelled after a Windows test failed is refused" 'refused "run 6, attempt 1 shows a failure"'
rm "$F/log-61"; gate v1.0.0
check "one whose log cannot be read is refused" 'refused "the log of Windows (engine) of run 6, attempt 1 cannot be read"'
CURL_MISSING=0 gate v1.0.0
check "so is one whose log comes back empty from a curl that reports no error" 'refused "of run 6, attempt 1 cannot be read, or lacks its tests"'
limit; windows 1 success; earlier cancelled; edit attempt-6-1 '(.jobs[2].conclusion) = "cancelled" | (.jobs[2].steps[1].conclusion) = "failure" | (.jobs[2].steps[2].conclusion) = "skipped"'; gate v1.0.0
check "an earlier Windows job cancelled after its clippy failed is refused" 'refused "run 6, attempt 1: another step than its tests"'
limit; windows 1 success; edit nightly '.workflow_runs += [range(99) | {event: "schedule", status: "completed", conclusion: "cancelled", id: (. + 100), created_at: "2026-01-01T00:00:00Z"}]'; gate v1.0.0
check "more nightly runs than one listing shows are refused" 'refused "too many nightly runs to check"'
good; earlier failure; edit nightly '(.workflow_runs[] | select(.id == 6)) |= (.status = "in_progress" | .conclusion = null)'; gate v1.0.0
check "a green nightly passes beside an earlier one under way, which is named" '[[ $rc -eq 0 ]] && grep -q "not green: 6 (in_progress), 1 (failure)$" "$work/out"'
limit; windows 1 success; earlier failure; echo '{"status": "in_progress", "run_attempt": 2}' > "$F/nightly-run-6.json"; gate v1.0.0
check "an earlier nightly run that is being rerun is refused" 'refused "run 6 has not finished"'
limit; windows 1 success; earlier failure; rm "$F/attempt-6-1.json"; gate v1.0.0
check "an earlier nightly run whose jobs cannot be read is refused" 'refused "the jobs of run 6, attempt 1 cannot be read"'
good; GITHUB_STEP_SUMMARY=$work/summary4 gate v1.0.0
check "a green nightly after a red one passes as before, and the red one is named" \
  '[[ $rc -eq 0 ]] && grep -q "| Nightly | earlier nightly runs on this commit that were not green: 1 (failure) |" "$work/summary4"'
limit; windows 1 success; edit nightly '.workflow_runs += [{event: "workflow_dispatch", status: "in_progress", conclusion: null, id: 9, created_at: "2026-01-05T00:00:00Z"}]'; gate v1.0.0
check "a newer nightly under way is refused" 'refused "newest run that counts: in_progress null 9"'
limit; windows 1 success main "$later" "$later"; gate v1.0.0
check "a longer run of another commit is refused" 'refused "only the time limit"'
limit; windows 1 success side; gate v1.0.0
check "a longer run dispatched on another branch is refused" 'refused "is not a green one on main"'
limit; windows 1 success main "$side"; gate v1.0.0
check "a longer run at a commit outside main is refused" 'refused "did not use main.s present copy"'
limit; windows 1 success main "$sha"; gate v1.0.0
check "a longer run of an older copy of the workflow is refused" 'refused "did not use main.s present copy"'
limit; windows 1 success main "$later" "$sha" push; gate v1.0.0
check "a run that was not dispatched is refused" 'refused "is not a green one on main"'
limit; windows 1 success; edit windows '.workflow_runs[0].path = ".github/workflows/other.yml"'; gate v1.0.0
check "a run of another workflow file is refused" 'refused "is not a green one on main"'
limit; windows 1 failure; windows 2 success; edit windows '.workflow_runs[0].run_attempt = 4'
echo '{"conclusion": "failure"}' > "$F/longer-2-1.json"; echo '{"conclusion": "success"}' > "$F/longer-2-2.json"; echo '{"conclusion": "cancelled"}' > "$F/longer-2-3.json"
gate v1.0.0
check "red attempts and an earlier red longer run are shown to the approver" \
  '[[ $rc -eq 0 ]] && grep -q "passed in run 2, attempt 4; earlier attempts that did not pass: 1 (failure), 3 (cancelled); earlier runs of it that did not pass: 1$" "$work/out"'
rm "$F/longer-2-1.json"; gate v1.0.0
check "an earlier attempt of the longer run that cannot be read is refused" 'refused "attempt 1 of nightly-windows.yml run 2 cannot be read"'
limit; windows 1 success; windows 2 failure; gate v1.0.0
check "an older green run followed by a red one is refused" 'refused "is not a green one on main: 2 "'
limit; windows 1 success; windows 2 "" main "$later" "$sha" workflow_dispatch in_progress; gate v1.0.0
check "an older green run followed by one under way is refused" 'refused "is not a green one on main: 2 "'
limit; windows 1 success; windows 2 success side; gate v1.0.0
check "a newer run from another branch is refused, not passed over" 'refused "is not a green one on main: 2 "'
limit; rm "$F/windows.json"; gate v1.0.0
check "longer runs that cannot be listed are refused" 'refused "runs cannot be listed"'
limit; windows 1 success; runs nightly cancelled; gate v1.0.0
check "a cancelled nightly is refused" 'refused "nightly.yml is not green"'
limit; windows 1 success; runs ci failure; gate v1.0.0
check "a red CI run is refused all the same" 'refused "ci.yml is not green"'
for field in path event head_branch head_sha conclusion; do
  good; jq --arg k "$field" '.[$k] = "other"' "$F/run.json" > "$F/r" && mv "$F/r" "$F/run.json"; gate v1.0.0
  check "a release run with another $field is refused" 'refused "is not the green release.yml run"'
done
good; echo '[{"number": 12}, {"number": 13}]' > "$F/blocker.json"; gate v1.0.0
check "an open release-blocker is refused, and named" 'refused "release-blocker issues: 12 13"'
good; echo '[{"number": 14}]' > "$F/hold.json"; gate v1.0.0
check "an open release-hold is refused" 'refused "release-hold issues: 14"'
good; rm "$F/hold.json"; gate v1.0.0
check "holds that cannot be listed are refused" 'refused "cannot list the open release-hold"'
echo '{"pgp_fingerprint": "B"}' > docs/release/signing-identities.json
save commit -q -m pins
git push -q origin main
good; gate v1.0.0
check "pins on main that differ from the tag's are refused" 'refused "pinned signing identities on main differ"'
for t in v1.0.0-rc.1 1.0.0 v1.0; do
  good; gate "$t"
  check "$t is not a stable tag" 'refused "must be a stable"'
done

exit "$fail"
