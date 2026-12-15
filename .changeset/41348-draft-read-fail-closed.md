---
'@object-ui/app-shell': patch
---

fix(app-shell): a failed draft read no longer lets the metadata editor or the permission matrix save over a pending draft

Clause-②: no
Metadata-protocol: none

When the read of an item's pending draft failed (a network fault, a 5xx), the metadata item page and the permission matrix's package door could still take that failure for "no draft" and send the next save with no version pin, landing it over another administrator's pending draft without a word. A failed read now stands for "no draft" only where the layered read at the same package says no draft is pending (`draft: null`); the save is then pinned to "no draft row" (`If-None-Match: *`), so a draft that lands in between is refused, not overwritten. Every other failed read installs nothing and shows the load's failure with the server's sentence:

- **Metadata item page, load.** The layers serving a pending draft, or read at another package than the draft (`?package=all`), no longer open an editable buffer.
- **Metadata item page, after a Save and after a Publish.** A failed re-read beside a pending draft closes the editor onto the failure instead of reopening it unpinned.
- **Permission matrix, package door.** The load's failed draft read beside a pending draft opens no matrix, so the autosave sends nothing; the strip is worded as a load failure, not as a draft withheld from the author.

A draft read that answers is pinned exactly as before.
