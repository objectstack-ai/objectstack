---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

Studio: two corrections in "Sync external data".

- The column picked on the last step to say that a record was deleted is now checked for its name, also when it is not brought in as a field. A table's sync keeps that column on its source object, so a field renamed to the same name was refused only on Create, with a long English text. The wizard now says so in the console's language below the picker, and Create waits until another column is picked or the name is changed on the step before.
- A name is now held only where the publish refuses it. A web service's field may be called "Owner", and so may a table's own `owner_id` column.
- In the customization package of an app made of several packages, the list of services now also holds those that come with the app's other packages. The server accepted them already.
