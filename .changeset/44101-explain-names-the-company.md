---
"@objectstack/spec": patch
"@objectstack/plugin-security": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(security): "why can this person open this record" names the record's company and the reason

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who checks another person's access to one record now reads, in one sentence, which company the record belongs to and why the person can or cannot: "The record belongs to East; the people of its company may view it by default, Li among them." This holds in an organization with at least two companies. With one company or none, the report and the dialog are what they were.

- **The report carries the facts.** `POST /api/v1/security/explain` adds the optional read-only member `companies` for one record: the record's company, the companies that count for the person (their own through membership, and those of each post held with the record scope `company`, with its permission sets), and `reason`: the owner, the default visibility, a named permission set's record scope, View All, a share, a sharing rule, a pending approval, a queue, the record it follows, or nothing. No verdict changes.
- **Setup > Check if someone can access** says it in the language of the console. The reason of a refused record names the companies that count for the person.
- **It is about another person only.** A person who explains their own access gets the report as before. So does an administrator who may not read the record or its company field. A company they may not read has no name in the report, and the dialog then keeps its former sentence.

Nothing to migrate.
