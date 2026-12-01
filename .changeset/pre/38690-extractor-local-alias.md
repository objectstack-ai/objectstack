---
'@objectstack/cli': patch
---

fix(cli): a lowered hook or action handler is granted the member capability it calls through a body-local alias of `ctx.log`, `ctx.crypto`, `ctx.email`, `ctx.activity` or `ctx.title`

Clause-②: no
Metadata-protocol: none

`os build` lowers an inline hook `handler` or action `target` function to a `js` body and infers the body's `capabilities` from the calls in its source. The member calls were inferred only when spelled off `ctx` itself (`ctx.log.info(…)`), so a handler that first took the member into a local was lowered without the token and refused by the sandbox at the call on every run, while `os validate` read the same body as granted. Now the extractor reads the same two alias shapes the publish check reads:

- a local bound once to the member: `const l = ctx.log; l.info(…)`;
- a plain destructure off `ctx`: `const { log } = ctx`, `const { log: l } = ctx`.

Through either, a call of `info`/`warn`/`error`/`debug` infers `log`, `randomUUID()` infers `crypto.uuid`, `send(…)` infers `email.send`, `append(…)` infers `activity.append`, and on a hook a `title(FIELD)` call with an argument infers `api.read`. A field read that is not a call, a local reassigned after its declaration, and a destructure with a default infer nothing. The `ExtractedBody.capabilities` union published from `@objectstack/cli/hook-body` is unchanged.

As with `ctx.email.send(…)` spelled directly, a hook handler that calls `send(…)` through such an alias now carries `email.send` and is refused by the hook's parse at build time (a hook body is never granted mail), instead of shipping and failing at the call. Send mail on a record change from an action, a job or a flow.
