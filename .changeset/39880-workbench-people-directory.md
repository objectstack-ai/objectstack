---
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(workbench): a people directory, to find a colleague and act on them

Clause-②: yes (widening) — widened face: the console component `workbench:people`, and the `workbench.people` keys in `@object-ui/i18n` (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none

The workbench gains a **People** menu entry. It lists the organization's colleagues with their department, manager and email address; a search matches a name, a department or an address, and a department filter lists a department's people with those of every department under it. A person opens as a card beside the list, with their manager and direct reports, and from the card you assign them a task on the platform's own task form or write them an email. Search, sort and paging run on the server.

Disabled accounts, AI service accounts and external users are not listed, and an external user is not offered the entry. The page asks for no phone number, and shows a dash for a field the reader's permissions withhold. No permission set changes.

A workbench app an administrator has overridden keeps its own menu: add the entry there by hand (`type: component`, `componentRef: workbench:people`).
