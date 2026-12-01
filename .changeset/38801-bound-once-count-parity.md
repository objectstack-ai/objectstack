---
'@objectstack/cli': patch
'@objectstack/lint': patch
---

fix(cli, lint): `os build` and the body-capability rule count "declared once" the same way

Clause-②: no
Metadata-protocol: none

An inline hook or action handler can reach a gated `ctx` member through a local: a context root (`const c = ctx`, or a renamed handler parameter) or a member alias (`const l = c.log`, `const { log } = c`). Both `os build`, which infers the body's capabilities, and the `hook-body-capability-undeclared` / `action-body-capability-undeclared` / `action-body-write-capability-undeclared` publish check read such a local only when it is declared once and never assigned again, but they counted differently. So the build could lower a handler with no grant that the check then refused, such as `async (e) => { const { log } = e; try { … } catch (e) { log.error('x') } }`, or the check could miss a call the build granted.

Both sides now count the same way:

- A declaration is every declarator of a `const`, `let` or `var` list: a name, or an object or array pattern at any depth, in any position of the list. The check now reads `const c = ctx, l = c.log` and `const a = 1, { log } = ctx`. It no longer reads a name that an array pattern declares a second time.
- A `catch` binding is not a declaration, like a nested function's parameter. The build now infers `log` for the body above and for `const log = ctx.log; … catch (log) {} log.info('x')`, so the lowered body runs. A read of the catch binding inside its own block is taken as the outer local. That can grant a token the call never uses, which never causes a refusal.
- A destructuring assignment (`[c] = …`, `({ c } = …)`) and a `for (c of …)` / `for (c in …)` head assign the name again, as `c = …` does.
- A member alias or a destructure counts only when its value is the member or the context itself, as a root already did. `const l = ctx.log || null` is no alias on either side.

The check also reads a semicolon-free body the way JavaScript does. A root ends at a line break when the next line opens with `++`, `--`, `!`, `~`, a string or number literal, `{` or a non-ASCII identifier, and a lone `\r`, U+2028 or U+2029 is a line break. `i++` at the end of a line steps `i`, not the name that opens the next line.

What changes for authors: a new finding falls on a body whose gated call the sandbox already refuses (403 at the call), so no body that runs today is newly refused. The one exception is a case that already exists: the count does not follow scopes, so a nested function whose parameter has the same name as a root is read as that root. That case now also applies to a root declared later in a list. A freshly built body is granted the same capability, so only a hand-written body with no grant can see that finding. A finding the check drops is on a shape `os build` grants nothing for either (a name declared twice, assigned again, or bound to an expression on the member). A hand-written body of that shape with no grant is refused by the sandbox at the call, as before, and no longer also by the check.
