---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): requests that arrive together after a pause write the session heartbeat once

Clause-②: no
Metadata-protocol: none

When a signed-in user came back after a pause of a minute or more, every request the page sent together judged the same old `sys_session.last_activity_at`. With an idle limit, an absolute limit or an organization IP list in force, each of those requests then wrote the heartbeat itself: three requests opening a record meant three writes of the same instant, where the throttle promises one write per session per minute.

Now the first request claims the write before it waits on it, and the others leave it to that one. With no session limit configured, the read that feeds the heartbeat is shared the same way. Every request still checks the idle, absolute and IP-list limits on the row before it reaches the heartbeat, and a session over its limit is still revoked by the request that finds it. A heartbeat write or read that fails drops its claim, so the next request does it again, as before.

Measured on the local CRM with an idle limit set, every statement delayed 25 ms: opening a record after a pause wrote `sys_session` three times before this change and once after it. Nothing an author can write, and no setting, changes.
