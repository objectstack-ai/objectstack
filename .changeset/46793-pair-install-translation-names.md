---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection): after an app's customization is installed elsewhere, a name changed there in one language is seen, and an install shows the names of its file

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill says how an install names the items of a package it stores

An export of an app's customization package (`ID.custom`) carries the names an administrator gave in one language without the names of their items. `POST /api/v1/marketplace/install-local` stored all of them in one item named after the package and the language (`crm_custom_zh_cn`), while Studio stores a rename under what is renamed (`crm_account_fields_zh_cn`). Translations of one language merge in the order of their item names, so whether readers saw the file's name or the renamed one hung on the alphabet, and a rename could be saved and never shown.

- **An install now uses Studio's names**: one item for each object and language, and one for each view, dashboard, report, page, dataset and app menu. A later rename in Studio replaces the file's name, and an install replaces a name held under the same item, on whichever side of the package's name it sorts. A group Studio has no item for (`messages`, `picklists`, `flows` and the rest) stays in the item named after the package. A thing the file gives no text for, such as a rename that was made and then cleared, is not written, so the item held here keeps its texts.
- **The item an earlier install left is taken over.** The next install whose file gives a text in the language writes the file's texts under Studio's names and removes the old item; the answer's `note` says so. An install that fails half way leaves it as it was. An export that carries no text of the language leaves it alone, also where it names the language and holds nothing in it. When only the removal fails, the install succeeds, the old item stays without texts, and `note` says that too.
- **What an install takes away is named.** Each held text that the file does not carry, in the item it replaces or in the one it takes over, is listed in `replacedTexts`, with a sentence in `replacedTextsNote`: the two keys an install of the organization customization package answers. Both are absent when nothing is lost.
- **An item named by hand**, such as `zh_cn`, is neither renamed nor removed, and still wins where its name sorts later.

An install of the organization customization package stores the names of a view on Users or Organizations in the view's own item too (`sys_user_all_view_zh_cn`), as Studio does, and does not write an object or a view the file gives no text for.
