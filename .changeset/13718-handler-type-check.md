---
'@objectstack/cli': patch
---

feat(cli): `os build` and `os validate` check the types of a `handler` function from `logic/`

Clause-②: no
Metadata-protocol: none

A hook, an action or a job that names a function of `src/logic/` in `handler`, with `capabilities` beside it, now has the types of that code checked when it is built:

- **The files in the bundle** are judged with the app's own `tsconfig.json`, so the build says what `tsc` says about them. An error stops the build with the file and the line. Other files of the app are not judged.
- **The function against its slot**: a function that expects another object or event, a hook function in an action, or a member of `ctx` that the definition does not have is refused.
- **Object and field names** are checked when the app holds the file that `os generate types` writes. When it does not, the build says so in one line and goes on.

An app without such a function pays nothing. An inline function and a string `handler` are not checked either.

`os serve` from source now refuses a function whose bundled `body` the schema refuses, for example one that throws a refusal code the action does not declare. `os build` refused it already.
