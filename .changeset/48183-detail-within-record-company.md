---
"@objectstack/spec": minor
"@objectstack/plugin-security": minor
"@objectstack/platform-objects": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(security): a detail that follows a shared record can be kept to its own company

Clause-②: yes (widening)
Metadata-protocol: added

In a group, East and South share the customer Acme. A quote that follows the customer (`sharingModel: 'controlled_by_parent'`) was read by everybody who reads Acme, so Sam of South read the 900,000 that Ann of East had offered. The object can now say that its records stay within their own company:

```ts
sharingModel: 'controlled_by_parent',
sharing: { controlledByParent: { withinRecordCompany: true } },
```

A quote is then read when its customer is read **and** its company is one covered by the posts that give the person the read of quotes, or the person owns it. This holds at every door: lists, related lists, search, reports and totals, exports, imports, attachments, flows that run as the person, and assistants. What a person cannot read they cannot edit or delete, and they cannot add a line under it: the answer is that of a record that does not exist.

**Nothing changes until an app declares the key**, and with the key nothing changes while the organization has fewer than two companies.

| | Reads |
|---|---|
| Sam, a post in South | South's quotes and those marked with their group |
| A quote's owner, in any company | that quote, where they read the customer |
| View All, or `readScope: 'org'`, on the quote | every company's |
| A pending approver | the quote they decide on |
| Somebody in no company, such as a portal customer | only the quotes they own |

**Deleting the customer.** A person with `allowDelete` on customers deletes it with the quotes of every company, as before. A person with `allowDeleteOwn` alone is now refused where a record kept to its company hangs under the customer and they do not read it, unless they hold `allowDelete` on that object.

**Before you declare it**

- Look for permission sets that say `readScope: 'org'` on the detail. It decided nothing there, and with the key it opens every company's records.
- Declare `owningCompany.inheritFrom` on the detail. Without it a quote takes the company of its customer.
- An app that uses the key needs this version: an older one refuses the app and names the key as unknown.

`os validate` refuses the key on an object that is not `controlled_by_parent`, and on one whose records name no company.

**Explain** has one new answer: `reason.kind` can be `other_company`, when the person reads the record it follows and its company alone keeps it back. Code that lists every kind needs the new one. "Check if someone can access" says it in words, in every language.

The guide "A group of companies" has a section on it: "A detail kept to its own company".
