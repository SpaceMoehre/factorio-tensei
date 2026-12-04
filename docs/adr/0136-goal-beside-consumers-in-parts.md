---
status: accepted — refines Parted by Consumer (ADR 0068)
---

# A Goal beside its consumers' take is parted too

Setup: Py stone, stone brick, gravel and sand 60/min each, yellow belts, 32 poles in 116²; 205.7/min (5 machines), 5,742 tiles empty, the Foretelling's room 3.4× that.

Cause: at 6 machines the sand (a Goal, and what the stone brick takes) is 1,049/min on one belt of 900: "one belt cannot chain every machine that makes or takes it". Parted by Consumer left it alone (a step with an output to the train is not plain), and with one consumer it needed two.

What changed:
- **plan.js** `partByConsumer`: a step with side output (a Goal) beside consumers, more than a belt together, gets a part for each consumer making what it takes, the step itself keeping what is left for the train. A fluid byproduct (voided) does not stop it; a belt balancer's producer is left alone (suite tinned-cable-balancer got worse).

| | before | after |
|---|---|---|
| Py stone ×4 goals, 116², yellow belts (auto, 120 s tries) | 205.71/min, 5 machines, 104 s | 218.57/min, 6 machines, 407 s (suite K 20: 205.71 as before) |

Still: rich-clay at 6 machines is 936/min into one stone-brick machine, more than a belt: pathBelts is held to the consumer's machines (1), and a second belt into one machine is not designed; 7 and 8 machines find layouts only with Starvation (no room for soil ×31, water pipes not reaching the soil extractors).
