---
'@objectstack/spec': patch
'@objectstack/cli': patch
---

fix(spec, cli): `os migrate meta` across protocol 19 lists a deleted record form's `forms` translation entry and names every comment `--write` drops

Clause-②: no
Metadata-protocol: none

Three gaps in what `os migrate meta --from 18` tells you about the protocol-19 form move (ADR-0159), closed:

- **A dead `forms['OBJECT.KEY']` entry is listed.** When the move deletes an internal record form, a translation bundle entry keyed by that form's name under the `forms` family (`forms['crm_lead.form']`) is now listed among the sites the move left for you, beside the `objects.OBJECT._sections` tails it already listed. The translator reads that entry for a form of that name alone, so once no form of your stack holds the name, nothing reads it. It is left in place: delete it unless a form of another package carries the name. An entry whose name a `forms[]` item, or a form left in `views[]`, still holds is not listed.
- **No `_sections` tail is listed by mistake when one object is reached twice.** A section a record page declares through an object it references twice, once deep in the page and once near its root, is now read; before, the deeper reference hid it and its `_sections` tail could be listed as unread.
- **`--write` names the comments it drops.** The move writes a moved form from its converted value, which carries no comment, and a removed block takes its lines with it, so the comments inside an old view block did not survive the rewrite. The command now lists, after the write, each written site whose comments it dropped, with each comment and its line, so you can copy back the ones that still apply. `--json` carries the same list as `write.droppedComments`, present only when a comment was dropped. Nothing is written differently.

Nothing to migrate.
