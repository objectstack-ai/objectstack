---
'@objectstack/client': patch
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
---

feat(security): a person names only a company they reach, on a new record and on a move

Clause-②: yes (widening) — widened face: `resolveMemberCompanies`, `resolveNameableCompanies`, `namingDepthOf`, `writeScopeObjectOf` and `EVERY_COMPANY_NAMEABLE` of @objectstack/core with their types and the optional `nameableOwningCompanies` of its `MoveCompanyEngine`, `ObjectQL.nameableOwningCompanies` of @objectstack/objectql, the optional `topOf` in `CompanyReach` and `record_company_assign_denied` and `record_company_unreached` in the operation message catalog of @objectstack/spec, the optional `unreached` in the answer of `POST /data/:object/move-company/preview`, for the records and for each detail, and in `MoveToCompanyPreview` of @objectstack/client, the optional `companyName` and `noOwnCompany` in the answer of `POST /data/:object/move-company/default` and in `DefaultCompany` of @objectstack/client, and the same two in `FormCompanyAnswer` of @object-ui/plugin-form
Metadata-protocol: none

In an organization with two or more companies, whoever could create a record could put it in any of them, and whoever could transfer one could move it to any. Now a person names a company they reach on the object:

- the companies of the business units they are a member of;
- those of a position whose `writeScope` on the object is `company`;
- every company, with the write scope `org` or Modify All.

On a detail that follows its master (`sharingModel: 'controlled_by_parent'`) the write scope on the master counts, for a create and for a move.

**A create** that names another company is refused with `403 PERMISSION_DENIED`, before any uniqueness is judged, and the sentence names no company. That holds for the API and its batches, an upsert, a clone, a form, an MCP tool, each row of an import (the dry run says the same) and what an action's own code creates for the person who started it. Name no company, and the platform fills it in as before, also with one the person could not name.

**A move** needs the company the record is in and the one it goes to, beside the transfer right. A record without a company needs the target only. One marked with a group itself is moved by who writes in the whole organization or stands at the top of that group. The preview counts the records that stay for this reason in `unreached`, with the sentence and without the company.

**The Console** offers these companies and no others, on a create form and in the move dialog. Somebody who belongs to no company is no longer asked for one: the form says "No company" and the record is created without. Who belongs to none and holds a position that covers companies on the object is asked. The dialog names the records that stay before the move. After a refused move, the dialog on a record page keeps showing why. It used to start over without a word.

A write the system makes, such as a seed or a flow or hook that runs as the system, names what it did before. With one company, or none, nothing changes.

**Upgrade:** give an account that creates or moves records in several companies a membership in each, a position there with `writeScope: 'company'`, or `writeScope: 'org'`.
