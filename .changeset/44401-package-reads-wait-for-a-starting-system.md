---
'@object-ui/app-shell': patch
---

fix(ui): the package list, a package's customizations and the deployment notice wait while the system wakes up

Clause-②: no
Metadata-protocol: none

While a system woke up, Studio said so at the top of the page, and a grey line below said "Couldn't read customizations: HTTP 503". Three kinds of reads went out past the wait that every other metadata read has, and failed at once: the package list and its short form, a package's customizations, and the deployment notice. They now wait for up to 60 seconds like the others, so during the wait only the notice "Waking up your system" is shown.

If the system does not come up in that time, the lines say what they said before. After Retry the package list is read again too, so an error it left on a package's overview goes away.

Creating a customization package, duplicating a package and hiding the deployment notice are still sent once.
