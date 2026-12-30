---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/trigger-record-change': patch
'@objectstack/runtime': patch
'@objectstack/core': patch
'@objectstack/metadata-core': patch
---

fix(service-automation)!: a flow works on a row a person sent only if that person may read it, where it hands the row's id to another flow too

Clause-②: yes (narrowing)
Metadata-protocol: semantic — a `subflow` or `map` step that is already written fails where it hands on the id of a row its person cannot read: `called-flow-input-is-a-readable-record`

<!-- adr-0087: registered called-flow-input-is-a-readable-record -->

**BREAKING** for flows with a `subflow` or `map` step.

- **The ids a step hands on.** Before a `subflow` or `map` step starts the flow it calls, everybody who supplied values to the run must be able to read each row whose id the called flow reads from its input: by `objectName` on the input, or by a step that reads it, or a variable an `assignment` sets to it, as the id of a row of a literal object. The id may stand inside the value, as a member or an item of a list. One row that is not delivered fails the step with `RECORD_NOT_FOUND`. Where the called flow and every flow it calls run as the user, each reads the row as that user, so the run's own user is not asked, unless one of those flows holds an `approval` or another step only its own service continues. A scheduled run is not asked either.
- **A flow that another flow's write starts.** Its values were supplied by those who supplied them to that run, and not by the one who only approved it.
- **An item's own `id` in a `map` without `itemObject`.** The step fails only where it hands that `id`, or a value made of it there or in a variable set before, on to a flow that runs as the system, or calls one, and nothing in the called flow shows its object. Before, any item with an `id` failed it.
- **When a `map` computes its inputs.** It computes the `input` of every item before the first one starts, so what an item's flow changes is not seen in the `input` of a later one. After a pause it computes them again for the items that are left.
- **The start of a flow that calls itself**, directly or through another flow, and hands its inputs on under each other's names. The person who starts it must be able to read each row whose id it reads from an input in any of those calls.

What stops, and what to do instead:

- **A step that hands on the id of a row its own flow read as the system, and the person who started the run cannot read.** Start the flow on a schedule, or let the called flow, which runs as the system, find the row itself.
- **A step that hands on an id from a field of a row the person can read, which names another row they cannot read**, such as the account of an order. Hand on the id of the row they can read, and let the called flow read the other id from it.
- **Server code that starts or resumes a run with values and names no user.** The run hands on no record's id. At a start, pass the user's `userId`, or `startedBySystem: true` for a run no person asked for. At a resume, pass `suppliedBy(signal, [{ kind: 'person', userId }])` from `@objectstack/core`.
- **A host, or a test, that builds an `AutomationEngine` itself.** Such a step fails there until the host says how rows are read: `engine.setItemRecordReader(...)`. The automation plugin does so.
- **An id written as a literal in the step's `input`.** The step now runs only for a person who may read that row. Write the id in the called flow instead.
- **A called flow that compares such an id with a number.** A whole number arrives as its text where somebody is asked, and as a number where nobody is, such as in a scheduled run. Convert it with `int()`, which holds in both.
- **A value that is no text and no whole number where the called flow reads a record's id.** Hand on the id, not the record.
- **A called flow with six or more loops that share one item name and walk members of its item**, where a step reads ids through that name. Give each loop its own `iteratorVariable`.
- **A called flow of the person's own that holds an `approval`** and reads an id they cannot read. Hand on the id of a row they can read.
- **A called flow that sets a variable to a member of itself in a loop** (`cur` to `cur.parent`) and reads an id from it, that nests loops deeper than 32 levels, that hands an input through a chain of more than 128 variables, that sets many variables in a row each in several ways, or that has, together with the flows it calls, thousands of loops, variables and calls that hand such values on. Split a flow of that size. Otherwise read each level with a step of its own, or hand on the id of the row.
- **An item of a `map` whose `id` is neither text nor a whole number**, where the step computes an `input` and the called flow runs as the system. Give the item an `id` of one of those kinds, or none.

`objectstack validate` has a new warning, `flow-called-input-object-missing`: a step hands a record's id to a flow that runs as the system or holds an `approval` and shows no object for that input. Set `objectName` on it. A second one, `flow-called-input-not-followed`, says where the called flow reads ids at more places than are checked, so the step fails.
