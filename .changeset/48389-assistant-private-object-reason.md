---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
'@objectstack/service-analytics': patch
'@objectstack/mcp': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(mcp): an assistant signed in through the browser says why an object marked private is closed to it

Clause-②: no
Metadata-protocol: none

An object with `access: { default: 'private' }` is closed to an assistant that signed in through the browser, for reads and writes, whatever its person holds. That has not changed. What the person is told has:

- Where the person could do the same thing themselves, `query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record` and `query_dataset` keep their code and status, and their message says that the app marks these records as private and to use the app itself. `describe_object` gives the same sentence. It is translated into every built-in language.
- The same sentence answers on another object that looks up the private one: a dataset split by that lookup, and a create or an update that names one of the private records. The write is still refused with `VALIDATION_FAILED` and the field code `reference_not_found`, and the sentence is the same whatever id it names.
- Where the person could not, and for a name that does not exist, every answer is the one it was. API keys and people in the app see no change.
- The consent page says, where records are asked for, that records marked private stay closed to assistants connected this way.
- The description of an object's `access`, and the message that refuses `enable.aiReadable` on a business object, no longer leave this out.
