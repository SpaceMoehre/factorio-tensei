---
status: accepted — refines ADR 0072 (Filling's least) and ADR 0134's neighbours
---

# Filling goes below a quarter machine where nothing fits yet

Setup: Py oleochemicals 60/min, 32 poles in 116² (rennea plantation mk02 with 60 modules, 45 machines at one oleochemicals machine in a 260×95 stack). The page: "no room for rennea in the city block".

Cause: Maximize's tries 1, 0.625, 0.3125 machine all found no room; Filling's last step is a quarter machine (`least`), so it ended with nothing. The goal's rate is a fortieth of a machine's: placement alone fits at 0.1 (rennea ×5, 37×53), the try at 0.1 fits in 1.3 s, valid, starving 0.

What changed:
- `maximize.js` `planner` Filling: where no Count fits yet (`lo` 0), the fewest step is a tenth of `least` (it already was a tenth of the highest that fit where one fit).

| | before | after |
|---|---|---|
| Py oleochemicals 116² (page budget) | none fit | 656.25/min, 1 machine, valid, starving 0, 121 s |
| suite K 20 | | 562.5/min, 29 s |

Suite: fast tier, all 18 setups the same layout (the step only runs where nothing fit); new setup oleochemicals-116.

Still: a failing setup now tries 2 to 5 counts more (mox fuel cells: 164 s more, still nothing: 25 Sub-Blocks fail to route at 0.039).
