# Method Reference Probe

What a built-in method is when it is read without being called (`f = arr.push`), on a real Roku vs. brs-engine.
Written when built-in methods became shared per component class and bound to an instance on first use: the engine
keeps one bound `Callable` per object and method, so a script could in principle tell whether two reads of the same
method return the same value. The probe shows what a device lets a script see.

| Section | What it checks |
| --- | --- |
| `read` / `readIndex` | `obj.method` and `obj["method"]` without a call, on `roArray`, a node and `roAssociativeArray`. |
| `later` | A method read into a variable and called after the same method was read from another object. |
| `equal` | `=` between two reads of one method on one object, and on two objects. |
| `getInterface` / `findMemberFunction` / `interfaceCall` / `objFun` / `interfaceEqual` | The interface helpers. |
| `boxed` / `string` | The same reads on `roFloat` and a string. |

## Run

Device: `./pack.sh`, sideload `method-reference-probe.zip`, connect `telnet <roku-ip> 8085` right after the app
launches (the probe waits 5 seconds before printing), keep the `PROBE|` lines as `device-trace.txt`.

Engine:

```bash
node packages/node/bin/brs.cli.js --root test/simulator/probes/method-reference-probe
```

## Results (Roku Ultra, OS 16.0.4 build 853, 2026-12-08)

- **A device never hands a built-in method to a script as a value.** `f = arr.count` (also on `roFloat` and on a
  string) is a runtime "Syntax Error" (error 2). On a node, `n.getChildCount` without a call is a field read and gives
  `invalid`; so does `n["getChildCount"]`. On an `roAssociativeArray` both forms are an element read (`invalid`).
- So there is nothing to call later and nothing to compare: the identity of a method value cannot be observed on a
  device. The two `equal.*.node` lines are `invalid = invalid`.
- `GetInterface`, `FindMemberFunction`, `obj.ifX.method()` and `ObjFun` agree with the engine. (`interfaceCall` and
  `objFun` print 1 where the engine prints 2 only because the engine's `later.array` push succeeded.)
- Comparing two interface values is a Type Mismatch (error 24) on a device.

## Engine differences (all older than the shared method tables, unchanged by them)

- The engine returns a `Function` for `obj.method` on components other than `roAssociativeArray`, bound to the object
  it was read from; calling it later works, two reads on one object compare equal and reads on two objects do not.
  `engine-trace.txt` is identical before and after methods became shared per class.
- The engine compares interface values as `false` instead of raising a Type Mismatch.
