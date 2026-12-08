---
'@object-ui/app-shell': patch
'@object-ui/layout': patch
'@object-ui/i18n': patch
'@objectstack/spec': patch
---

fix(console): clean up the Studio view editor's form-view leftovers, the retired package-less scope's references, and the sidebar's icon and colour resolvers

Clause-②: no
Metadata-protocol: none

- The Studio view editor and the runtime view-config panel edit list views only, as a `view` holds since protocol 19 (ADR-0159 D7). The view inspector's form branch (the form-layout type picker, the form-variant schema and the required-field-in-a-gated-section Save gate, which only a form held in a view could reach) is removed, with `toInlineFormType` and the unused studio string `engine.viewPreview.formFailed` and the `engine.inspector.view.gatedRequired.*` strings. A form is edited as a `form` item.
- A record create or edit's chrome (`resolveRecordFormChrome`) no longer goes through the named-form-view reader that nothing called with a form; it gives the host's own buttons, labels and layout as before.
- The metadata list drops the `emptyListHint` host member that nothing set since the package-less Studio scope retired; two changes-panel comments that described that scope now say who narrows the list today.
- The sidebar's icon and colour resolvers (`useNavTargetIcon`, `useNavTargetColor`) answer as of the render that made them, as the label resolver does: an object's tile drawn before its read lands takes the object's colour once it lands, instead of staying gray. `NavTargetLabelResolver`, `NavTargetIconResolver` and `NavTargetColorResolver` (`@object-ui/layout`) now state that a resolver's answers are fixed for its identity and that it may keep them for its own lifetime only.
- `@objectstack/spec`: the protocol-19 semantic entry `internal-record-forms-not-loaded` no longer names the lint rule retired in that protocol in its acceptance text, and the `form` liveness note for `buttons` names the console form page's `readFormButton` as the reader, no longer the removed named-form chrome reader.
