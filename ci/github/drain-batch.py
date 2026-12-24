#!/usr/bin/env python3
"""Run from a trusted, clean main checkout. See docs/ci.md, Merging to main."""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

sys.dont_write_bytecode = True
REPO = "dashpay/dashpay-desktop"
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("funds", HERE / "funds-gate.py")
funds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(funds)

RUST = "Rust tests (Linux)"
CHANGES = "What this pull request changes"
UI = "UI tests (Playwright, axe)"
REVIEW = "PastaClaw review"
CONTROLS = (".github/", "ci/", "scripts/", "rust/.cargo/", "rust/.config/", "rust/rust-toolchain.toml")
REQUIRED = {CHANGES, UI, RUST, "Rust lint (fmt, clippy)", "Tauri renderer (tokens, tsc, vitest)",
            "Android compile (phone app)", "iOS compile (phone app)"}
VISUAL = re.compile(r"Visual: [1-9]\d* passed, 0 failed; e2e .+: [1-9]\d* passed, 0 failed "
                    r"\(Chromium \+ WebKit\) at ([0-9a-f]{8,40})")


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def api(path, method="GET", **data):
    args = ["-X", method, f"repos/{REPO}/{path}"]
    if data:
        args.extend(["--input", "-"])
    return json.loads(funds.gh(*args, data=data or None) or "null")


def pages(path, field=None):
    raw = funds.gh("--paginate", "--slurp", f"repos/{REPO}/{path}?per_page=100")
    return [item for page in json.loads(raw) for item in (page[field] if field else page)]


def main_sha():
    return api("git/ref/heads/main")["object"]["sha"]


def green_main(base):
    # Main reporting remains in main-result.yml. A historical green run is not a
    # drain prerequisite, but the current tip must stay fixed while a batch runs.
    require(main_sha() == base, "main moved, plan a new batch")


def checks(head):
    seen = set()
    for job in pages(f"commits/{head}/check-runs", "check_runs"):
        name = job["name"]
        if name == REVIEW:
            require(job["app"]["id"] == 5645999, "expected the pastaclaw-review app")
        elif name in REQUIRED or name.startswith("Phone UI tests"):
            require(job["app"]["id"] == 15368, f"unexpected app for {name}")
        else:
            continue
        allowed = {"success"} if name in (CHANGES, UI, REVIEW, RUST) else {"success", "skipped"}
        require(job["status"] == "completed" and job["conclusion"] in allowed, f"{name} is not green")
        seen.add(name)
    missing = (REQUIRED | {REVIEW}) - seen
    require(not missing, f"missing checks: {sorted(missing)}")
    statuses = {s["context"]: s["state"] for s in pages(f"commits/{head}/status", "statuses")}
    require(statuses.get("Funds review gate") == "success", "missing or red Funds review gate")
    require(all(statuses.get(name, "success") == "success" for name in REQUIRED), "blocked commit status")


def owner_review(number, head, files):
    for line in (HERE.parents[1] / ".github/CODEOWNERS").read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        pattern, *owners = line.split()
        require(pattern.startswith("/") and owners == ["@thepastaclaw"], "unrecognized CODEOWNERS rule")
        match = funds.glob_regex(pattern[1:] + ("**" if pattern.endswith("/") else ""))
        if any(match.match(path) for path in files):
            reviews = [r for r in pages(f"pulls/{number}/reviews") if r["user"]["login"] == "thepastaclaw"
                       and r["state"] in ("APPROVED", "CHANGES_REQUESTED", "DISMISSED")]
            require(reviews and reviews[-1]["state"] == "APPROVED" and reviews[-1]["commit_id"] == head,
                    "missing current code-owner approval")
            return


def ready(number, base, expected=None):
    for attempt in range(6):
        info = funds.fetch_pr(REPO, number)
        if info["mergeable"] is not None or attempt == 5:
            break
        time.sleep(2)
    head = info["head"]["sha"]
    print(f"#{number} at {head}", flush=True)
    require(info["state"] == "open" and info["draft"] is False and info["base"]["ref"] == "main"
            and info["head"]["repo"]["full_name"] == REPO
            and info["user"]["type"] != "Bot", "expected a ready, in-repository PR to main")
    require(expected is None or head == expected, "reviewed head moved")
    require(info["mergeable"] is True, "merge conflict or mergeability still being computed")
    checks(head)
    decision = json.loads(subprocess.check_output([
        "gh", "pr", "view", str(number), "--repo", REPO, "--json", "reviewDecision,headRefOid"
    ]))
    require(decision["headRefOid"] == head and decision["reviewDecision"] in ("", None, "APPROVED"),
            "GitHub requires review or changes")
    files, complete, comments = funds.fetch(REPO, number, info)
    require(complete, "truncated PR file list")
    require(not any(path.startswith(CONTROLS) for path in files), "CI controls require the standalone drain")
    owner_review(number, head, files)
    passed, _, lines = funds.evaluate(head, files, comments, funds.load_patterns())
    require(passed, "\n".join(lines))
    if any(f.startswith(("apps/desktop/src/", "apps/desktop/e2e/")) for f in files):
        require(any(not code and (m := VISUAL.fullmatch(line)) and head.startswith(m[1])
                    for code, line in funds.record_lines((info["body"] or "").replace("\r", ""))),
                "missing passing Visual and e2e line at this head")
    return head


def preview_merge(base, head, tree):
    # GitHub's merge endpoint updates its base ref, so preview on a disposable
    # ref rooted at the current main tip and remove it in every outcome.
    branch = f"drain-preview/{base[:12]}-{head[:12]}-{time.time_ns()}"
    api("git/refs", "POST", ref="refs/heads/" + branch, sha=base)
    try:
        merged = api("merges", "POST", base=branch, head=head)
        require(merged and [p["sha"] for p in merged["parents"]] == [base, head],
                "PR no longer merges cleanly with current main")
        require(merged["tree"]["sha"] == tree,
                "current merge tree differs from the tested batch")
        return merged["sha"]
    finally:
        api("git/refs/heads/" + branch, "DELETE")

def members(numbers, base):
    heads = []
    for number in numbers:
        head = ready(number, base)
        require(head not in heads, "duplicate PR head")
        heads.append(head)
    return heads


def branch_prefix(base, numbers):
    return f"drain-batch/{base[:12]}-" + "-".join(map(str, numbers)) + "-"


def stage(base, numbers, heads):
    branch = branch_prefix(base, numbers) + str(time.time_ns())
    api("git/refs", "POST", ref="refs/heads/" + branch, sha=base)
    print(f"Staging on {branch}", flush=True)
    try:
        tip = base
        for head in heads:
            merged = api("merges", "POST", base=branch, head=head)
            require(merged and [p["sha"] for p in merged["parents"]] == [tip, head],
                    "unexpected staging parents or empty merge")
            tip = merged["sha"]
        result = api("actions/workflows/ci.yml/dispatches", "POST", ref=branch,
                     inputs={"drain": "true"}, return_run_details=True)
    except (Exception, KeyboardInterrupt):
        api("git/refs/heads/" + branch, "DELETE")
        raise
    print(f"Test {tip} on {branch}: {result}")


def proof(run_id, base, numbers, heads):
    run = api(f"actions/runs/{run_id}")
    require(run["path"] == ".github/workflows/ci.yml" and run["event"] == "workflow_dispatch"
            and run["head_repository"]["full_name"] == REPO and run["conclusion"] == "success"
            and run["status"] == "completed" and re.fullmatch(branch_prefix(base, numbers) + r"[0-9]+", run["head_branch"]),
            "expected successful staged CI")
    jobs = pages(f"actions/runs/{run_id}/jobs", "jobs")
    result_name = "Rust tests on a branch" if run["head_branch"].startswith("drain-batch/") else RUST
    needed = {CHANGES, result_name, RUST + ", library build", RUST + ", binaries, integration, docs and features",
              *(f"{RUST}, library shard {n} of 3" for n in range(1, 4))}
    require(needed <= {j["name"] for j in jobs if j["conclusion"] == "success"}, "incomplete Rust suite")
    tip = run["head_sha"]
    trees = []
    for head in reversed(heads):
        commit = api(f"git/commits/{tip}")
        parents = commit["parents"]
        require(len(parents) == 2 and parents[1]["sha"] == head, "batch membership or order changed")
        trees.append(commit["tree"]["sha"])
        tip = parents[0]["sha"]
    require(tip == base, "batch tested on another main")
    return run, list(reversed(trees))


def verify_merge(sha, base, head, tree):
    require(sha, "missing GitHub merge preview")
    commit = api(f"git/commits/{sha}")
    require([p["sha"] for p in commit["parents"]] == [base, head] and commit["tree"]["sha"] == tree,
            f"STOP: unexpected merge parents or tree at {sha}")


def land(numbers, base, heads, run_id):
    run, trees = proof(run_id, base, numbers, heads)
    require(api("actions/variables/DW_DRAIN_BATCH")["value"] == "on", "train disabled")
    # The lock ref is the maintainer drain's lease. Every merge writer must
    # create and hold the same ref through its final base check and merge.
    api("git/refs", "POST", ref="refs/heads/drain-lock/main", sha=base)
    completed = False
    try:
        merge_members(numbers, base, heads, trees, run_id, run)
        completed = True
    finally:
        # Keep the lease after any failure so a maintainer can inspect the
        # landing outcome before allowing another writer to merge.
        if completed:
            api("git/refs/heads/drain-lock/main", "DELETE")
    if api("git/ref/heads/" + run["head_branch"])["object"]["sha"] == run["head_sha"]:
        api("git/refs/heads/" + run["head_branch"], "DELETE")


def merge_members(numbers, base, heads, trees, run_id, run):
    for number, head, tree in zip(numbers, heads, trees):
        green_main(base)
        ready(number, base, head)
        preview = preview_merge(base, head, tree)
        verify_merge(preview, base, head, tree)
        require(api("actions/variables/DW_DRAIN_BATCH")["value"] == "on", "train disabled")
        latest = api(f"actions/runs/{run_id}")
        require(latest["conclusion"] == "success" and latest["run_attempt"] == run["run_attempt"], "CI result changed")
        require(main_sha() == base, "main moved before merge")
        path = f"statuses/{head}"
        try:
            # GitHub's pull-request merge endpoint has no expected-base SHA.
            # Every merge writer must honor this lease during landing. If the
            # lease or main moves, fail before publishing success or calling it.
            lock = api("git/ref/heads/drain-lock/main")["object"]["sha"]
            require(lock == base and api("git/ref/heads/main")["object"]["sha"] == base,
                    "main or drain lock moved before merge")
            api(path, "POST", state="success", context="drain-batch", target_url=run["html_url"],
                description=f"Batch {run_id} passed at {run['head_sha'][:12]}")
            require(api("git/ref/heads/drain-lock/main")["object"]["sha"] == base
                    and api("git/ref/heads/main")["object"]["sha"] == base,
                    "main or drain lock moved before merge")
            result = api(f"pulls/{number}/merge", "PUT", sha=head, merge_method="merge")
            require(result["merged"] is True, f"GitHub refused #{number}")
            verify_merge(result["sha"], base, head, tree)
            base = result["sha"]
            # Advance the lease with the tested prefix before considering the
            # next member. Other merge writers must observe this ref while the
            # landing operation is in progress.
            api("git/refs/heads/drain-lock/main", "PATCH", sha=base, force=False)
            print(f"Merged #{number} at {base}", flush=True)
        except (Exception, KeyboardInterrupt):
            api(path, "POST", state="failure", context="drain-batch", description="Batch interrupted, re-test")
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("plan", "test", "land"))
    parser.add_argument("prs")
    parser.add_argument("run_id", nargs="?", type=int)
    args = parser.parse_args()
    require(re.fullmatch(r"[1-9]\d*(,[1-9]\d*){0,7}", args.prs), "give one to eight PR numbers")
    numbers = [int(n) for n in args.prs.split(",")]
    require(len(set(numbers)) == len(numbers), "repeated PR")
    require((args.operation == "land") == (args.run_id is not None), "only land takes a CI run ID")
    require(args.run_id is None or args.run_id > 0, "invalid CI run ID")
    require(not os.getenv("GITHUB_ACTIONS") or args.operation == "plan", "writes belong to the maintainer")
    require(Path.cwd().resolve() == HERE.parents[1], "run from the repository root")
    require(not subprocess.check_output(["git", "status", "--porcelain"]), "use a clean checkout")
    base = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    green_main(base)
    heads = members(numbers, base)
    require(main_sha() == base, "main moved during planning")
    if args.operation == "test":
        stage(base, numbers, heads)
    elif args.operation == "land":
        land(numbers, base, heads, args.run_id)
    else:
        print(f"Dry run at {base}: {numbers}. No branch, dispatch, status or merge created.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
