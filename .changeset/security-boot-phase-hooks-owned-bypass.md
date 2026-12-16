---
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
---

fix(plugin-security)!: the security plugin boots only on a kernel that dispatches its boot-phase hooks; an author bypassObjects entry keeps an owned object row-scoped

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no skill under `skills/` teaches `bootPhaseHooks` or `bypassObjects`; the two option docblocks and the floor module header state the rules in this change

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, accepted value or stored row changes; what narrows is which host compositions boot (an ObjectKernel option and a SharingServicePlugin option, both host code) and which objects an author bypass entry reaches -->

**BREAKING** for a host that composes `SecurityPlugin` on a kernel built with `bootPhaseHooks: false`, or that passes `SharingServicePlugin` a `bypassObjects` entry naming an object that has an owner. No switch restores the old behaviour.

- **A kernel that composes SecurityPlugin boots only if it dispatches its boot-phase hooks.** `SecurityPlugin.init()` refuses with `SecurityWithoutBootPhaseHooksError` (exported) on a kernel whose `dispatchesBootPhaseHooks()` does not answer `true`, so that boot fails whatever the kernel's other options are (`rollbackOnFailure: false` included). The record-sharing service installs in those hooks and the sharing floor is judged there. Every kernel the platform ships answers from its own configuration; `ObjectKernel` answers `false` only for `bootPhaseHooks: false`.
- **An author `bypassObjects` entry bypasses record sharing only for an object with no owner.** An entry passed to `SharingServicePlugin` (or `SharingService`) bypasses an object whose registered schema resolves and has no `owner_id` field. On an object that has one, whatever its sharing model (private or not), the entry removes no row scoping: the read filter, the external and guest floors and the by-id write gate answer as if it were absent. This is judged on every call against the schema registered at that moment, so an object registered after the boot is judged like one registered before it; a disregarded entry is said once per object at `warn`. An entry naming an object whose schema does not resolve bypasses nothing.
- **Refused at boot.** A kernel whose author entries name an owned object registered by `kernel:bootstrapped` is refused with `OwnedObjectBypassError` (exported), naming the objects.
- **Unchanged.** The platform's own bypass entries (`DEFAULT_BYPASS_OBJECTS`, now exported) bypass as before, also when an author entry repeats one. An author entry naming an object with no owner bypasses as before.

Migration — FROM: `new ObjectKernel({ bootPhaseHooks: false })` composing `SecurityPlugin`. TO: the same kernel without `bootPhaseHooks: false`. Fix: remove that option, or do not compose `SecurityPlugin` on that kernel.

Migration — FROM: `new SharingServicePlugin({ bypassObjects: ['an_owned_object'] })`. TO: `new SharingServicePlugin()` (or the list without that entry). Fix: remove the entry; to change who reads that object's rows, use its sharing model, sharing rules or record shares.
