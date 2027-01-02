---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(lint)!: a form on an object that does not exist is refused when it is published, as a list view and a page are

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered form-object-unresolved-refused -->

**BREAKING** A `form` whose `object` is not a published object is refused at a live save, a publish, a rollback or restore to an earlier version, a move into a package, a package copy and an unmanaged import. The door answers `422 INVALID_METADATA` with `form-object-unknown`, or with `form-object-outside-closure` when the form is written into a package that neither holds the object nor declares the package that does. Until now the form was stored, and the error came when somebody opened it. Both rules existed and were documented, but no form write ran them.

FROM a form on a misspelled, draft-only or undeclared object TO one of: the right object name; the object published before the form or together with it; the object's package declared in the `dependencies` of the form's package. The refusal names which one applies, and says so when the object is still a draft of the same package.

- A draft of such a form still saves. A form that is already published keeps loading; its next live save or publish judges it.
- A stored form that cannot be read, and whose name an installed package still ships in its `views`, can now be saved again only in a package that holds its object, or in the shipping package's `.custom` package with `overrides`. The repair text printed for such a row names that `.custom` package, the declaration, and the step that creates the package.
- `os validate`, `os lint` and `os build` do not judge the object, because it may come from a package they do not load.
