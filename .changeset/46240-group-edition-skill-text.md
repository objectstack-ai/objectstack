---
'@objectstack/skills': patch
---

docs(skills): the data and automation skills teach what a group of companies in one organization can declare

Clause-②: no
Metadata-protocol: none

**`skills/objectstack-data`**

- **A unique per company.** `rules/indexing.md` named two unique scopes. It names three: `unique: 'company'` is one holder per company, for a number each company issues itself, compared by the company the record names in `owning_company_id`. Records without a company form one group per organization. The object must have a user owner and be stored by the platform, and MongoDB does not serve an object that declares it.
- **Own company in an object's default visibility.** `SKILL.md` lists three more `sharingModel` values where it tells how to choose one: `public_read_company_write` (everyone reads, the record's company updates), `company_read` (the record's company reads, the owner updates) and `company_read_write`. `references/lint-rules.md` no longer says there are four canonical values.
- **Whose company.** `references/examples-objects.md` said that no permission but the depth `company` reads a record's company. Rules that say company go by it. Own company in `sharingModel` is the companies of the units a person is a member of, and a unit above a company has each one below it; the depth `company` and a sharing rule's `withinRecordCompany` go by the unit of the post. Own company opens update, never delete or transfer, to internal members, and is refused where records name no company. With fewer than two companies it is everyone, the depth `company` is `org` and `withinRecordCompany` changes nothing.
- **Naming a company.** The same section said that a create may name the record's company. A person names only a company they reach on the object: one of a unit they belong to, one of a post with `writeScope: 'company'`, any with `org` or Modify All. Another is refused with `403`.
- **Import.** `references/seeds.md`: an `upsertKey` that is `unique: 'company'` is matched among the records of the row's own company.
- A new eval file, `evals/group-companies.json`, with three cases: invoice numbers counted by each company, the two default visibilities of a shared customer and a company's quote, and a sharing rule within the record's company.

**`skills/objectstack-automation`**

- `references/state-machines-and-approvals.md`: from an organization's second company on, a `position` approver goes to the holders nearest the record's company: in it, else in the next company above, one at a time, and last at the top of the group. A record with no company goes to the top at once, and no holder anywhere is an empty slate. `evals/flows-triggers-approvals.json` gains one case.

No file of either skill grew. Each addition is paid in its own file by a cut of text that the skill states in another place:

- `SKILL.md` (data): "Zod marks it optional" before the refusal of an unset `sharingModel`; "`private` would hide every colleague's records"; "widened by sharing rules" (in `rules/security.md` and the starter template's comment); which default each scope applies to, now "beyond what `sharingModel` opens" (the rows are in `rules/security.md`); `color` in the one-line object example and `ownership: 'user'` in the record owner row (both in the object keys table).
- `rules/indexing.md`: the "Unique Index" example and the "Filter by Status + Sort by Date" example, which repeated the syntax block, the unique scope block and the composite index example.
- `references/examples-objects.md`: the `protection` example block and its heading (the shape is the line above the table); the pointer line to indexes and hooks (in `SKILL.md`); the list of `ownership` values beside `extend` (in the object keys table); the sentence on what `sys_organization` hides, before the `requiresFeature` example it introduced.
- `references/seeds.md`: the pointer to the seed schema file (in `references/_index.md`) and the second sample record of the quick start.
- `references/state-machines-and-approvals.md`: the time-word table, whose two rows repeated the three roots of an `expression` approver and the start-copy sentence under "Branching".
