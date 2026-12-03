---
'@objectstack/cli': patch
---

fix(cli): an inline action target whose parameters are not named `(input, ctx)` is lowered with them bound

Clause-②: no
Metadata-protocol: none

`os build` lowers an inline action `target` to a body that the runtime runs as `(async (input, ctx) => { … })`. A target that named its parameters anything else shipped those names unbound: `target: async (input, c) => { c.log.info('x') }` lowered to `c.log.info('x')` with no `log` capability, and every call of the action failed with `ReferenceError: 'c' is not defined` (`500` over REST). A renamed or destructured first parameter (`async (args, ctx) => …`, `async ({ note }, ctx) => …`) failed the same way.

Each renamed parameter is now re-emitted as the body's first statement onto the binding at its position, as a hook handler's parameter already is: `async (input, c) => { … }` ships as `var c = ctx; …`, `async ({ note }, ctx) => { … }` as `var { note } = input; …`. A renamed second parameter is read as the context for capability inference, so `c.log.info(…)` infers `log` exactly as `ctx.log.info(…)` does, and `os lint` judges the lowered body the same way. A target whose first two parameters are each plainly `input` or `ctx` ships byte-identically to before.

What cannot be re-emitted faithfully is refused at build with a warning naming the parameter, and the action gets no body: a default value or a rest parameter on a renamed parameter, `input` or `ctx` bound at the other position beside a renamed parameter (`(c, input)`, `(ctx, c)`, or a pattern binding either name), a body that declares a rebound name, `input` or `ctx` with `let` / `const` / `class` / `function`, and a destructured `log` / `crypto` / `email` / `activity` taken apart further than one plain name. The fix is to name the parameters `(input, ctx)`. Before, each of these shipped a body that threw or read the wrong value at its call.
