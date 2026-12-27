---
'@objectstack/skills': patch
---

docs(skills): objectstack-platform's kernel and plugin examples are type-checked against the packages they import, and "Mobile push" says the hosted relay is served

Clause-②: no
Metadata-protocol: none

The example check now reads `skills/objectstack-platform` as a surface of its own, resolved from `packages/runtime`, so a marked block may import `@objectstack/core`, `@objectstack/runtime`, `@objectstack/objectql` and `@objectstack/driver-memory`. The check refuses to run, instead of passing, when a workspace package those four read their declarations through is not built.

- **Eight more examples compile in the check.** In `references/plugin-development.md`: the two kernel configurations, the complete plugin, kernel access, the metadata plugin boundary and plugin health. In `references/plugin-hooks.md`: the hook test. In `rules/plugin-lifecycle.md`: the plugin interface. The other plugin and service blocks are fragments of a plugin's own code; they stay unmarked, and each file says so once in place of the sentence that said the check could not resolve `@objectstack/core`.
- **`references/operations.md`, "Mobile push".** The section said only the direct transport was served and the relay was refused at boot. Both are served: no `push` key, or `{}`, is the hosted relay, which sends under the server's cloud binding; an unbound server boots and sends nothing; boot refuses the relay only on a deployment that declared no control plane (`OS_CLOUD_URL=off`). `transport: 'direct'` is for a white-label build.

Each file is the size it was: the markers and the lines that make an example a complete module are paid for inside the same file by cutting horizontal rules and comments another section already carries. Nothing an author can write changes.
