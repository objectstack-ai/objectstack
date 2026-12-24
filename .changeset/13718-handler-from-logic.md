---
'@objectstack/spec': minor
'@objectstack/cli': minor
'@objectstack/verify': minor
'@object-ui/core': patch
---

feat(spec,cli): a hook, an action and a job take their code from an exported function (`handler` with `capabilities`), and the build bundles it

Clause-②: yes
Metadata-protocol: added
Ruling-ref: 8026148607

`handler` on a hook, a `script` action and a job now takes a function that a file in `src/logic/` (or a package's `src/PACKAGE/logic/`) exports, with `capabilities` beside it. `os build` bundles the function with everything it imports into the `body` it always wrote, so two definitions can share a routine without a copy of its text. The artifact format and the sandbox are unchanged.

```ts
import { postMovement } from '../logic/post-movement.js';

defineAction({
  name: 'post_movement', label: 'Post', type: 'script', objectName: 'stock_movement',
  handler: postMovement,
  capabilities: ['api.read', 'api.write', 'api.transaction'],
  timeoutMs: 30_000,
});
```

- **`capabilities` is what the script may use**, `[]` when it uses nothing. The build follows the context through helper functions, and names the call that needs a capability the list does not have.
- **A function that cannot be bundled stops the build**, with the definition, the file and line, and the reason: an npm or Node import, a path alias, a file outside `src/`, a definition file, another package's `logic/`, an import cycle, a name the sandbox does not have, or a bundle over 32 KB (hook) or 128 KB (action, job). `os validate`, `os lint`, `os dev` and `os serve` say the same; `os serve --prebuilt`, which has no sources to bundle from, refuses the boot and names the way: build, then start the artifact. This form never falls back to a runtime module.
- **New action keys** `handler`, `capabilities` and `timeoutMs`; new `capabilities` on a hook and a job; a job's `handler` takes a function beside the deprecated name. `capabilities` on an action was refused before with the advice to write `requiredPermissions`; that is still the key for who may run it.
- **`bootStack(config)` of `@objectstack/verify` refuses** a configuration that holds such functions and names the way: build, then `bootStack(config, { artifact: 'dist/objectstack.json' })`.
- The CLI depends on esbuild 0.28.2 exactly, because the text of a bundle depends on it. An app that overrides the version is warned.

**The one case that moves:** a hook without `capabilities` whose `handler` is a function exported by a file in a `logic/` folder at those two places. It built before, lowered from its text or left to the runtime module. The build now refuses it with "add `capabilities`", and so do the commands that judge or serve the app. This is the ruling's own refusal: a `handler` that names a function of `logic/` is the new form, and the new form stops when it cannot be bundled. Add the list. The schema still accepts such a hook. Every other hook, action and job builds to the same artifact as before.
