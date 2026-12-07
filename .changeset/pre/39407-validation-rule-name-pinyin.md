---
'@object-ui/app-shell': patch
---

fix(studio): admin copy reads in the admin's words — a Chinese validation message names its rule through its pinyin, type badges show names, nested flow steps show their kind, and the approval step explains its symbols

Clause-②: no
Metadata-protocol: none

- A new validation rule's API name follows its error message until the author edits the name. A message written in Chinese derived nothing, so the rule kept its minted `validation_1`, while every other Studio door that names an item from its words derives Chinese through its pinyin. The rule panel now does the same: `工时超过四十` names the rule `gongshi_chaoguo_sishi`. The pinyin dictionary loads on demand, so a Chinese message typed before it arrives renames the rule when it lands, once; a name the author typed is never replaced.
- The report, action and flow lists drew their Type column as the raw value (`summary`, `matrix`, `script`, `record_change`). The column now shows the name the type's own designer uses, in the reader's language (汇总, 矩阵, 脚本, 记录变更), with the raw value on its tooltip. Other badge columns (an HTTP method, a locale tag) are identifiers and still show as written.
- A step nested inside a loop, try/catch or parallel region showed its raw type (`SCRIPT`) where a top-level step shows its kind by name; it now shows the same name (脚本 under a Chinese console).
- In a Chinese console, the approval step's approver help now says in words what `current.…`, `trigger.…` and `vars.…` refer to in an expression approver, and what `$root` and `$parent` mean for the approver's organization.
