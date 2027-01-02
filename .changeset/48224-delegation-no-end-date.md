---
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/i18n': patch
---

feat(app-shell): an approval delegation with no end date says whose approvals go to whom before it is saved

Clause-②: yes (widening)
Metadata-protocol: none

- Saving an approval delegation (Account → Inbox → Out of Office) with the end left empty used to store it at once, and it then rerouted every new approval until somebody noticed. The form now asks first: "From now on, every new approval assigned to Alice personally goes to Bob, until you end this delegation." Where the delegation starts later, it says from when. **Save without an end date** saves it; **Set an end date** saves nothing, keeps what was typed and puts the cursor in the end field.
- It asks on a new delegation, and on an edit that clears the end. Editing another field of a delegation that already has no end asks nothing. Nothing changes for the data API.
- `@object-ui/plugin-form` exports `FormSaveQuestionContext` (also from `/core`), with the types `FormSave`, `FormSaveQuestion`, `FormSaveQuestionHost` and `FormSaveQuestionProps`: a host can put a question before a record form saves. `ObjectForm`'s own layout and `ModalForm` ask it, on create and on edit. Without a host no form changes.
- A create form placed on a page clears itself after a save. It now keeps what was typed when its submit wrote nothing because the person went back to the form.
