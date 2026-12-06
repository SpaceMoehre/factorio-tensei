---
status: accepted — refines Recycled Byproducts with valves (ADR 0062)
---

# A valved fluid the biggest maker covers short is topped up by another maker, not by train

The user's bug: Py nuclear sample 60/min (pu-238, antimony phosphate loop): purex concentrate 1 was both in "By train" and in "Leaves by train", 17227.29/min each.

Cause: the Recycled Byproducts pass takes a fluid from the one step making most of it (chain.js `makers[0]`). The scrubber (`* > sb-phosphate-2`, purex-antimony-void) takes 51681.88/min; the antimony phosphate step makes 34454.59 and is recycled whole through valves. The rest, 17227.29, stayed a train import (`topUp` from that step's pipe), while the `* > sb-oxide` Use, also antimony phosphate, makes exactly that much of the same fluid, which left by train as its byproduct.

What changed:
- **chain.js** `expandChain`, Recycled Byproducts: where the biggest maker covers a valved fluid short (not a Closed Loop) and a further maker makes at least the rest, the rest comes from that maker (`recycled` entry with `topUpOf`: the first maker, `into: [it]`, no overflow) and the train input is dropped. The first maker's entry gets `topUp[item] = { from: that entry, rate }` in `valvesOfStep`; its `byproducts` entry goes (the recycled rate is subtracted). The flows already join a top-up valve from an entry (ADR 0062), so no layout code changed.
- **app.js**: the step's line reads "…into its top-up valve" for such an entry.

| | before | after |
|---|---|---|
| purex concentrate 1 by train | 17227.29/min | none |
| purex concentrate 1 leaving by train | 17227.29/min | none |
| side input / output of it in the flows | in and out | neither |

Test: tests/valves.test.js (fixture `purex-loop.json`, the user's setup).

Still: where no one maker makes all the rest, the train brings it as before (a top-up valve has one source). Not laid out: nothing of this setup fits here yet (log-wood: every design starves, 126/min short), so the valve join is checked in the flows, not in a layout.
