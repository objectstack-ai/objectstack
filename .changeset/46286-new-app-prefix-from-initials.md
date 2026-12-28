---
'@objectstack/types': patch
'@object-ui/react': patch
'@object-ui/app-shell': patch
---

feat(app-shell): a new app's object prefix comes from the initials of its name

Clause-②: no
Metadata-protocol: none

- **New blank app** and **New package** proposed the full pinyin or the full words of the name as the object prefix, so an app named 维保复测 had objects named `wei_bao_fu_ce_customer`. They now propose the initials: 维保复测 gives `wbfc`, Equipment Maintenance Management gives `emm`. A name of one word gives that word (CRM gives `crm`), and a number stays as written.
- When a package already holds the prefix, the next free number is added (`emm2`, `emm3`). New blank app used to refuse the create.
- The proposal has at most 13 characters. A longer prefix was accepted, but a package that has one can never be customized. A name whose initials are too short or reserved for the platform, such as a name of one character, still gets a legal prefix.
- A package ID typed by hand in New package still sets the prefix, now also within 13 characters. A prefix typed by hand is kept as typed.
- Existing apps keep their prefix. The package ID and the names of objects, fields, views and options keep the full pinyin.
- `romanizeHanByCharacter` (`@objectstack/types/slug-han`, `@object-ui/react`) spells Chinese text one character at a time, beside `romanizeHan`, which spells it by word.
