---
'@objectstack/runtime': patch
'@objectstack/cli': patch
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(runtime,cli,lint,spec)!: a sandboxed body's `ctx.api.object(X).updateById(id, patch)` writes the row

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered publish-refuses-seeds-and-actions-that-save-and-do-not-work, hook-action-body-system-identity-assignment-write-refused) both refusals this change extends were registered when they landed; `updateById` is one more write call each already judges by its kind: an action body's `ctx.api` write without `api.write`, and an elevated body's write to an identity-assignment object. No id is added and no key is added, removed or re-shaped. -->

**BREAKING** for two authoring doors, which now refuse at save and in `os validate` a body that calls `updateById` where they already refused the same write spelled any other way:

| FROM | TO |
|:--|:--|
| a `type: 'script'` action whose body calls `ctx.api.object(X).updateById(…)` without `api.write` in `body.capabilities`: saved, then threw at every run | refused as `action-body-write-capability-undeclared`; declare `api.write` in the action's `body.capabilities` |
| a `runAs: 'system'` hook, or a `type: 'script'` action, whose body calls `ctx.api.object('sys_user_position' \| 'sys_user_permission_set' \| 'sys_invitation' \| 'sys_member').updateById(…)`: saved, then threw `TypeError: not a function` at every run | refused at `body.source` with the existing prescription (a `runAs: 'user'` hook or flow, or the organization endpoints) |

Neither body ever worked: before this change both threw `TypeError: not a function`, because the sandbox did not install `updateById`. Now that the call is installed, the first is refused for its missing `api.write` (INSUFFICIENT_PRIVILEGES) and the second by the run-time security middleware, and both are also refused at save. Stored metadata is not rewritten or refused at boot; the next save of such a body is refused with the fix named.

An action body or hook body that called `ctx.api.object(X).updateById(id, patch)` threw `TypeError: not a function` and wrote nothing, although `HookObjectApi.updateById` and `IScopedObjectRepository.updateById` declare the member, the in-process repository serves it, and the hook-bodies guide teaches it as the way an action body persists. The QuickJS sandbox now installs `updateById` beside the other write leaves, behind the same `api.write` capability, so the call writes the record the id names and answers it. `update({ id, … })` is unchanged.

The id is judged before the host is called: anything but a non-empty string or a non-zero number (an object, an array, `null`, `undefined`, `''`, `0`) is refused with `VALIDATION_ERROR` / 400 naming the call, and nothing is written. Such ids were already refused one layer down, with messages about filters; the refusal now names the argument. To write every row a filter matches, call `update(data, { where, multi: true })`.

`objectstack build` now infers `api.write` for a lowered handler whose only write is `updateById`, so the body it produces is granted the call. The explanation of `action-body-write-capability-undeclared` and the build's `.create()` refusal list `updateById` among the sandbox's write leaves.
