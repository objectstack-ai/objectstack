---
'@objectstack/metadata-core': patch
---

fix(metadata-core): the artifact door replays the form move, so pre-19 package artifacts read again

Clause-②: no
Metadata-protocol: none

A package version built before protocol 19 (an `engines.protocol` range such as `^18.6.0`, or a `^19.0.0-next.*` prerelease build) that keeps its forms in `views[]` — a container's `form`, a `formViews` entry, a `viewKind: 'form'` item — was refused whole on a 19 runtime: the strict parse refuses those members (`view.form was removed in @objectstack/spec 19.0.0`, `INVALID_ARTIFACT_PACKAGE_ENTRY`), and nothing reads a form out of a `view` any more. A stored or installed package version cannot be rebuilt at rest, so it could not be read, installed or upgraded from.

`applyArtifactForwardConversions` now replays the protocol-19 form move (`view-forms-to-form-items`) and its translation companion (`translation-view-form-tails-to-forms`) inside its usual versioned window, the same way it replays any other retired conversion. Such an artifact reads as the 19 package its source would build after `os migrate meta --from 18`:

- each view-held form arrives as a `form` item under the name it was served as (`OBJECT.KEY`), with its binding lifted to `object` and its `sharing` block as written;
- an internal record form (a create or edit form in a record-form slot that declares no public link, that no `type: 'form'` action opens and that declares no `overrides`) is removed, as `os migrate meta --from 18` removes it: New and Edit lay out by the object's field groups;
- the form's translation tails under `objects.OBJECT._views.KEY` (`title`, `submitBehavior`) move to `forms['OBJECT.KEY']`.
- the translation tails of an internal record form the replay removes (its translated `title`, its `submitBehavior` thank-you panel) are removed with it, one conversion notice each; a tail whose form stays in `views[]`, or that names a form the package does not serve, is left as written and the strict parse still refuses it.

A 19 body carries no view form, so the replay changes nothing for it. A form the move leaves in place (for example one bound to another object) stays in `views[]` and is still refused by the strict parse, with its prescription. The door rewrites the artifact in memory at each read; stored metadata rows are not rewritten.

For package authors: nothing to do for a version already published. Rebuilding with a 19 toolchain (`os migrate meta --from 18`, then `os build`) still removes the conversion notice from the boot log.
