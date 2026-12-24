"""Exercise the real drain subcommands against a two-PR GitHub fixture, without network access."""

import importlib.util
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("drain", Path(__file__).with_name("drain-batch.py"))
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)
BASE = "a" * 40
HEADS = ["b" * 40, "c" * 40]


def commit(base, head, tree):
    return {"parents": [{"sha": base}, {"sha": head}], "tree": {"sha": tree}}


class Train(unittest.TestCase):
    def setUp(self):
        self.base = BASE
        self.recorded_base = BASE
        self.lock = None
        self.heads = HEADS.copy()
        self.writes = []
        self.files = ["docs/ci.md"]
        self.comments = []
        self.body = ""
        self.checks = [{"name": name, "app": {"id": 5645999 if name == d.REVIEW else 15368},
                        "status": "completed", "conclusion": "success"}
                       for name in sorted(d.REQUIRED | {d.REVIEW})]
        self.statuses = [{"context": "Funds review gate", "state": "success"}]
        self.reviews = []
        self.run = dict(run_attempt=1, path=".github/workflows/ci.yml", event="workflow_dispatch", status="completed",
                        head_repository={"full_name": d.REPO}, head_sha="stage2", html_url="https://example.org",
                        head_branch=d.branch_prefix(BASE, [1, 2]) + "123", conclusion="success")
        self.jobs = [{"name": name, "conclusion": "success"} for name in [
            d.CHANGES, "Rust tests on a branch", d.RUST + ", library build", d.RUST + ", binaries, integration, docs and features",
            *(f"{d.RUST}, library shard {i} of 3" for i in range(1, 4))]]
        self.commits = {"stage1": commit(BASE, HEADS[0], "tree1"), "stage2": commit("stage1", HEADS[1], "tree2"),
                        "merge1": commit(BASE, HEADS[0], "tree1"), "merge2": commit("merge1", HEADS[1], "tree2")}
        self.enterContext(patch.dict(os.environ, {"GITHUB_ACTIONS": ""}))
        self.enterContext(patch.object(d, "api", self.api))
        self.enterContext(patch.object(d, "pages", self.pages))
        self.enterContext(patch.object(d.funds, "fetch_pr", self.pr))
        self.enterContext(patch.object(d.funds, "fetch", lambda *_: (self.files, True, self.comments)))
        self.enterContext(patch.object(d.subprocess, "check_output", self.command))
        self.green = self.enterContext(patch.object(d.subprocess, "run"))

    def command(self, cmd, **kwargs):
        if cmd[:2] == ["git", "status"]:
            return b""
        if cmd[:2] == ["git", "rev-parse"]:
            return BASE
        self.assertEqual(cmd[:3], ["gh", "pr", "view"])
        return json.dumps({"headRefOid": self.heads[int(cmd[3]) - 1], "reviewDecision": ""})

    def pr(self, repo, n):
        return dict(head={"sha": self.heads[n - 1], "repo": {"full_name": repo}}, base={"sha": self.recorded_base, "ref": "main"},
                    state="open", draft=False, user={"type": "User"}, mergeable=True, merge_commit_sha=f"merge{n}", body=self.body)

    def pages(self, path, field=None):
        return {"check-runs": self.checks, "status": self.statuses, "jobs": self.jobs,
                "reviews": self.reviews}[path.split("/")[-1]]

    def api(self, path, method="GET", **data):
        if method != "GET":
            self.writes.append((path, data))
            if path == "git/refs" and data.get("ref") == "refs/heads/drain-lock/main":
                self.lock = data["sha"]
                return {"object": {"sha": self.lock}}
            if path == "git/refs/heads/drain-lock/main" and method == "PATCH":
                self.assertEqual(data, {"sha": self.base, "force": False})
                self.lock = data["sha"]
                return {"object": {"sha": self.lock}}
            if path == "git/refs/heads/drain-lock/main" and method == "DELETE":
                self.lock = None
                return None
            if path == "merges":
                if data["base"].startswith("drain-preview/"):
                    sha = "merge" + str(HEADS.index(data["head"]) + 1)
                    return dict(self.commits[sha], sha=sha)
                if data["base"] == "merge1":
                    return dict(self.commits["merge2"], sha="merge2")
                if data["base"] == BASE:
                    return dict(self.commits["merge1"], sha="merge1")
                sha = "stage" + str(HEADS.index(data["head"]) + 1)
                return dict(self.commits[sha], sha=sha)
            if method == "PUT":
                n = int(path.split("/")[1])
                self.assertEqual(data, {"sha": HEADS[n - 1], "merge_method": "merge"})
                self.base = f"merge{n}"
                return {"merged": True, "sha": self.base}
            return None
        if path.startswith("git/commits/"):
            return self.commits[path.split("/")[-1]]
        if path == "git/ref/heads/drain-lock/main":
            return {"object": {"sha": self.lock}}
        if path.startswith("git/ref/heads/"):
            return {"object": {"sha": self.base if path.endswith("/main") else "stage2"}}
        return {"actions/runs/5": self.run, "actions/variables/DW_DRAIN_BATCH": {"value": "on"}}[path]

    def execute(self, *args):
        with patch.object(sys, "argv", ["drain", *args]):
            d.main()

    def refused(self, reason):
        with self.assertRaisesRegex(RuntimeError, reason):
            self.execute("land", "1,2", "5")
        self.assertFalse([p for p, _ in self.writes if not p.startswith("git/refs") and p != "merges"])

    def test_plan_and_stage(self):
        self.execute("plan", "1,2")
        self.assertFalse(self.writes)
        self.execute("test", "1,2")
        self.assertEqual([p for p, _ in self.writes], ["git/refs", "merges", "merges", "actions/workflows/ci.yml/dispatches"])
        self.assertEqual(self.writes[-1][1]["inputs"], {"drain": "true"})

    def test_conflict_cleans_up(self):
        self.commits["stage2"] = commit(BASE, HEADS[1], "unexpected")
        with self.assertRaisesRegex(RuntimeError, "staging parents"):
            self.execute("test", "1,2")
        self.assertTrue(self.writes[-1][0].startswith("git/refs/heads/drain-batch/"))
        self.assertEqual(len(self.writes), 4)

    def test_land(self):
        self.execute("land", "1,2", "5")
        paths = [p for p, _ in self.writes]
        self.assertEqual(paths[0], "git/refs")
        self.assertEqual(paths.count("merges"), 2)
        self.assertEqual(paths.count("statuses/" + HEADS[0]), 1)
        self.assertEqual(paths.count("statuses/" + HEADS[1]), 1)
        self.assertIn("pulls/1/merge", paths)
        self.assertIn("pulls/2/merge", paths)
        self.assertEqual([data["sha"] for path, data in self.writes
                          if (path == "git/refs/heads/drain-lock/main"
                              or (path == "git/refs" and data.get("ref") == "refs/heads/drain-lock/main"))
                          and "sha" in data], [BASE, "merge1", "merge2"])

    def test_stale_recorded_base_is_allowed(self):
        self.recorded_base = "old-main"
        self.execute("plan", "1,2")
        self.assertFalse(self.writes)

    def test_skipped_rust_aggregate_is_rejected(self):
        self.checks[[c["name"] for c in self.checks].index(d.RUST)]["conclusion"] = "skipped"
        self.refused(r"Rust tests \(Linux\) is not green")

    def test_main_and_proof(self):
        self.base = "moved"
        self.refused("main moved")
        self.base = BASE
        self.run["conclusion"] = "cancelled"
        self.refused("successful staged")
        self.run["conclusion"] = "success"
        self.run["event"] = "pull_request"
        self.refused("successful staged")
        self.run["event"] = "workflow_dispatch"
        self.jobs[-1]["conclusion"] = "skipped"
        self.refused("incomplete Rust")

    def test_changed_member_or_tree(self):
        self.heads.reverse()
        self.refused("membership")
        self.heads.reverse()
        self.commits["stage1"]["parents"][0]["sha"] = "old"
        self.refused("another main")
        self.commits["stage1"]["parents"][0]["sha"] = BASE
        self.commits["merge1"]["tree"]["sha"] = "wrong"
        self.refused("current merge tree")

    def test_gates(self):
        self.files = ["rust/crates/dw-engine/src/wallets.rs"]
        self.refused("MISSING")
        self.files = ["ci/github/pr-jobs.sh"]
        self.refused("standalone drain")
        self.files = ["rust/Cargo.lock"]
        self.reviews = [{"user": {"login": "thepastaclaw"}, "state": "APPROVED", "commit_id": "old"}]
        self.refused("code-owner")
        self.files = ["apps/desktop/src/app.ts"]
        self.body = "Visual: 1 passed, 0 failed; e2e pay: 3 passed, 0 failed (Chromium + WebKit) at deadbeef"
        self.refused("Visual")
        self.files = ["docs/ci.md"]
        self.statuses.append({"context": d.CHANGES, "state": "failure"})
        self.refused("blocked commit")
        self.statuses.pop()
        self.checks.append(dict(self.checks[0], name="Phone UI tests / shard 3 of 4", status="queued"))
        self.refused("Phone UI")
        self.checks = [c for c in self.checks[:-1] if c["name"] != d.REVIEW]
        self.refused("missing checks")

    def test_merge_refusal_revokes_and_stops(self):
        def reject(path, method="GET", **data):
            if method == "PUT":
                return {"merged": False}
            return self.api(path, method, **data)
        with patch.object(d, "api", reject), self.assertRaisesRegex(RuntimeError, "refused"):
            self.execute("land", "1,2", "5")
        self.assertEqual([data["state"] for _, data in self.writes if "state" in data], ["success", "failure"])
        self.assertIsNotNone(self.lock)

    def test_revoked_after_first_merge(self):
        def withdraw(repo, n):
            if self.base != BASE:
                self.statuses[0]["state"] = "failure"
            return self.pr(repo, n)
        with patch.object(d.funds, "fetch_pr", withdraw), self.assertRaisesRegex(RuntimeError, "Funds review gate"):
            self.execute("land", "1,2", "5")
        self.assertEqual(self.base, "merge1")
        self.assertNotIn("statuses/" + HEADS[1], [path for path, _ in self.writes])
        self.assertIsNotNone(self.lock)

    def test_main_moves_after_status_keeps_lock(self):
        original = self.api

        def race(path, method="GET", **data):
            result = original(path, method, **data)
            if path == "statuses/" + HEADS[0] and data.get("state") == "success":
                self.base = "other-main"
            return result

        with patch.object(d, "api", race), self.assertRaisesRegex(RuntimeError, "main or drain lock moved"):
            self.execute("land", "1,2", "5")
        self.assertNotIn("pulls/1/merge", [path for path, _ in self.writes])
        self.assertIsNotNone(self.lock)

    def test_lock_moves_after_status_keeps_lock(self):
        original = self.api

        def race(path, method="GET", **data):
            result = original(path, method, **data)
            if path == "statuses/" + HEADS[0] and data.get("state") == "success":
                self.lock = "other-lock"
            return result

        with patch.object(d, "api", race), self.assertRaisesRegex(RuntimeError, "main or drain lock moved"):
            self.execute("land", "1,2", "5")
        self.assertNotIn("pulls/1/merge", [path for path, _ in self.writes])
        self.assertIsNotNone(self.lock)

    def test_lock_held(self):
        def locked(path, method="GET", **data):
            if path == "git/refs":
                raise RuntimeError("ref exists")
            return self.api(path, method, **data)
        with patch.object(d, "api", locked):
            self.refused("ref exists")
        self.assertFalse(self.writes)


if __name__ == "__main__":
    unittest.main()
