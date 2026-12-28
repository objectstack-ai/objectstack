---
'@objectstack/objectql': patch
'@objectstack/cli': patch
---

feat(cli): `os migrate owning-companies` writes the company into the records created before the platform recorded one

Clause-②: yes (widening)
Metadata-protocol: none

A create writes the company a record belongs to into `owning_company_id`. Records that were there before have none, so a list or a report by company leaves them out. `os migrate owning-companies` fills them. It is a dry run unless `--apply` is given, and it reports per organization and object how many records get which company and how many cannot be decided. `--json` prints the same as one document.

Each record gets the company it would get if it were created today: that of its first declared source document that has one, that of its master for a detail that declares none, else the company of its owner. No record says which other record a flow or a hook made it from, so one that an automation made is decided by the same three. Sources are filled before the records made from them. The top unit of a group is never written, a record with no answer stays empty, and a company that is there is never replaced. An organization with no business unit of kind Company has nothing to fill, and the command says so. A run that was stopped goes on where it ended when the command is run again.

**Old records are filled from today's owners.** Nobody recorded which company a person was in when a record was made, so if a person changed company since, the old records that only their owner decides go to the new one. The dry run and the result both say so.

The write changes this column only: no hook or flow of the app runs, the time and the author of the last change stay, and the audit log gets no entry. A record whose `updated_at` is empty gets the time of the run. A record that a validation rule of its own object refuses today is listed with the reason, stays empty, and the run exits 1; the dry run says before its counts that it does not try those rules.

`--apply` first adds the missing tables and columns, as `os migrate apply` does. It is refused while an installed app cannot be read, because a record made from one of that app's would get its owner's company for good; the dry run then names the app. Pass `--dev` or `--preset` when the deployment boots with them.

`@objectstack/objectql` exports the engine half: `backfillOwningCompanies`, `formatOwningCompanyBackfillReport`, `owningCompanyFillOrder`, `OWNING_COMPANY_BACKFILL_NOTE` and `OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE`, with their types.
