---
'@object-ui/plugin-calendar': patch
---

fix(ui): the text on a coloured calendar event can be read on every colour, in both themes

Clause-②: no
Metadata-protocol: none

An event coloured by a color field, or by an option that declares a colour value, always had white text. On a light colour, or on one with transparency, the title and the time could not be read. The text is now white or black, whichever can be read on that colour. A colour with transparency is judged as it is drawn over the calendar, so its text is black in the light theme and white in the dark one where that is needed. A dark colour keeps its white text; a medium one such as `#3b82f6`, on which white was too weak, now has black text. The time on such an event is drawn at full strength.

Named colours, Tailwind classes and the default colour look as before.
