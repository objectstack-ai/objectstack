---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(marketplace): a marketplace install loads seed-file rows, says what its sample data run wrote, and lists what did not load

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator installing a marketplace package with sample data into this runtime (Setup → Marketplace).

- **Seed files load on install.** The install's own sample-data load stores a `seedFile(...)` value through the runtime's `field-files` service, as the boot seed does. It used to refuse every such row ("this load has no file service to store it with") on a server that runs the storage service, and every link to that row stayed empty. A runtime without the storage service still refuses the row, by name.
- **The install result says what the run did.** "This install loaded N sample records" now counts the records this install wrote. Records it did not write, because they were already there or were deleted after an earlier load, are counted in their own sentence. A reinstall that writes nothing no longer says it loaded anything.
- **Failures are shown.** The result counts the sample records and the links between them that did not load, and lists each one under a Details disclosure, from the install answer's own report. A run that wrote nothing and failed now shows its failures instead of nothing.
- **Reinstall sentence corrected.** It said a reinstall loads the sample data again, including what you cleared. It does not: a reinstall leaves deleted and cleared sample records out, and Re-seed sample data brings them back. The sentence now says so.
- **Install confirm count.** The count of sample records reads the datasets of every package in a multi-package artifact. It used to show 0 for such a package. When the datasets are per language, the confirm says the count depends on the language the install uses instead of showing a number.
