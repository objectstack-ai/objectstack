---
"@object-ui/app-shell": patch
"@object-ui/components": patch
---

fix(ui): a flow's side panel shows who is picked, and a branch's operator, in full

Clause-②: no
Metadata-protocol: none

- In a Notify step, a recipient's value now stands on a line of its own, under
  its type. A chosen person used to be cut to one letter ("J.").
- In an Approval step, an approver's value stands on the line under its label.
  The buttons that clear a chosen person, or type the value by hand, used to be
  pushed out of the card and could not be seen.
- The condition of a branch opens in a wider box, so "Greater than" and "Greater
  than or equal" both read in full. They both used to read "Greater…".
- On a phone, a long operator in a filter row wraps to a second line and is no
  longer cut.
