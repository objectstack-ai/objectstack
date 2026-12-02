---
'@objectstack/cli': patch
---

fix(cli): `os build` refuses the `engines.protocol` range the boot refuses

Clause-②: no
Metadata-protocol: none

On a protocol-19 toolchain, a manifest still declaring `engines: { protocol: '^18' }` passed `os build` at exit 0 and wrote `dist/objectstack.json`, with the range shown only as a non-blocking drift warning, while `os validate` refused it and `os dev` and `os serve` refused to start it. `os build` (and `os compile`, which `os dev` runs at boot) now makes the same protocol check `os validate` makes, right after the config loads, ahead of every other check of the stack and before anything is written. Where the boot refuses the range, the build exits 1 in the boot's words: the code `OS_PROTOCOL_INCOMPATIBLE`, the step `objectstack migrate meta --from 18`, and the registered migration entry that command lists (`protocol-18-range-refused`). No flag changes this. A refused build leaves no artifact, no runtime bundle and no access-matrix snapshot behind.

`--json` answers `success: false` with the refusal as the one `errors[]` row `os validate --json` gives for the same project: `path`, `code`, `httpStatus`, `message`, `details` and `migrationEntries`.

No project that boots changes behaviour: a range the boot admits, including an absent or unrecognised one, builds as before. A project whose range the boot refuses already failed to start; it now fails `os build` first. To fix it, declare the protocol-19 range, `engines: { protocol: '^19' }`, or run `objectstack migrate meta --from 18 --write`, which rewrites the range of a root `defineStack` manifest. `os doctor` is unchanged and still reports the range as a warning.
