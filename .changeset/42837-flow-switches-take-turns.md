---
'@objectstack/service-automation': patch
'@objectstack/objectql': patch
---

fix(service-automation, objectql): two opposite on/off switches of a flow or an action sent together leave the stored switch and the running server on the same state

Clause-②: no
Metadata-protocol: none

A switch of a packaged flow or action writes its activation row and then moves the running state. Two switches sent together could be committed by the database in one order and answered in the other, so the stored row and the running server ended on different switches until the next switch or a restart; a flow stored as off could still run. Switches of one server process now take turns, and the later one decides both.

Two more effects of the same change. Two switches of an item that had never been switched before no longer race to insert its first row, where one of them was refused as a duplicate. And switching a flow on while the subflow it calls is being switched off is refused as it is when the two arrive one after the other (409), instead of both passing.

The order holds within one server process. Several replicas of one deployment still do not tell each other about a switch.
