---
'@objectstack/service-datasource': patch
'@objectstack/types': patch
'@object-ui/react': patch
'@object-ui/app-shell': patch
---

fix(service-datasource): a table or column named in Chinese imports under a readable name, with its own name as the label

Clause-②: yes (widening)
Metadata-protocol: none

- **Importing an external table (`@objectstack/service-datasource`).** A column named in Chinese used to become the field `_`, then `__2`, `__3`, with labels made from those, and a table named in Chinese became the object `_`. Each is now named by its pinyin, the way Studio names a field from a Chinese label: `客户名称` → `kehu_mingcheng`, `客户ID` → `kehu_id` (it was `id`). The label is the remote name itself wherever the field name cannot carry it. A column with nothing to spell (Cyrillic, Japanese kana, bare symbols) is named by its place in the table, `column_7`, and such a table `table_` plus eight characters derived from its name; the draft's review asks for a better name. Names made only of Latin letters and digits are unchanged.
- **Importing the same table again.** An object imported earlier keeps its stored names. Importing its table again over it is refused as a change that would drop those fields (`400 EXTERNAL_IMPORT_ERROR`), and the message names the two ways on: import under a new `name`, or save the definition with `?force=true`.
- **The sync wizard (`@object-ui/app-shell`)** proposes an identifier for a table named in Chinese instead of leaving it empty.
- **New entry `@objectstack/types/slug-han`:** `slugify`, `romanizeHan`, `needsRomanizer`, `SLUG_MAX_LENGTH` and the type `PinyinFn`, the one name-to-identifier rule the server and the Console share. It has no dependency: the caller passes in `pinyin-pro`'s `pinyin`. `@object-ui/react` exports the same functions as before.
