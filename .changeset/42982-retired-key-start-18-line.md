---
'@objectstack/spec': patch
'@objectstack/driver-turso': patch
---

Clause-②: no
Metadata-protocol: none

The refusal of a key retired on the 18.x line now names the release that last accepted it, `os migrate meta --from 18.0` or `--from 18.2`, instead of `--from 17`. An app already on 18 that started from 17 also replayed the 17 to 18 step it had taken: a flow decision with no `mode`, which takes the first true branch on 18, was written `mode: 'inclusive'`, and then ran every true branch.

`--from 18.0` is now named for `addRecord.mode`, `addRecord.formView`, an `addRecord` block without `enabled`, and a turso datasource's `encryptionKey`. `--from 18.2` is now named for the retired `navigation.mode` values and `interfaceConfig.recordAction: 'modal'`, a list view's `options` bag, `view.scope: 'personal'` and `view.list.sharing.type`, the retired form view `type` values with their split, drawer and `pane` keys, `buttons.reset`, the `object-form` split keys, `page.slots.tabs`, `packaging: 'manifest-deps'`, and `variant: 'destructive'` on an action block.

An app still on 17.x starts from 17, and each of these refusals now says so. What is accepted and what is refused does not change, and neither does any conversion.
