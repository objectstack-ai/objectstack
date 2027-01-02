---
"@objectstack/cli": patch
---

fix(cli): a package made in Studio is known on a remote libSQL database too

Clause-②: no
Metadata-protocol: none

While an installed app could not be read, `os migrate security-catalog-overlays` and `os migrate protocol` ask the table `sys_packages` which packages were made on this environment. On a remote libSQL database that read was refused without a word, so such a package counted as not known: its permission sets were kept and its forms held the switch. It is now read there as on a local file. When the table exists and cannot be read, the run says so on stderr, with the reason.
