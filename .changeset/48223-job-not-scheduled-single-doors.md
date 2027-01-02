---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): saving or publishing one job whose schedule failed answers the `job-not-scheduled` advisory, in the reader's language (#48223)

A job the job service did not accept (a cron no clock can meet, an organization
that is missing) is stored and does not run. Saving or publishing that one job
answered this as `projectionApplied.success: false` alone, which Studio does not
read, so Studio said "Saved, live now". Both doors now also answer the advisory
the package-wide publish already gave, and Studio shows it as a warning instead.
The advisory carries a `userMessage`, on the package-wide publish too.

`projectionApplied` is unchanged, and so is a job that is scheduled.

Clause-②: no

Metadata-protocol: none
