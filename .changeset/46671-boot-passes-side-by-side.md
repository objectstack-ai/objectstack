---
'@objectstack/core': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-email': patch
---

perf(core): boot checks that do not need each other's answer run side by side, so a rebuilt server serves sooner

Clause-②: yes (widening)
Metadata-protocol: none

A server whose database is a network round trip away spent much of its start on checks that waited for one another without needing to. The sign-in report, the access left by deleted SSO providers, the SCIM and AI service account passes, the start date of the API-key policy, the approval index, slots and labels, and the package name of stored email templates now run beside the rest of the boot. All of them have still ended before the server listens. On a hosted environment without an app the start waits about 0.35 s less at 13 ms a round trip.

New at the entry of `@objectstack/core`: `runBesideBoot(ctx, phase, name, task)`. A plugin calls it from its own `kernel:ready` or `kernel:bootstrapped` handler for work that no later handler of that phase reads and that never refuses the boot. The phase ends only when the work has ended. `runAfterBoot` stays the place for work that no request waits for.

A test double of the plugin context that copies its list of handlers before it runs them does not wait for such work: append to the list in place, as the kernel does.
