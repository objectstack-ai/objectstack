---
'@objectstack/skills': patch
---

docs(skills): the data, automation and formula skills teach what a group of companies in one organization can declare

Clause-②: no
Metadata-protocol: none

**`skills/objectstack-data`**

- **A unique per company.** `rules/indexing.md` named two unique scopes. It names three: `unique: 'company'` is one holder per company, for a number each company issues itself, compared by the company the record names in `owning_company_id`. Records without a company form one group per organization. Not on an `autonumber`, whose counter runs per organization and rendered prefix. The object must have a user owner and be stored by the platform, and MongoDB does not serve an object that declares it.
- **Own company in an object's default visibility.** `SKILL.md` lists three more `sharingModel` values where it tells how to choose one: `public_read_company_write` (everyone reads, the record's company updates), `company_read` (the record's company reads, the owner updates) and `company_read_write`. `references/lint-rules.md` no longer says there are four canonical values.
- **Whose company.** `references/examples-objects.md` said that no permission but the depth `company` reads a record's company. Own company in `sharingModel` is the companies of the units a person is a member of, and a unit above a company has each one below it; the depth `company` and a sharing rule's `withinRecordCompany` go by the unit of the post, and a right that comes without a post's unit goes by membership. Own company never reaches a record without a company. Of writes it opens only update, never delete or transfer, and it is refused where records name no company. With fewer than two companies it is everyone, the depth `company` is `org` and `withinRecordCompany` changes nothing.
- **Naming a company.** The same section said that a create may name the record's company. A person names only a company they reach on the object: one of a unit they belong to, one of a post with `writeScope: 'company'`, any with `org` or Modify All. Another is refused with `403`.
- **Permissions and row rules.** `rules/security.md`: `allowEdit` alone edits only the caller's rows unless `sharingModel` opens update to everyone or to the record's company, and a position with work on everybody's rows takes `readScope: 'org'` beside `writeScope: 'org'` unless everyone reads them (it said "on `private`"), never one kept to its own, its team's or its company's rows (it said "its own or its team's"); an `update` row policy adds rows to those the caller could already update, the record's company among them where `sharingModel` opens update; beside such a policy `modifyAllRecords` adds no row on an update that is not open to everyone (it named `private` / `public_read` only), and its holder is admitted as any member is, by that company too; a `select` policy narrows whatever `sharingModel` opens; and an adjusted default visibility is wider when it lets more people read, or more update, than the app's.
- **A sharing rule within the record's company.** `rules/security.md`: a `position` recipient takes `withinRecordCompany: true`. Each record then goes only to the holders whose post covers its company, the top of the group included, and one with no company to the holders at the top. It narrows that rule only.
- **Import.** `references/seeds.md`: an `upsertKey` that is `unique: 'company'` is matched among the records of the row's own company.
- `references/examples-objects.md` no longer lists `'business_unit'` as an `ownership` value: the parser refuses it.
- A new eval file, `evals/group-companies.json`, with five cases: an invoice number counted by each company, a customer number that stays one list for the organization, the default visibility of a shared customer, that of a company's quote, and a sharing rule within the record's company.

**`skills/objectstack-automation`**

- `references/state-machines-and-approvals.md`: from an organization's second company on, a `position` approver goes to the holders nearest the record's company: in it, else in the next company above, one by one, and last at the top of the group. A record with no company goes to the top at once, and no holder at any of these is an empty slate. `evals/flows-triggers-approvals.json` gains one case.

**`skills/objectstack-formula`**

- `SKILL.md`, trap 1: `owning_company_id` is one of the columns the platform adds that a stored row can hold empty, so the build refuses an ordering or arithmetic operator on it without a null guard.

No file of any skill grew. Each addition is paid in its own file by a cut of text that the skill states in another place:

- `SKILL.md` (data): "Zod marks it optional" before the refusal of an unset `sharingModel`; "`private` would hide every colleague's records"; "widened by sharing rules" (in `rules/security.md` and the starter template's comment); which default each scope applies to, now "beyond what `sharingModel` opens" (the rows are in `rules/security.md`); `color` in the one-line object example and `ownership: 'user'` in the record owner row (both in the object keys table); the `#object-keys` fragment of the link to `references/examples-objects.md`, which now points at the whole file.
- `rules/indexing.md`: the "Unique Index" example and the "Filter by Status + Sort by Date" example, which repeated the syntax block, the unique scope block and the composite index example; "(a customer number, an email)"; "of one organization" beside the two companies (the scope table says it); the sentence on `ownership: 'user'`, shortened.
- `references/examples-objects.md`: the `protection` example block with its `### Example` heading, and the `### Schema` heading above the shape (the shape is the line above the table); the pointer line to indexes and hooks (in `SKILL.md`); the list of `ownership` values beside `extend` (in the object keys table); the sentence on what `sys_organization` hides, before the `requiresFeature` example it introduced; "`unique: 'company'` among them" (in `rules/indexing.md`); the lead-in "Mirror maintenance is the trade-off" before the two hooks it introduced.
- `references/seeds.md`: the pointer to the seed schema file (in `references/_index.md`) and the second sample record of the quick start.
- `rules/security.md`: "(organization-wide)" in the bullet "Whose rows" (`writeScope: 'org'` and the words "never one kept to its own, its team's or its company's rows" say it); the `label` of the `api_key` field in the example on querying a secret (the rule there is about the type, and a field needs no label); the two comments of the first example (the bullet "Whose rows" says both) and its `contact` line (the bullet on export says it); the comment on the `own_tasks` policy (the paragraph under the example says it); the comment "one row per (portal user, account)"; the comment on the queue's name; the second half of the headings "Membership keys" and "Ownership queues", which the text under each says.
- `references/state-machines-and-approvals.md`: the time-word table, whose two rows repeated the three roots of an `expression` approver and the start-copy sentence under "Branching".
- `SKILL.md` (formula): the example `isoDate(addDays(record.due_date, 7))`: trap 5 says that `addDays` takes a date field as it is, and the line above it shows `isoDate`.
