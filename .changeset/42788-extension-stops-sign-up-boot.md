---
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

feat(objectql)!: a server that starts with an extension that would stop people from signing up ignores the setting, and says so on every start

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered object-extension-stops-sign-up-refused) the entry already tells the author what to change in the extension; this change makes a server that starts with one leave the setting out, and adds that sentence to the entry -->

**BREAKING** for `objectExtensions` of the objects the sign-in library writes (`managedBy: 'better-auth'`: `sys_user`, `sys_account`, `sys_session`, `sys_member` and the rest). `os validate`, `os build` and install refuse such an extension; a server can still start with one that was built or installed earlier. It used to start clean, and then nobody could sign up or be created. Now it always starts, without the settings that would stop every sign-up, and an `error` line on every start names the package, the object, the setting and the fix, until the package is fixed.

- **The field has no column in the database yet:** the field is not loaded, and neither are the rules, indexes and placements that read it. Where a `beforeInsert` hook runs for the object, the field is loaded without the setting, because the hook may write it.
- **The field has a column:** the field, its stored data and its pages stay. Only the setting is ignored: `required`, `requiredWhen`, `storage.notNull`, or a default the field itself refuses. A `unique` field with a fixed default keeps `unique` and loses the default, so new rows are empty and never collide. If it is also `storage.notNull`, it cannot be empty, so it keeps the default and loses `unique`.
- **A unique index over the object's own fields, and a validation rule that refuses every new row:** only the index or the rule is ignored. Rules are found by trying the row the library writes, on the object with every package merged in, so two packages that stop sign-ups only together are found too.
- **A validation rule that may refuse only some people:** kept, with a warning. That is any rule that refuses the tried row and reads one of the object's own fields, a record a field points to, the signed-in user, the time, or an added field while a `beforeInsert` hook of any package runs for the object, such as one that lets only a company's addresses sign up. If such a rule stops everyone, the warning is what tells you.
- **A demand for a value that may stop only some people:** kept, with a warning. That is a `requiredWhen`, a `required` with a `visibleWhen`, or a demanded field's default that reads something that differs from one sign-up to the next, such as `email`. A `storage.notNull` beside it is judged by itself.
- **One of the object's own fields declared again:** served as declared, as before, unless that stops every sign-up. Then only its display properties apply. A narrower limit, such as a shorter `maxLength`, may stop only some people, so it is kept, with a warning.

What to do: fix the setting the line names, as `os validate` says. Two leftovers of an earlier version are not cleared for you, and the line names them: a `NOT NULL` column (`os migrate plan`, then `os migrate apply`) and a unique index over the object's own fields, or on a field that is `unique` and `storage.notNull` (drop it by hand).

A field that a `beforeInsert` hook fills, declared or registered in code, is served as written, with a warning. Extensions of every other object are unchanged.
