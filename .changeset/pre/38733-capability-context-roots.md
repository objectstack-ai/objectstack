---
'@objectstack/lint': minor
'@objectstack/cli': patch
---

fix(cli,lint)!: a gated call reached through a local bound once to `ctx`, or through a hook handler's renamed context parameter, is inferred by the build and judged at publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered hook-and-action-bodies-calling-an-ungranted-gate-refused) that entry already names any hook or action body source that calls a gated member without its token, through any receiver, with the declare-the-token remedy; this change widens which receivers the rule reads, not what it refuses -->

**BREAKING** for the publish of a hook or action body that reaches a sandbox-gated member through a local bound once to `ctx` (`const c = ctx`), or, on a hook body the build lowered from a handler whose parameter is not named `ctx`, through that parameter, without the member's token in `body.capabilities`. `hook-body-capability-undeclared`, `action-body-capability-undeclared` and `action-body-write-capability-undeclared` read a gated call through receivers rooted at `ctx` alone, so `const c = ctx; c.log.info(…)`, `const c = ctx; const l = c.log; l.info(…)` and `const c = ctx; const { log } = c; log.info(…)` published clean, and the sandbox refused the call with `403 INSUFFICIENT_PRIVILEGES` every time the body reached it. Each receiver shape (`ROOT.MEMBER`, a local bound once to it, a destructure off `ROOT`, a handle bound once to `ROOT.api.object(…)`) is now read off each context root: `ctx`, and a local bound once to it and never assigned again. The body declares the token, or drops the call.

`os build` infers the grant through the same roots, plus a hook handler's renamed parameter (`async (c) => …`, which it rebinds as `var c = ctx;`) and a local bound once to that parameter. Before this release `async (c) => { const l = c.log; l.info('x') }`, `async (c) => { const { log } = c; log.info('x') }` and `async (ctx) => { const c = ctx; const l = c.log; l.info('x') }` lowered with no `log` token and failed at the call; they now lower with it. A context root that is assigned again roots no alias. A hook handler that calls `send(…)` on an alias of `c.email` is refused by the hook parse at build, as `ctx.email.send(…)` already was. Measured over the first-party example and connector apps, loaded, normalized and lowered: every lowered body's grant byte-identical, and no body newly refused.

## FROM → TO

- An action body written by hand. FROM: `body: { language: 'js', source: "const c = ctx; c.log.info('x')", capabilities: [] }` published clean and threw at every run. TO: refused with `action-body-capability-undeclared` naming `log`; declare `capabilities: ['log']`.
- An inline hook handler with a renamed context parameter. FROM: `handler: async (c) => { const l = c.log; l.info('x'); }` lowered to `capabilities: []` and failed at the call. TO: it lowers to `capabilities: ['log']` and runs.
