---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-audit': patch
'@objectstack/rest': patch
'@objectstack/client': patch
---

feat(rest,objectql): a record can be moved to another company, and a create form can ask which company a new record starts from

Clause-②: yes (widening)
Metadata-protocol: none

`owning_company_id` names the company of a record. Until now it was set once, when the record was created. A record can now be moved by a person who holds the transfer permission on it (`allowTransfer`, or `modifyAllRecords`). A company move is judged like a change of owner. An ordinary update still leaves the column as it is.

- **`POST /data/:object/move-company`** (`client.data.moveToCompany`) moves up to 500 records. Each is written on its own as the caller, and the answer lists every record that did not move, with its code and sentence. The target is a company of the organization that the caller can read and reaches on the object, and the record's present company has to be one they reach too. It is never the top unit of a group. The details of a record keep their company unless the request names their object in `details`: then those of the same company go along, with what is under them.
- **`POST /data/:object/move-company/preview`** (`client.data.previewMoveToCompany`) answers the companies to choose from, how many records are in which company, and how many details could go along or would stay. It writes nothing.
- **`POST /data/:object/move-company/default`** (`client.data.defaultCompany`) answers the company a new record would be given and the ones to choose from. It writes nothing. It asks for the permission to create such a record, not for the transfer permission.

A move changes nobody's access and keeps the owner. The record's activity history now has an entry for it with the person, the time and both companies by id (`metadata.old` and `metadata.new`). The entry's text says that the company changed and names neither, so a search of the history answers everybody as it did. The entry of a new record is as before.

In an organization without a business unit of kind `company` nothing changes: the list of companies is empty and records keep an empty company.
