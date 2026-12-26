#!/usr/bin/env python3
"""Seconds per desktop spec from the job logs of a full Chromium run (playwright.yml), as playwright-seconds.txt.

  gh api --allow-escape-sequences repos/dashpay/dashpay-desktop/actions/jobs/<id>/logs > shard-1.log   (each shard)
  python3 -I ci/github/playwright-seconds.py shard-*.log > new && mv new ci/github/playwright-seconds.txt
"""

import collections
import pathlib
import re
import sys

TEST = re.compile(r"\[chromium\] › (e2e/[^:]+\.spec\.ts):\d+:\d+ › .*\((\d+(?:\.\d+)?)(ms|s|m)\)\s*$")
UNIT = {"ms": 0.001, "s": 1, "m": 60}
HEADER = """\
# Seconds each desktop spec takes in Chromium on a CI runner, for playwright-files.sh to share out the shards. A spec
# that is not here counts by its size. Only the balance depends on this file, never which specs run. To refresh it:
# ci/github/playwright-seconds.py"""

seconds = collections.Counter()
for log in sys.argv[1:]:
    for line in pathlib.Path(log).read_text(encoding="utf-8", errors="replace").splitlines():
        if match := TEST.search(re.sub(r"\x1b\[[0-9;]*m", "", line)):
            seconds[match[1]] += float(match[2]) * UNIT[match[3]]
if not seconds:
    sys.exit("playwright-seconds: no Chromium test in these logs")
print(HEADER)
for spec, spent in sorted(seconds.items()):
    print(max(1, round(spent)), spec)
