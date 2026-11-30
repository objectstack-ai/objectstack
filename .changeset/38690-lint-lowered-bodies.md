---
'@objectstack/lint': patch
'@objectstack/spec': patch
---

feat(lint)!: a hook or action body the build lowered from an inline handler or `target` function is judged for every capability it calls, like an authored body

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered lowered-hook-and-action-bodies-capabilities-judged -->

**BREAKING** for the publish of a hook or action whose body `os build` / `os verify` lowered from an inline `handler` or `target` function, when that body calls a member the QuickJS sandbox gates without the member's token in `body.capabilities`. `hook-body-capability-undeclared` did not judge a lowered hook body, and `action-body-capability-undeclared` did not judge a lowered action body (its writes were judged, under `action-body-write-capability-undeclared`). Both judge it now, at the runtime publish doors and in `os validate` / `lint` / `compile` / `build`, with the token named. Such a body never worked: the sandbox refused the call with `403 INSUFFICIENT_PRIVILEGES` every time the body reached it.

A handler or `target` function the build lowers is not refused by its own build: the build infers the grant from every gated call the rule reads, through `ctx.MEMBER`, a local bound once to it, a destructure off `ctx`, and a handle bound once to `ctx.api.object(…)`. The exposure is a lowered body that lost its token after the build (a hand-edited artifact) or a call in a shape neither the build nor the rule reads differently. Measured over the first-party example and connector apps, loaded, normalized and lowered as `os validate` does: no body newly refused.

## FROM → TO

- A build artifact's lowered hook. FROM: `hooks: [{ …, handler: 'my_hook_fn', body: { language: 'js', source: "const l = ctx.log; l.info('x')", capabilities: [] } }]` published clean and threw at every run. TO: refused with `hook-body-capability-undeclared` naming `log`; rebuild the artifact (the build grants `log`), or declare `capabilities: ['log']`.
- A build artifact's lowered action. FROM: `actions: [{ …, target: 'my_action_fn', body: { language: 'js', source: 'await ctx.api.transaction(async () => { … })', capabilities: ['api.write'] } }]` published clean and threw at every run. TO: refused with `action-body-capability-undeclared` naming `api.transaction`; rebuild it, or declare `capabilities: ['api.write', 'api.transaction']`.

`os explain hook-body-capability-undeclared` and `os explain action-body-capability-undeclared` no longer say a lowered body is exempt. `@objectstack/lint` now exports `SANDBOX_CAPABILITY_GATES` and its `SandboxCapabilityGate` type, the sandbox's gate census the rule judges by. `@objectstack/spec` adds only the upgrade-guide entry `lowered-hook-and-action-bodies-capabilities-judged`.
