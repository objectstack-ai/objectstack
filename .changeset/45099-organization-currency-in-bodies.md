---
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(runtime,spec): a hook, action or job body reads its organization's default currency as `ctx.currency`

Clause-②: yes
Metadata-protocol: none

A body had no way to learn the organization's default currency, so an app read it from the settings table itself and missed one set by `OS_LOCALIZATION_CURRENCY`. `ctx.currency` is now an ISO 4217 code in every hook, action and job body: the environment's `OS_LOCALIZATION_CURRENCY`, else the organization's setting, else the deployment's. It is `undefined` when nobody set one, and for a short time after the settings could not be read. It needs no capability, and the body can only read it:

```js
if (!ctx.input.currency) ctx.input.currency = ctx.currency;
```

It is resolved together with `ctx.timezone`, for the same organization. An inline hook `handler` run in process has the same key; an action `handler` registered in code does not. `HookContext` named with an object, `ActionContext` and `JobContext` declare it as an optional `string`.
