---
'@objectstack/core': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/service-automation': patch
'@objectstack/service-settings': patch
---

perf(boot): the boot reports run after the boot, and a boot reads its default organization once

Clause-②: yes (widening)
Metadata-protocol: none

A hosted environment that went idle is rebuilt while its next visitor waits, and every database round trip of that boot is part of the wait.

- Reports that only read stored rows and log or notify what they found no longer hold the boot: the access upgrade, upgrade impact, catalog reference and metadata overlay reports, the shadowed queue, shadowed assignment rule and inert share grant reports, the SSO provider domain report, and the declared connector audit. They run one after another once the kernel is listening. Their content does not change. **What you may notice:** their log lines appear shortly after the boot, and a command that boots and exits at once may end before they are written; the next boot runs them again.
- Every check that can refuse a boot, change access, end a session or prepare data a request reads still runs before the kernel is ready.
- `@objectstack/core` gains `runAfterBoot(ctx, name, task)`, which hands such a report to the kernel's one after-boot queue, `afterBootSettled(ctx)`, which waits for that queue, and `AFTER_BOOT_SHUTDOWN_WAIT_MS`. A task that fails is logged by name at `warn`, and the next one runs.
- Between `kernel:ready` and `kernel:listening`, the security and settings plugins read the default organization once instead of once per question (`armDefaultOrganizationBootMemo`, `readOncePerBoot`). Any engine write to `sys_organization` in that window drops the answer.
