---
status: accepted — refines Inserter Clock (ADR 0020)
---

# Inserters fast enough for their clock

The user's bug: a long inserter's swing through 180° takes longer than a fast inserter's. An Inserter Clock enables one swing a pulse; where the pulses come faster than the swing takes, the inserter is still turning at the next one and misses every second, so it needs a second inserter.

Cause: the clock runs at the machines' full speed (ADR 0020: the Count is rounded up, the machines run below it), but the inserters were counted for the plan's rate. Py stone, brick, gravel and sand (116², yellow belts): 10 long-handed inserters had a clock 1.25 times what they swing, one fast inserter 1.04 times, in a layout of 86 inserters.

What changed:
- **setup.js** `setupFrom`: `logistics.clocked` where a signal is chosen for any clock.
- **design.js** `context`: `env.clocked`; each Sub-Block keeps its full speed (`fullSpeed`, the plan's headroom before the spare speed narrows it).
- **core.js** `slots` and the side belt's `fits`: with `env.clocked`, the inserters a belt needs are counted for the demand times `fullSpeed`, not the plan's.

| | before | after |
|---|---|---|
| stone/brick/gravel/sand 116² inserters over their clock | 11 of 86 | 0 of 91 |
| same setup rate | 218.57/min | 218.57/min |

Still: a page that gets its first signal after a layout shows the old inserters until the next build; the Output Drop's supporting inserters keep the plan's lane share (their clock is what the drop leaves).
