---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): the activity feed no longer names a record without a title by its internal id

Clause-②: no
Metadata-protocol: none

A record created, deleted or updated without a title used to read `Created Note "qD0dCeXLa5XPv7hH"` in the activity feed on Home, in the bell and in the inbox. The sentence now names the object alone (`Created Note`, `创建了 备忘`), in every language the plugin ships. A record with a title reads as before.

Rows already stored read the same way when they carry a summary code. `sys_activity.record_label` still holds the record's id for such a record.

The plugin's catalog gains four templates: `messages.activityCreatedUntitled`, `messages.activityUpdatedUntitled`, `messages.activityUpdatedFieldsUntitled` and `messages.activityDeletedUntitled`. An app that ships the activity templates in a language of its own adds these four to drop the id there too; until then that language keeps its own sentence, the id in it.
