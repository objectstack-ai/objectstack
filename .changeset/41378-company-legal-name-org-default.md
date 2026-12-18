---
'@objectstack/service-settings': patch
---

fix(service-settings): Company's legal name shows the organization's name until it is saved

Clause-②: no
Metadata-protocol: none

In Setup › Company info, the legal name opened empty on an organization that had never saved its company settings, although the organization already has a name. While nothing is saved for it, the `company` namespace's `legal_name` now reads the caller organization's own name (the Name on its Organization record), served as the default (`source: 'default'`); nothing is written until an administrator saves. A saved value wins, and clearing it returns to the organization's name. A caller with no organization of its own reads the name of the organization the deployment derives for it, where one is derived (a single-organization deployment with no wall), and reads it empty where none is; an organization with no name reads it empty as before. If the organization's record cannot be read, the legal name reads empty as before and the service logs one warning naming the setting. No other Company key changes.
