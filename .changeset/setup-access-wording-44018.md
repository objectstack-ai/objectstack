---
"@object-ui/app-shell": patch
---

fix(app-shell): Setup's access pages say what a change does in sentences that can be read, and in one set of words.

- The list of who a change affects separates its groups with 「；」 (";" in English), and leaves a space between a Chinese word and an English object name.
- A change of default visibility no longer says that some people keep "what this takes away": it takes no permission from anyone.
- Access Overview and "Check if someone can access" say a default visibility in the same words as Upgrade Notices and the notification: 仅负责人 / 所有人可查看 / 所有人可编辑 (Only the owner / Everyone can view / Everyone can edit).
- Where two objects share a label, the object picker, its answer, the default visibility dialog and its saved message add the app's name.
- After an upgrade renames a position you adjusted, the page of the new name says that the tightening is not in force there and links to Upgrade Notices.

Clause-②: no
Metadata-protocol: none
