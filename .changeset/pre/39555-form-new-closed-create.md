---
"@object-ui/app-shell": patch
---

fix(console): a `?form=new` link opens no record form on an object whose generic create is closed

Clause-②: no
Metadata-protocol: none

On an object whose generic create is closed for the user (a better-auth table such as `sys_team`, which serves get and list only), a link carrying `?form=new` opened the record form overlay, which could only draw read-only with its "no permission to create" sentence. The console now reads the create form's own lock before opening the overlay: when it is closed, nothing opens and the param is dropped from the address. Objects whose create is open open the form as before (objectstack#39555).
