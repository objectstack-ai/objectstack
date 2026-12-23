---
'@objectstack/verify': patch
---

fix(verify): `objectstack verify` writes a real unit code into a field that holds one

Clause-②: no
Metadata-protocol: none

`objectstack verify` wrote `verify-sample` into every text field. The engine admits only a unit code in a text field that declares `unitConfig: { unitMode: 'code' }`, and in the text field a quantity names in `unitConfig: { unitMode: 'record', unitField }`, so an app that keeps quantities in units failed its own verification with `ERR_UNIT_CODE_UNKNOWN`, over a value the tool had made up. Every object that required such an object was skipped too, and its row-level-security proof with it.

- **The sample is a standard code.** It is `H87` (piece) when no dimension is declared, and a unit of the declared `unitDimension` otherwise. Where two quantities ask one unit field for different dimensions, no code fits: the object is reported as not exercised when one of the fields is required, and the fields are left out when none is.
- **The row-level-security probe leaves unit codes alone.** It takes another text field, or reports that the object has none. In `deriveCrudCases`, the assert of such a field carries `type: 'unit-code'` instead of `'text'`.
- **A quantity whose unit code only the app may fill** (a `readonly` unit field left blank, `ERR_UNIT_CODE_REQUIRED`) is `needs-fixture`, no longer `create-failed`. Every other unit refusal still fails the run.
