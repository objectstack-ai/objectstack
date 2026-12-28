---
'@objectstack/skills': patch
---

docs(skills): the skills teach a named import mapping, `os run`, the `repeated-code` suggestion, `memoryMb` beside a `handler`, a write that meets a locked record, a list filter that compares two fields, and two settings of a print page's blocks

Clause-②: no
Metadata-protocol: none

An agent that builds an app from the skills alone did not know these, because each was documented only on the docs site:

- **`objectstack-data`, record hooks.** `os run hook NAME --record … --input …` (an action or a job too) runs one of them once from the source, on a new in-memory database with the seed data, and the reference warns that `--record` alone deletes the record. `os lint` names equal lines of function bodies that stand in two places (`repeated-code`, a suggestion), and the way out is a function in `logic/`. `memoryMb` may stand beside a `handler` from `logic/`: the reference said that it may not, which was true until the platform accepted it. A write that waits for a record another transaction holds throws `LOCK_CONFLICT` shortly before the run's wall-clock limit and is not carried out later; a hook lets that error end it, because once it is caught PostgreSQL refuses the rest of the request and MySQL stores the request without that write.
- **`objectstack-data`, import files.** A new section teaches a named import mapping (`defineMapping`, applied by `mappingName`), which no skill taught: `children` brings a document with its lines from one file, `absentLines: 'delete'` lets the file's lines replace the stored ones of each document that has lines in it, and `blankKeyFields` names the key field a row may leave blank, so that an upsert no longer creates such a row again at every import.
- **`objectstack-ui`, list views.** A filter rule compares two stored fields of the record, `value: { $field: 'on_order' }`: which operators, which fields, and that nothing is converted between currencies or units.
- **`objectstack-ui`, actions.** An action `body` reads the organization's time zone as `ctx.timezone`; `${ctx.timezone}` in a `target` is still refused.
- **`objectstack-ui`, print pages.** `imageSize: 'large'` on a `record:details` section prints every picture whole, and `hideEmpty: true` beside `readonly: true` on a `record:line_items` leaves out a table that has no line, its title included.

Each file but one pays for its new text by deleting text that another place of the skills says. The seed reference grows by 261 tokens for the new section, after two cuts. Nine eval cases cover the new text, and one existing case accepts three more wordings of a right answer.
