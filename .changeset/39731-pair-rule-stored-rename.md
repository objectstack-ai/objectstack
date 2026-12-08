---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/cloud-connection': patch
---

fix: the stored pass renames a customer's unsuffixed validation rule in a `.custom` object extension to `NAME__c`, and the install-local door asks the rule-name judge before any write

Clause-②: no
Metadata-protocol: none

Who sees it: a deployment whose `.custom` package's object extension stored a validation rule before the save door required the `__c` suffix on it (Studio's Validations tab on an installed object, or the metadata API).

- **Before:** such a rule kept its old name. Under a package rule's name it was left out of the object and did not run, and every later save of the extension (Studio's Fields tab included) answered `400 VALIDATION_ERROR` until someone renamed each rule by hand.
- **Now:** `os migrate meta --stored` (and `POST /api/v1/meta/migrate-stored`) lists each such rule as a rename `NAME` → `NAME__c`, and `--apply` re-saves the row through the save door, so the customer's rule runs again under its new name and the extension saves again. Only rows bound to a `.custom` package are renamed; a vendor package's rows and authored source are untouched. A rule whose new name would clash with a package rule or another rule of the extension, or whose name already ends in `__c` and is a package rule's, is listed as a TODO and left as stored. A second run renames nothing. A translation key or report that spells the old rule name is not rewritten.
- `POST /api/v1/marketplace/install-local` refuses a `.custom` package whose extension rule carries a package rule's name or no `__c` suffix with `422 VALIDATION_ERROR` before anything is written, one row per rule in `details.refusals`, as it already does for the `__c` field reservation. Before, the refusal came from the save door item by item, after the earlier items of an existing pair were written.
- A `.custom` package installed as a built artifact no longer replaces a package rule by name in the rule set a tenant's copy of that rule is compared with.
