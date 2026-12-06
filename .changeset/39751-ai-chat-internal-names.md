---
'@object-ui/i18n': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(ai-chat): authoring step titles, the page chip and answer-source filters no longer show internal names

Clause-②: no
Metadata-protocol: none

Who sees it: anyone using the in-app assistant, most visibly in a non-English console.

- **Step titles.** The seven tools of an in-app build turn (`start_app_building`, `read_skill`, `list_metadata_items`, `get_metadata_item`, `list_drafts`, `save_metadata_draft`, `delete_metadata_draft`) now have a step title in every shipped language pack. Before, they read as English title-case (`Save metadata draft`) beside localized steps. The label-coverage test now also reads the light authoring door's tool list, so a tool the door gains fails it until every pack titles it.
- **Page chip.** On a dashboard, report or page the chip reads the label that page's menu entry shows ("Viewing: System overview"), as an object page already did. While a label is still loading the chip shows nothing; it never prints the internal `type · name` pair, which stays on the chip's tooltip.
- **Answer source.** A filter on a reference field (a lookup, a master-detail or a user field) in "How this was computed" names the record it compares with ("account Equals Acme Corp") instead of its id. The names are read as the viewer, one read per referenced object; the id stays on the name's tooltip, and a record the viewer cannot read keeps its id.
