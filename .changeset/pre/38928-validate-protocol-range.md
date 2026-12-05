---
'@objectstack/cli': patch
---

fix(cli): `os validate` refuses the `engines.protocol` range the boot refuses

Clause-②: no
Metadata-protocol: none

On a protocol-19 toolchain, a manifest still declaring `engines: { protocol: '^18' }` passed `os validate` at exit 0, with the range shown only as a non-blocking drift warning, while `os dev` and `os serve` refused to start the same config. `os validate` now runs the boot's own protocol handshake ahead of every other check of the stack and exits 1 where the boot refuses, in the boot's words: the code `OS_PROTOCOL_INCOMPATIBLE`, the step `objectstack migrate meta --from 18`, and the registered migration entry that command lists (`protocol-18-range-refused`). `--strict` plays no part: this is an error, not a promoted warning.

`--json` carries the refusal as one `errors[]` row: `path` (the key the range was read from, e.g. `manifest.engines.protocol`), `code`, `httpStatus`, `message`, `details` (`requiredRange`, `rangeSource`, `protocolVersion`, `targetMajor` and, when there is one, `migrateCommand`) and `migrationEntries`.

No project that boots changes behaviour: a range the boot admits, including an absent or unrecognised one, validates as before. A project whose range the boot refuses already failed to start; it now fails `os validate` first. To fix it, declare the protocol-19 range, `engines: { protocol: '^19' }`, or run `objectstack migrate meta --from 18 --write`, which rewrites the range of a root `defineStack` manifest. `os build` and `os doctor` are unchanged and still report the range as a warning.
