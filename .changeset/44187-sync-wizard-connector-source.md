---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): sync records from a connected web service, not only from a database

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — a screen over items the skills already teach

**New object → Sync external data** now lists the web services this package can use beside the connected databases: each `rest` or `openapi` connector that the package, or one it depends on, declares and that is ready. A developer connects a service once; after that a person with `manage_metadata` and `setup.write` can add customers, products or invoices from it without code.

- **It is tested before anything is made.** The person gives an address (or picks a read operation of a described service) and presses **Test read**. The wizard shows what came back: how many records, whether every page can be read, or in words why not. It goes on only when the test shows a way to every page, or when the person says that the service does not page and tests again.
- **It proposes the rest.** The key is chosen among the fields that differ in every record of the page, and each field is shown with an example value. A field that cannot be copied, such as a group or a list, is listed with the reason.
- **All records or only the changed ones.** Each run reads everything, unless a second test shows that the service keeps to a "changed since" parameter. Where only changed records are read and nothing in them says that one was deleted, the wizard says that deletions are not seen. A field by which the service flags a deleted record is used on either kind of read.
- **The Sync tab** names the service and the address a run reads from, and explains the reasons a run of a web service fails with. It also says when a run could not tell whether the service had more records.
- **Labels no longer clash.** A source column or field that reads like one of the platform's own, such as `created_at`, is proposed as "Created At (source)". Before, a database table with such a column was refused when the sync was created.
- **Not in this version:** connecting a new service in Studio, a field inside a group, and a next page that is named by a link.
