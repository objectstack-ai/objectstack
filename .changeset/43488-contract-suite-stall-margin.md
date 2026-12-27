---
'@objectstack/service-cluster': patch
---

fix(service-cluster): the contract suites of `@objectstack/service-cluster/testing` no longer fail when the test process stalls

Clause-②: no
Metadata-protocol: none

The timed cases of `runLockContract`, `runLeaseContract` and `runKVContract` took leases of 30 to 200 ms, so a stall of about that length let a lease expire before the case read it, and a correct driver was reported broken. Each of these cases now takes a lease that outlives a stall just under 400 ms. What they check is the same, and the exports and their signatures are unchanged.

For a driver package that runs these suites: the timed cases take about 2.7 seconds longer in total.
