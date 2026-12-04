---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a stored 18.x form overlay row that holds the protocol-19 switch now says how to clear it

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator upgrading a deployment whose 18.x database holds a form saved over the API as a flattened view row (`{ object, viewKind: 'form', type, sections }`, no `config`).

- **The switch still refuses the row, and now names the way out.** The upgrade reads no form out of such a row, so it holds the switch. `os migrate stored-forms` (and the preview of `os migrate protocol --to 19`) and the line the server logs when a public form door meets the row both told the administrator to repair "a `form` or `formViews` entry that is an object", which such a row does not have, and saving the row again keeps it as it is. Both now name the remedy that clears it: on the 18.x release you are running, delete the row (`DELETE /api/v1/meta/view/NAME`, with `?package=PACKAGE` where it is saved in a package), re-create its form as a form item named `OBJECT.KEY` whose `config` carries the form body (in Studio, a new form on the object), point anything that opened the old name at the new one, and run the upgrade again: the new item moves. A row already named `OBJECT.KEY` is re-created under the same name.
- Other unreadable rows (a container whose `form` or `formViews` is not an object) keep the fix they had.
