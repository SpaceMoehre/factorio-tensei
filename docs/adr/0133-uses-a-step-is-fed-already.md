---
status: accepted — refines General Use (ADR 0041, ADR 0042) and ADR 0130
---

# A General Use of a solid a step is fed already is left out

Setup: Py uranium fuel cells at 60/min, u-235 by split yellowcake, a General Use of u-238 by uranium fuel cell (offered by the u-238 left over's "Process" list).

Before: the u-238 is recycled into the fuel cells' step (900/min, 720 by train) without any Use. The Use made a second step taking all of it, its u-235 made here: 9 u-238 a u-235 against 5 taken, so it grew without end. "No rates balance", the chain's rows (the Use's among them) replaced by the error: nothing to remove it with.

What changed:
- **chain.js** `expandChain`: where no rates balance, a General Use of a solid by a recipe a step runs, which that step is fed all it takes of without it, is left out (`leftOut`). One Use at a time. A chain that balances with the Use keeps it.
- **app.js** `drawChain`: a Use left out is said, with a button removing it; the balance error has a button removing each Use it balances without.

Still: two such Uses at once are the error, removed by its buttons.
