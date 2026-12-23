---
'@objectstack/service-automation': patch
---

fix(service-automation): a boot no longer sends one database read per scheduled run of the last 30 days

Clause-②: no
Metadata-protocol: none

At boot the automation service checks that every `sys_flow_dispatch` key inside the 30-day retention has its copy under the key that names the flow's package. It asked for each copy with a read of its own, on every boot, and each scheduled run leaves a key to check, so an environment with hourly flows waited for hundreds of reads before it answered. The copies are now looked up in one read per page of 500 keys. Which keys are copied, kept and claimed is unchanged.

On a remote database with 20 ms per request and 800 scheduled runs, rebuilding a small hosted environment goes from 21.5 s to 4.4 s.
