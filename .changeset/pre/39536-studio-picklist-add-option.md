---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): a shared picklist's page offers Add option, which adds a customer's value to an installed package's list through the customization package; the picklist page and the field inspector say so

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator of an installed app (HotCRM's lead source, say) who needs one more value in a list the vendor's package owns.

- **Add option on the picklist page.** Under Extensions, Add option asks a label and a value. The value must end in `__c`: the form says so as soon as a value is typed and sends nothing until it does; the label is free text. The value is saved as the `picklist_extension` item of the owning package's paired `.custom` package (created on first use), keeping the values that package already added, and published at once, so every field bound to the list offers it. A refusal the server sends (a value the list already carries, a caller who may not customize) is shown as it was sent, and a refused publish leaves no draft behind. No Add option on a list with no owning package, or while the customization door is walled off for the caller.
- **The customer's own values are listed.** The Extensions section shows the values stored in the customization package beside the ones other packages declare.
- **Both notices point at it.** The picklist page's read-only line and the field inspector's note on a picklist-bound field now say to use Add option under the list's Extensions, that the value is saved in the customization package, and that it ends in `__c`, instead of sending the reader to a package they cannot edit.
- `@object-ui/i18n` `studio` namespace (en, zh): new `engine.picklistPreview.add*`, `engine.picklistPreview.readOnlyAddBelow` and `engine.picklistPreview.addedByPair` keys; `designer.field.picklistBound`, `designer.field.picklistOwnValues` and `engine.picklistPreview.extensionsHint` reworded.
