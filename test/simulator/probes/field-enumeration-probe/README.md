# Field Enumeration Probe

In what order a node lists its fields, and whether using a field changes the list, on a real Roku vs. brs-engine.
Written when built-in default fields became one shared `Field` per node class until a node writes, observes or links
them: the list of fields a script sees must not depend on which fields a node has already used.

| Section                     | What it checks                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| `<type>.fresh`              | A new `Node`, `Group`, `Rectangle` and a custom component (`ProbeItem`, three interface fields).   |
| `<type>.touched`            | The same node after reads, writes and an `observeField`, in an order unlike the declaration order. |
| `<type>.added` / `.removed` | After `addFields`, `addField` and `removeField`.                                                   |
| `content.*`                 | A `ContentNode` before and after metadata fields are written.                                      |

Each section prints `count()` three ways, `keys()`, the keys of `getFields()`, `for each` over `getFields()`,
`items()` and `getFieldTypes()`.

## Run

Device: `./pack.sh`, sideload `field-enumeration-probe.zip`, connect `telnet <roku-ip> 8085` right after the app
launches (the probe waits 5 seconds before printing), keep the `PROBE|` lines as `device-trace.txt`.

Engine:

```bash
node packages/node/bin/brs.cli.js --root test/simulator/probes/field-enumeration-probe
```

## Results (Roku Ultra, OS 16.0.4 build 853, 2026-12-08)

-   **Using a field never changes the list.** For all four node types the `fresh` and `touched` sections are identical
    line for line: same count, same names, same order in every form. A device enumerates from the node type, not from
    what the node has used so far.
-   `count()` and the names agree with the engine in all 18 sections.
-   `keys()` and `items()` list fields in declaration order with the most derived type first and the `Node` fields last
    (`visible, opacity, ..., id, focusable, focusedChild, change`); fields added at run time follow, sorted by name
    together with a custom component's interface fields. `keys()` is an `roList`.
-   `getFields()` and `getFieldTypes()` are associative arrays: `keys()` on them is sorted, `for each` over them walks
    in the hash order of an associative array (not sorted, not declaration order, stable between nodes of one type).

## Engine differences (all older than the shared default fields, unchanged by them)

-   `keys()` on a node returns a sorted `roArray`, and `items()` is sorted too, where a device uses declaration order
    and an `roList`. `ContentNode` `keys()` gives `focusedchild` in lower case.
-   `for each` over `getFields()` walks in the order the node holds its fields (`Node` fields first), where a device
    walks in hash order. A script cannot rely on either.
-   `engine-trace.txt` is identical before and after default fields became shared per class.
