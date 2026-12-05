---
'@objectstack/platform-objects': patch
'@objectstack/service-settings': patch
---

fix(platform-objects): Revoke Session and Revoke / Restore API Key are on the record page and the side preview, not only in a row's right-click menu

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator on Setup → Login & Security → Sessions and API Keys.

- **Revoke Session, Revoke API Key and Restore API Key now sit on the record** (`locations: ['record']`, was `['record_row']`). They show on the record page and in the side preview's actions, and stay on each list row: in the row's context menu, and in the selection bar when that one row is selected. A list page draws no control on its rows, so before this an action placed on rows alone was found only by right-clicking.
- **zh-CN: Access Policy names its shared settings as Sign-in Methods does.** The organization page now uses the deployment page's terms and full-width parentheses: 空闲超时（分钟）, 会话绝对有效期（小时）, 每用户最大并发会话数, and 允许的 IP 范围 on both pages.
