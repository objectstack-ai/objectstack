---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(sync): the platform says when two sync jobs write the same records (ADR-0153 D3)

Clause-②: yes (widening)
Metadata-protocol: none

Two pull jobs whose mappings fill one object by the same `upsertKey` write the same records. That is allowed, and while both run it is harmless: no record is doubled. When one of them stops, or its records are purged, records the other also uses can stay out of date or go missing. A duplicated package makes such a pair when its mapping fills an object outside the package and its job, which arrives switched off, is switched on. Until now nothing said so.

Nothing is refused that was accepted before. What is new:

- **Saving or publishing a job or a mapping** that makes such a pair answers a finding in `advisories`: `sync-records-shared`, or `sync-records-overwritten` (a warning) where the two sources are not set up alike and each run overwrites the other's values. Switching one of the two off, or pointing it elsewhere, answers `sync-records-left-shared`. Studio shows the sentence in the reader's language, with the name of the other job and its package. A save that changes none of this says nothing.
- **Duplicating a package**: the `job_switched_off` note carries `sharedObject` (name and label) when the copied job would write the original's records, and Studio's dialog says so and how to keep the copy's data apart.
- **Uninstalling a package**: `DELETE /packages/:id` answers `advisories` with `sync-records-left-shared` for each job whose records a job outside the package still writes. Studio and Setup show it with the message that the package was deleted.
- **Purging a mapping's rows**: `POST /automation/_sync-purge` answers `sharedWith`, the enabled jobs that write the same records through another mapping, and its message says how to bring their records back. The message also no longer says that "the next pull" reads from the start without saying whose: it is the next pull of the purged mapping.

Two jobs on one mapping, and two jobs that name different organizations, are no such pair. Deleting a single job or a mapping, changing a connector, a rollback, enabling, disabling or installing a package, and uninstalling one that was installed from a file or the marketplace say nothing. Nor does a pair that ends because an `upsertKey` or a job's organization changed.

New exports: `pullJobTargets`, `writesSameRecords`, `declaringPackageOf` and the types `PullJobTarget` and `ResolvedPullMapping` from `@objectstack/core`, and the type `SyncPurgeSharingJob` from `@objectstack/spec/contracts`. Every new response member is left out when there is nothing to say.
