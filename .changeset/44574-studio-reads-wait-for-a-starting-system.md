---
'@object-ui/app-shell': patch
---

fix(ui): the other reads of Studio wait while the system wakes up

Clause-②: no
Metadata-protocol: none

While a system woke up, some parts of Studio and Setup still failed at the first answer and stayed that way until they were opened again: a flow of a read-only package kept a locked switch, and run records, node types, connectors, the switches of packaged positions and permission sets, suggested access, sharing rules, agent runs, the page preview's sample record, datasources and a package's access count showed an error or nothing. These reads now wait for up to 60 seconds like the other metadata reads.

An answer with a meaning of its own, such as a service that is not installed, is still shown at once. Switching, running, testing and importing are still sent once.
