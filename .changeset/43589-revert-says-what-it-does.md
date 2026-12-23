---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): "Revert to last publish" says what it discards and what stays

Clause-②: yes (widening)
Metadata-protocol: none

The confirmation of "Revert to last publish" said that every change made since the last publish is discarded and that the package goes back to its last published version. That was wrong. The action discards only the changes that are not published yet. Whatever is already live stays, including changes that went live when you saved them.

The confirmation now says how many unpublished changes will be discarded, that they cannot be recovered, and that what is live stays as it is. The message after the action, and the reason shown when the button is greyed out, now speak of unpublished changes only. The note on the Publish history tab says that changes saved live are not listed there.

Only the texts change, in English and Chinese. The Studio language pack gains two text keys: `engine.studio.packageMenu.revertDescriptionOne`, for one change, and `engine.studio.packageMenu.revertDescriptionUncounted`, for when the number is not known yet. The action does the same as before. Nothing to migrate.
