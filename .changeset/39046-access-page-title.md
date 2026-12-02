---
'@object-ui/app-shell': patch
---

fix(app-shell): Setup's Positions and permissions page is titled as its navigation entry and drawn for an administrator

Clause-②: no
Metadata-protocol: none

Setup → Access control → Positions and permissions (zh 岗位与权限) opened a page headed 「元数据」 ("All Metadata Types"), the Studio type directory's own title, and each type's tile printed its machine name (`position`, `capability`, `permission`, `sharing_rule`) under its label. It also showed the metadata browser's instruments: lock counts, the per-type state chips (可新增 / 只读) with the sentence that explains them, and the Quick Find hint and palette. The page now carries the name of the entry that opens it, in every locale the Studio strings carry. Its tiles name each type by its label alone, and those instruments are not drawn there. Studio's directory keeps its title, its machine names and every instrument unchanged.
