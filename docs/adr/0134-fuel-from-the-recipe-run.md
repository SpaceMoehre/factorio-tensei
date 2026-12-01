---
status: accepted — refines ADR 0130 and Recycled Byproduct (ADR 0035)
---

# A byproduct of a recipe on the way is taken before a Use's and the train's

The user's rule (earlier): byproducts have priority over train or production.

Setup: Py coal dust at 60/min off the coke quenching, 32 poles in 116²: redhot coke made, fuelled by coke, also made by the quenching; General Uses of the coke (to coal gas, then syngas) and of the coal (redhot coke).

Before: "no layout without starvation fits 15/min". The quenching was two steps, one for coal dust, one for the redhot coke's fuel, both both feeding steam into the boilers' pipe through valves; the coal Use got 1473 of its 1564 steam/min.

What changed:
- **chain.js** `expand` `visit`: the same-recipe rule of ADR 0130 counts the steps on the way here too, not only those done: the coke is the quenching's byproduct.
- **chain.js** `expand`: a solid a General Use takes all of, from Goals' steps, that a step would bring by train, goes to that step first, the Use the rest (its row less what the step takes; given up where less than nothing is left). A Recycled Byproduct pooled off the source's belt.
- **layout/compose.js** `prepare` `withTaps`: a belt of an Internal Path none of which goes on to the train brings what is tapped off it, of an item its consumers take, too; without, it was planned 3.9/min short and every layout starved.

Py coal dust, 116², page search:

| | coal dust | goal machines | note |
|---|---|---|---|
| before | 0 | – | |
| one quench step, fuel by train | 534.62/min | 12 | not built so: the user's rule |
| fuel off the quenching's coke | 415.97/min | 9 | valid, starving 0, 109×110 |

Suite (full): coal-dust-116 new, 351/min at K 20; every other setup the same layout (ungated, `withTaps` lost perylene 3300 → 2700/min and left titanium plate starving). Every other setup's and fixture's chain the same step by step.

Tests: byproduct-loops.test.js: one quench step, the fuel off its coke before the Use's; the belt brings the tap's too.

Still:
- The fuel's belt costs 3 quench towers: past 9 "no room".
- Two steps of a recipe both feeding one fluid by valves (the cause above) can still starve where two Goals or a Use make them.
