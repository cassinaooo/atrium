---
name: feedback-read-suite-summary
description: "Never judge a Playwright run from a tail — grep the counts; \"N failed\" prints ABOVE the failure list, which looks like a slow-test listing"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 55b60dcb-5d5b-40b1-9c7a-c2fac1e24e6a
---

I declared a red suite green: `tail -12` of a Playwright run showed a list of spec lines then "2 skipped / 136 passed", and I read the list as the slow-tests listing. The "18 failed" header was just above the cut. CI then failed on exactly those 18 and the owner caught it.

**Why:** Playwright prints `N failed` + the failing-spec list, THEN flaky/skipped/passed counts. A tail that starts mid-list is indistinguishable from a benign listing.

**How to apply:** after any suite run, extract the verdict explicitly — `grep -E "[0-9]+ failed|[0-9]+ passed|[0-9]+ flaky"` over the FULL output (or check the exit code, which local pipes to `tail` swallow). A list of spec names near the summary is a failure list until proven otherwise.
