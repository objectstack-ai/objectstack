---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --from 18 --write` writes a moved form as a `form` item, or leaves it in its view; it no longer deletes it from the source and writes it nowhere

Clause-②: no
Metadata-protocol: none

Who sees it: a developer upgrading a project with view forms (`form`, `formViews.KEY`, `viewKind: 'form'` items) to protocol 19 with `os migrate meta --from 18 --write`.

- **A moved form is written, with its view block taken out only then.** Before, `--write` listed each form move to `forms[name=OBJECT.KEY]` as written, deleted the block from the view file and wrote no `form` item, so the form (a public intake form included) was gone, the re-run said "no mechanical change remains" and `os validate` could pass. Now the form is written into the stack's `forms:` list with the body the chain converted, and the write report names that line beside the view site (`forms[name=OBJECT.KEY] ← views[i].formViews.KEY`; `--json` adds `movedTo` to the written site).
- **A form's translation tails move the same way.** A `_views.KEY.title` or `submitBehavior` tail moves into the bundle's `forms['OBJECT.KEY']` in the same file, instead of being deleted.
- **Where the destination cannot be written, nothing of the move is.** When the stack's `forms` is built by a call (`forms: exportsOf(forms)`) or another value `--write` cannot edit, the view block stays where it is, the move is listed under "left for you to apply by hand" with the reason, and the run exits 1. Move such a form into your `forms` barrel by hand as a `form` item named `OBJECT.KEY`, then run the command again.
- An internal record form (a record-form slot, no public link, no action that opens it) is still deleted, as before.

If you already ran `--write` on 19.0.0-next.4 or earlier: restore the deleted `form` / `formViews` blocks from version control (or from a `--out` snapshot taken before the write) and run `os migrate meta --from 18 --write` again.
