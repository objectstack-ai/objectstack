---
'@object-ui/app-shell': patch
---

fix(ui): the New page of a flow creates one, and a form's page asks before unsaved work is dropped

Clause-②: no
Metadata-protocol: none

- **New page of a flow.** Its Save was always refused: it sent no start node and had no place to add one. It now creates the flow the Flows list creates, a start and an end node, switched off, and opens it in the designer. The page no longer asks for a type: a record-change or API flow is refused until its Start node says what starts it, so that is chosen there.
- **Page of a form, new or existing.** Leaving with something entered and not saved now asks first, as the pages of the other types do. So does Cancel on a new form.
