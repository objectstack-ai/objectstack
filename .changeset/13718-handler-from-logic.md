---
'@objectstack/spec': minor
'@objectstack/cli': minor
'@objectstack/verify': minor
'@objectstack/objectql': patch
'@object-ui/core': patch
---

feat(spec,cli): a hook, an action and a job take their code from an exported function (`handler` with `capabilities`), and the build bundles it

Clause-②: yes
Metadata-protocol: added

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
- **The kernel does not bind** a hook that has a function in `handler`, `capabilities` and no `body`. It is logged as an error, and is fatal under `strict`: such a hook would run in the server process with its list ignored.

No app has to change. A hook function without `capabilities` keeps the path it had, also when a file in `logic/` exports it; the build then warns that it did not bundle the function. `os validate --strict` and `os lint --strict` exit 1 on that warning, as on any other; add `capabilities`, or write the function inline, to clear it. Every existing hook, action and job builds to the same artifact as before.
