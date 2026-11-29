---
'@objectstack/runtime': patch
'@objectstack/cli': patch
'@objectstack/lint': patch
---

fix(runtime,cli,lint): a sandboxed body's `ctx.api.object(X).updateById(id, patch)` writes the row

Clause-②: no
Metadata-protocol: none

An action body or hook body that called `ctx.api.object(X).updateById(id, patch)` threw `TypeError: not a function` and wrote nothing, although `HookObjectApi.updateById` and `IScopedObjectRepository.updateById` declare the member, the in-process repository serves it, and the hook-bodies guide teaches it as the way an action body persists. The QuickJS sandbox now installs `updateById` beside the other write leaves, behind the same `api.write` capability, so the call writes the record the id names and answers it. `update({ id, … })` is unchanged.

The id is judged before the host is called: anything but a non-empty string or a non-zero number (an object, an array, `null`, `undefined`, `''`, `0`) is refused with `VALIDATION_ERROR` / 400 naming the call, and nothing is written. Such ids were already refused one layer down, with messages about filters; the refusal now names the argument. To write every row a filter matches, call `update(data, { where, multi: true })`.

`objectstack build` now infers `api.write` for a lowered handler whose only write is `updateById`, so the body it produces is granted the call. The lint rule `action-body-write-capability-undeclared` now finds an ungranted `updateById` call too, and its explanation and the build's `.create()` refusal list `updateById` among the sandbox's write leaves.
