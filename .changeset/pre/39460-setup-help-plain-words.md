---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-approvals': patch
---

fix(spec,approvals): approval and permission-set help say what the form does, in plain words; the approval index objects ship translation bundles

Clause-②: no
Metadata-protocol: none

- The permission-set form's API-name help no longer says a Chinese label fills nothing: the create form keeps Latin letters and digits and spells Chinese in pinyin, and only a label with neither (Japanese kana, for example) leaves the name to be typed.
- The approval step's Value and Organization help explain what an expression can read (the record now, the record as submitted, flow variables and earlier results) and what the top and parent organization choices mean, with `current.*`, `trigger.*`, `vars.*`, `$root` and `$parent` kept only as examples.
- `sys_approval_approver` and `sys_approval_token` are now in the approvals plugin's translation extract, so their labels have a bundle entry in every locale instead of none.
