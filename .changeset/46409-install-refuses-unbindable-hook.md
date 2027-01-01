---
'@objectstack/runtime': patch
'@objectstack/cloud-connection': patch
---

fix(runtime,cloud-connection)!: installing a package is refused when one of its hooks has a `body` that cannot run

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches what a package install refuses for a hook

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or stored row changes; the hooks an install refuses now are hooks that `os validate` already refuses and that never ran -->

**BREAKING** A managed install (`os package install`, `POST /api/v1/marketplace/install-local`) answers `422 VALIDATION_ERROR` when a hook of the package has a `body` that does not bind, and installs nothing of the package. Before, it answered 200, the other hooks worked, and this hook never fired, with only a line in the server log to say so. The answer names each such hook and where its body is wrong, and repeats nothing else of the hook. An install already refused a hook with no `body`, and a job whose `body` does not bind, in the same way.

A hook is refused in these cases, all of which `os validate` refuses too:

- the `body` is not a declared hook body, for example it has no `source`. A package exported by someone who may not read the code of its hooks holds such hooks;
- the hook targets a table of stored metadata, for example `sys_metadata`;
- the `body` is granted `email.send`.

Fix: correct the hook and install again. Where the `source` is missing because of the export, export the package again as a user who may read the code of its hooks. To install without the hook, remove it from the package.

A package that is already installed with such a hook still loads at a start, and its other hooks run as before. An upgrade or a reinstall of it is refused until the hook is corrected, and the installed version stays as it was.

`collectHooksWithoutBody` of `@objectstack/runtime` also names the hooks whose `body` does not bind, each with a `bodyRefusal`.
