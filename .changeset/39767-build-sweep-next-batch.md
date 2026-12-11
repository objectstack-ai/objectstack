---
'@objectstack/cli': patch
'@objectstack/lint': patch
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
---

fix: area:build sweep — an interrupted `os skills` write is undone on the next run; count-named-lookup stays silent on a lookup named after its target; the console's last reads of the retired view `columnState` key go

Clause-②: no
Metadata-protocol: none

- `os skills install` / `update`: a run killed while it swaps skill directories (SIGKILL, power loss, Ctrl+C) no longer leaves a mix of versions that only `--force` repairs. The swap journals its renames before the first one, and the next write undoes an interrupted swap before it plans, restoring the moved-aside copies instead of deleting them; a plain `os skills update` then lands the new version whole.
- `field/count-named-lookup` (an advisory) no longer fires on a `lookup` / `master_detail` whose quantity word is also in the target object's name (`own_total` → object `own_total`).
- Console: the list renderer reads the reader's own column layout only, and `VIEW_OVERLAY_OWNED_KEYS` no longer lists `columnState`, which a stored view row has not carried since protocol 19. No behaviour change against a server on this protocol.
