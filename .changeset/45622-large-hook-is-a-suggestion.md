---
'@objectstack/cli': patch
---

fix(cli): a `handler` hook over 8 KB no longer fails `lint --strict`

Clause-②: yes (widening)
Metadata-protocol: none

A hook that names a function of `logic/` in `handler`, with a bundle over 8 KB, was a warning (`handler-bundle`), so `os lint --strict` and `os validate --strict` exited 1 on it and nothing could say that the size is meant. The remark is now advisory: a suggestion in `os lint`, an `info` in `os validate` and `os build`, printed with its largest files as before. `--strict` does not count it. `os serve` prints it only at the log level `info` or `debug`, as before.

- A bundle over 32 KB is refused as before.
- The other remarks of the bundler stay warnings: a hook function of `logic/` without `capabilities`, and an app that installs another esbuild version.
- In the `--json` output of `os validate` and `os build`, a bundler remark in `warnings` now carries `severity`: `warning` or `info`.
