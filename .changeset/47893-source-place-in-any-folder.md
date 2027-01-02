---
'@objectstack/cli': patch
---

fix(cli): a refused definition names its file and line in a folder with Chinese letters or a parenthesis too

Clause-②: no
Metadata-protocol: none

- When a `define*` helper refused a definition while the config loaded, `os validate`, `os build`, `os lint`, `os dev` and `os migrate meta --json` (`helperRefusals`) left the file and line out if the path to it held a letter outside ASCII, a parenthesis or a percent sign, for example `项目 (1)/src/seeds.ts`. They name both now, with the path as it is on disk.
