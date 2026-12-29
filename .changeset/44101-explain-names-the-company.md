---
"@objectstack/spec": minor
"@objectstack/plugin-security": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(security): "why can this person open this record" names the record's company and the reason

Clause-②: yes (widening)
Metadata-protocol: added

An administrator who checks another person's access to one record now reads, in one sentence, which company the record belongs to and why the person can or cannot: "The record belongs to East; the people of its company may view it by default, Li among them." This holds in an organization with at least two companies. With one company or none, the report and the dialog are what they were.

- **The report carries the facts.** `POST /api/v1/security/explain` adds the optional read-only member `companies` for one record: the record's company, the companies that count for the person (their own through membership, and those of each post held with the record scope `company`, with its permission sets), and `reason`: the owner, the default visibility, a permission set's record scope, View All, a share, a sharing rule, a pending approval, a queue, the record it follows, a missing read, or nothing. No verdict changes, and no author writes this member.
- **A permission set is named only where it reaches the record.** A person who holds record scopes in several units gets `oneOf: true` with the sets in question where the report cannot tell which of them reached it.
- **A write that a scope covers and a missing read stops** has the reason `read_missing`, so an administrator gives the right to view and not the right to edit once more.
- **Setup > Check if someone can access** says it in the language of the console. A refusal names the companies that count for the person where the default visibility or a record scope they hold goes by company and none of these companies is the record's.
- **It is about another person only.** A person who explains their own access gets the report as before. So does an administrator who may not read the record or its company field. In `companies`, a company the administrator may not read has the name `null`, and the dialog then keeps its former sentence.

Nothing to migrate.
