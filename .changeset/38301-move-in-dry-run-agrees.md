---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol): the move-in door's dry run answers the permission-set refusal the move would meet, and a moved email template is the member you named

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator who moves loose items into a package (`POST /packages/:id/move-in`, the "Move into package" step in Studio).

- **A dry run and the move agree on a permission set.** A set whose body names another package as its owner is now refused by the dry run too, with the same `VALIDATION_ERROR` and sentence. Before, the dry run said `would_move` and the move then refused the whole selection. The same holds for a pending draft of an object that declares a `__c` field outside a customization package.
- **An email template moves by its locale.** Naming no locale moves the `en-US` one, and naming another moves that one. Before, naming any locale was refused `NOT_LOOSE`, and naming none took whichever locale was stored first: the move was refused `METADATA_CONFLICT`, or, for rows stored without a checksum, the `en-US` template was deleted and another locale was stored twice. The locales you do not select stay loose and are served as before. A template that has no `en-US` locale is now refused `NOT_LOOSE` when no locale is named; name the locale.
- **A pending draft is judged with its published version.** An item whose draft names a loose item the selection leaves behind is refused `REFERENCE_LEFT_BEHIND`, naming it. Before, only the published version was read, so the draft moved and publishing it left a reference nothing resolves. Add the named item to the selection.
- **A row stored without a checksum is no longer moved over a newer edit.** An edit that lands while the move runs answers `METADATA_CONFLICT`, as it already did for every other row, instead of being lost.
- The door now asks the store for the rows it needs, not for every stored metadata row with its body.
- The published text of `dryRun` (the `MoveIntoPackageRequestSchema` description and its reference page) now names the permission-set owner among the judges a dry run asks. The schema accepts what it accepted.
