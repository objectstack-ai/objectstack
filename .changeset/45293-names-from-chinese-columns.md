---
'@objectstack/service-datasource': patch
'@objectstack/types': patch
'@object-ui/react': patch
'@object-ui/app-shell': patch
---

fix(service-datasource): a table or column named in Chinese imports under a readable name, with its own name as the label

Clause-②: yes (widening) — a new public subpath `@objectstack/types/slug-han`; nothing is refused
Metadata-protocol: none

- **Importing an external table (`@objectstack/service-datasource`).** A column named in Chinese used to become the field `_`, then `__2`, `__3`, with labels made from those, and a table named in Chinese became the object `_`. Each is now named by its pinyin, the way Studio names a field from a Chinese label: `客户名称` → `kehu_mingcheng`, `客户ID` → `kehu_id` (it was `id`). The label is the remote name itself wherever the field name cannot carry it. A column with nothing to spell (Cyrillic, Japanese kana, bare symbols) is named by its place in the table, `column_7`, and such a table `table_` plus eight characters derived from its name; the draft's review asks for a better name. Names made only of Latin letters and digits are unchanged.
- **Importing the same table again** keeps the names an object already gives its columns, `_`, `__2` and `usd` included, and the object's own name. Every stored field keeps reading the column it read: the fields take the remote columns' names as labels, and only a column added since is named by the new rule, also when it is spelled like a stored field. A field name a caller gave with `rename` is kept the same way. A table named partly in Chinese refreshes the object it was imported as: `客户Orders`, stored as `crm_orders`, stays `crm_orders`.
- **The sync wizard (`@object-ui/app-shell`)** proposes an identifier for a table named in Chinese instead of leaving it empty. It now spells every table name by the shared `slugify`, so some Latin names are proposed differently too: `2024_orders` as `n_2024_orders` (it was `orders`), `Café` as `cafe` (it was `caf_`), `order__items` as `order_items`, and a name is cut at 64 characters. The proposal can be edited as before, and a sync already made is not touched.
- **New entry `@objectstack/types/slug-han`:** `slugify`, `romanizeHan`, `needsRomanizer`, `SLUG_MAX_LENGTH` and the type `PinyinFn`, the one name-to-identifier rule the server and the Console share. It has no dependency: the caller passes in `pinyin-pro`'s `pinyin`. `@object-ui/react` exports the same functions as before.
