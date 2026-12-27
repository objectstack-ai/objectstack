---
'@objectstack/rest': patch
'@objectstack/client': patch
'@objectstack/spec': patch
'@object-ui/data-objectstack': patch
---

fix(rest,client,console): a list with a long filter exports its file

Clause-②: yes
Metadata-protocol: none

An export carried its whole filter in the request address. A filter that names several hundred people or records made the address longer than the server accepts, so the export answered `431 Request Header Fields Too Large` and the member got no file.

`POST /api/v1/data/:object/export` now takes the export's parameters in a JSON body. It is the same export as the `GET`: the same file, permission checks, audit row and refusals. A parameter takes the text the `GET` takes or its plain JSON form (`filter` as an array or object, `limit` as a number, `fields` as a list), and a shape the `GET` could not carry is refused with `400 VALIDATION_ERROR`.

The Console's export button and `client.data.export()` use the `POST` when the query is longer than 6,000 characters. A shorter export is still the `GET` it was. No call has to change.

`@objectstack/spec` changes no schema: the `api/export` module's text now names both doors.
