---
'@objectstack/core': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@objectstack/plugin-security': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
---

feat(rest,console): changing the kind or the parent of a business unit says first whose company changes, and offers to move their records

Clause-②: yes (widening) — widened face: `POST /data/sys_business_unit/company-change/preview` and `client.data.previewUnitCompanyChange` with its three types, `previewUnitCompanyChange` of @objectstack/core with its types, `ObjectStackAdapter.guardWrites` of @object-ui/data-objectstack with `WriteCancelledError` and three types, `record_company_change_denied` in the operation message catalog of @objectstack/spec, and 44 new keys `console.unitCompany.*` in @object-ui/i18n (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none

A person belongs to the company of their department, so another kind or another parent of a unit can move people to another company, or leave records with a unit that is no company any more. That happened without a word. In an organization with two or more companies it is now said before the save.

- **In the Console**, saving a unit with another `kind` or another parent asks first where it changes anybody's company. Creating a unit asks nothing, and neither do an import and the step from one company to several. The dialog says how many people change company and counts their records in the old one. Records move only if ticked, after the unit is saved and by the rules of a move. Where the unit itself stops being a company and there is one above it, its records are ticked already. Cancel saves nothing. A save that changes nobody's company asks nothing, and neither does one in an organization with fewer than two companies.
- **`POST /data/sys_business_unit/company-change/preview`** (`client.data.previewUnitCompanyChange`) answers the same for up to 500 existing units that are saved together. It writes nothing, and it reads as the caller.
- **`ObjectStackAdapter.guardWrites`** lets a host ask a person something before an update is sent, wherever it comes from. Only a `WriteCancelledError` keeps the write from being sent; a guard that fails otherwise is logged and the write goes on. It is no permission check: the server judges every write as before.
- **A refused move says why in the person's language.** Moving a record without the transfer permission answered a sentence for developers, and the report of a move a general one. The refusal now carries a `userMessage`, in the four languages of the message catalog (`record_company_change_denied`, which a deployment can translate under `errors.`), and the report shows it for each record.

An update over the API is unchanged: it moves no record and asks nothing.
