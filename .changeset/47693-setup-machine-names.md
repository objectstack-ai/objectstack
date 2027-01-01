---
"@objectstack/platform-objects": patch
"@objectstack/service-messaging": patch
"@objectstack/plugin-approvals": patch
"@objectstack/service-automation": patch
"@object-ui/fields": patch
"@object-ui/app-shell": patch
"@object-ui/plugin-detail": patch
"@object-ui/i18n": patch
---

fix(console): six places in Setup and App Studio show names instead of stored values

Clause-②: yes (widening)
Metadata-protocol: none

- **Delivery Log and Notification Events** show a notification's topic and channel by name, in the reader's language. The stored value is in the tooltip. A topic that no feature names is shown as stored, muted. The lists of notification preferences and notification templates gain the same names.
- **Approval History** names the people in the comment of an out-of-office hand-over, and says what an overdue request's escalation does and to whom: "Hand over to Mei" where it read `reassign → usr_…`. Names are looked up when the row is shown, so a renamed person reads by today's name. A person who was deleted or may not be read is "an unknown person". The timeline of a request says the same of its escalation. What is stored does not change.
- **Preview Terms**, and the knowledge source fields of search terms and of Knowledge Sync Status, say where to read the source's name instead of how a package's source is spelled.
- **App Studio**: an empty list of a type that is only made in an app says "These come with apps and can't be created here." Another list that offers no New says that it can only be viewed here. The Object column of the form list shows the object's label.
- **Setup pages opened from App Studio** draw the way back as an arrow with its words, also on a phone. On Public Forms it takes the place of the link that creates a form in App Studio.

`notification-topic` and `notification-channel`, until now only the widgets of a form, have a read face over a text field. `approval-note` is a new field widget, on the comment of an approval action. A record page passes the new cell prop `wholeText`, by which that face shows a long note in full there; a list keeps one line.

The Chinese help of a sync run's drift field loses a stray space.
