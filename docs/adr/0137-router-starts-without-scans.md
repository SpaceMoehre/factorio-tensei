---
status: accepted — refines ADR 0062 (voids) and the router's searches
---

# A void's start spots from summed free tiles; least of a list in a loop

Setup: Py mechanical parts 2 at 60/min among 99 Fixtures in 236² (42 Sub-Blocks at one machine): the page 17.7/min; here 15/min at 1 machine, every try at 2 machines out of time (200 s tries).

Causes found:
- `Math.min(...starts.map(...))` in router.js `search` (and two heuristics) spread a belt tree's thousands of start tiles as arguments: "Maximum call stack size exceeded" in an attempt at 2 machines. `leastOf` loops.
- A profile of a try at 2 machines: `voidStarts` 24% of the JS ticks, it checked every tile of every spot (w × h) for each of the four turns of the void building over the 236² block. The free tiles are summed once, a spot is free where its rectangle holds all its tiles: 9% of the ticks, 58 → 82 candidates in the same 200 s.

| | before | after |
|---|---|---|
| attempt at 2 machines, 200 s | 58 candidates, out of time | 82 candidates, out of time |
| Maximize 900 s, 200 s tries | 15/min, 1 machine | 15/min, 1 machine |
| fast suite (18 setups) | | the same layout each |

Still: a candidate at 2 machines costs about 1.3 s and the belts of 42 Sub-Blocks find "no path" in a block 3.6× the room the chain needs; `canPipe` (20%), `search` and `distanceField` (13% each) are next. Nothing fits at 2 machines in 200 s tries; the page's 1000 s found 17.7/min.
