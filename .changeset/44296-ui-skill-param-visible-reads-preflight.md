---
'@objectstack/skills': patch
---

docs(skills): the objectstack-ui skill says that a param's `visible` can read the preflight answer

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

The `preflight` line of the objectstack-ui skill's actions page (`rules/actions.md`) now says three things an agent writing an action dialog could not learn from it:

- A param's `visible` can read `preflight`, the answer the action's preflight read selected. It is null until the answer arrives and when the read fails, so the predicate asks first: `has(preflight.x) && size(preflight.x) > 0`. A param that a `${param.NAME}` hole of the read names does not read it.
- A param the answer may hide stays optional. The server checks `required` and never evaluates `visible`, so a hidden required param would refuse the call.
- An optional seeded param with no value is not drawn.

The line is rewritten at the page's size, which does not grow. Nothing in the runtime, the console or `@objectstack/spec` changes.

On the same page, the invoice-line example no longer narrows its product picker by currency while its body left the currency unchecked: the `lookupFilters` paragraph now shows that filter beside the check the body makes for it, and the example's body refuses a product it did not find instead of failing on it.
