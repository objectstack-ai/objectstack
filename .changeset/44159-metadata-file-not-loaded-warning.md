---
'@objectstack/cli': patch
---

fix(cli): `os validate`, `os lint` and `os build` name a metadata file the config does not load

Clause-②: no
Metadata-protocol: none

A file under `src` named as metadata (`NAME.object.ts`, `NAME.hook.ts`, `NAME.permission.ts` and the other suffixes the metadata type registry declares) that no import of `objectstack.config.ts` reaches is in no bundle: the object, hook or permission set in it does not exist at run time. All three commands passed over it in silence. Each now warns with the file's path, under the rule `metadata-file-not-loaded`.

It is a warning like any other: the default exit code is unchanged, `os validate --strict` and `os lint --strict` exit 1 on it, and `--json` carries it (`warnings` on validate and build, `issues` on lint). To clear it, export the file from the `index.ts` your config imports, or delete the file.

Test directories, declaration files, and a folder with its own `package.json` or `objectstack.config.*` are not read. A file that is imported but whose definition never reaches the stack is not reported, and neither is a `.yml` or `.json` file.
