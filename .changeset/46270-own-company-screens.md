---
"@objectstack/spec": patch
"@objectstack/platform-objects": patch
"@objectstack/setup": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

**An object's default visibility asks two questions: who can see its records, and who can edit them.** Each answer is the owner, the record's own company or everyone, and who can edit is never offered wider than who can see. This is what Setup's **Access Overview** asks under **Change**, and App Studio on an object's **Settings**, on a package's **Default sharing** page and when an object is created.

- **"Own company"** is for a group with several companies: the people of the company a record belongs to. With one company it means everyone, and the line under the choices says so. It is offered only on an object whose records name a company.
- A change that widens one side and tightens the other says so, and asks for the same confirmation as a widening.
- **Explain access** says "own company" where that is what opens the records to the person.
- The AI builder can propose the three values (`sharingModel` of a solution blueprint's object takes `company_read`, `company_read_write` and `public_read_company_write`), and the object's metadata form lists them, in eleven languages.

An object that has a value today keeps it, and reads as the same two answers: `private` is owner and owner, `public_read` everyone and owner, `public_read_write` everyone and everyone.
