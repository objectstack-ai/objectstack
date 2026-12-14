---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(plugin-chatbot): a live, permission-checked result table in a chat answer

Clause-②: yes (widening)
Metadata-protocol: none

An assistant answer can now carry a `data-table` stream part beside `data-chart`. The part carries the query and never its rows: `{ object, filter?, sort?, columns, total, askedAt }`, where `filter` is the list link's Filter panel envelope (`{ logic, conditions }`), `columns` names 1 to `CHAT_TABLE_MAX_COLUMNS` (6) fields, `total` is the match count when the answer was produced and `askedAt` is that time. The chat draws it with the platform grid (`ObjectGrid` from `@object-ui/plugin-grid`, now a dependency of `@object-ui/plugin-chatbot`), ten rows a page, reading every page through the host's data source as the person viewing the chat. A viewer who may not read the object sees the platform's refusal in the table and no rows. The table's header shows when its rows were read and a "View all N records" link that opens the filtered list through the chat's `onOpenList`.

The part is closed at every level: a part with a key the contract does not name (rows among them), a `filter` envelope with any key but `logic` and `conditions`, a condition with any key but `field`, `operator` and `value` (its `field` in the field-name grammar, its `value` a scalar or a list of strings and numbers), more columns than the cap, or no valid ask time is dropped whole, with a dev-mode console warning naming why. A table whose read was refused hides its "View all" link, and its read time carries an accessible name (the new `chatbot.tableReadAt` string in every `@object-ui/i18n` locale). It is kept, as the query alone, by every rebuild that keeps the chart part: the `/ai` page's history rebuild, the browser message cache and the `useObjectChat` store rebuild, so a reloaded conversation draws the table again and it reads its rows afresh.

New exports of `@object-ui/plugin-chatbot`: `extractTables`, `TABLE_PART_TYPE` and `CHAT_TABLE_MAX_COLUMNS` from the package root and from `@object-ui/plugin-chatbot/core`, the `ChatTable` type from the package root, `tables` on `ChatbotEnhancedMessage` and on `StoredAnswerData`, and `tables: 'data-table'` in `STORED_ANSWER_DATA_PARTS`. Type changes an importer can see: the `StoredAnswerPart` union (package root and `/core`) gains a `data-table` member, so an exhaustive `switch` over it stops compiling until it handles that member; `SeamChatMessage` accepts `tables`; and the return of `storedAnswerData()` carries `tables`.
