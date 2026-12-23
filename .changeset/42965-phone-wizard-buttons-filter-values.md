---
'@object-ui/plugin-form': patch
'@object-ui/components': patch
'@object-ui/fields': patch
---

fix(plugin-form, components, fields): the wizard form's step buttons and a filter value's remove button are 44 px tap targets on a phone, and a disabled tags field keeps its tags

Clause-②: no
Metadata-protocol: none

Below the `sm` width, the Cancel, Back, Next and submit buttons of a wizard form are 44 px high. In the filter builder's list of values (the `in` and `not in` operators on a field with no options), the button that removes a value can be tapped in an area of 44 by 44 px that lies over no other control, a value is drawn 32 px high and shortens its text rather than stick out of the box, and the input is 44 px high with 16 px text. From `sm` up these sizes do not change.

A `tags` field that is disabled no longer changes at any width: its remove buttons are disabled and dimmed, and Backspace, Enter, a comma and leaving the input write nothing. Text typed before the field was disabled stays in the input.
