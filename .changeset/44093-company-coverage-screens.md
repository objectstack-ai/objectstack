---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

**Setup says which companies an assignment covers, from the organization's second company on.** A position's Members tab names them under each member's department, and the dialogs that add, change or move a member name them for the department chosen. A person's page lists them for each position held now, and once for what is held without a position. A department at the head office, with no company above or below it, reads "Covers no company".

**What the server does not tell is left blank, never shown as none.** A read that failed is said once. With one company, or for a person who may not read business units, nothing is asked and nothing on these screens changes.

The screens only show it and refuse no assignment; which records a person can see depends on their permissions. The words are the new group `setupAccess.companies` of the lazy `setup-access` namespace, in all eleven languages.

Clause-②: no
Metadata-protocol: none
