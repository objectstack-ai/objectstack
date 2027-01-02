---
"@objectstack/service-automation": patch
---

fix(automation): a loop over many records no longer fails after all of its work is done

A flow whose loop ran more than about 120,000 steps in total (for example 70,000 items with two steps each) did every pass and stored every change, and was then marked as failed with `Maximum call stack size exceeded`. The steps after the loop did not run, and running the flow again did the work twice.

A loop now runs up to its limit of 100,000 items whatever number of steps its body holds, the flow goes on to the steps after it, and the run is marked as completed. A loop that fails on a late item now shows that item's own error, and its run totals count the steps done before it. The same holds for a loop inside a loop and for a loop inside a try/catch step.

Clause-②: no
Metadata-protocol: none
