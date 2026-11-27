# diff-speed-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/phm2468/diff-speed-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/phm2468/diff-speed-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` exports `run(input)`, which returns make.fun's own patch of the case's `{ old, new }` texts — byte for byte the answer makefun-diff gives — and `main.ts` is the driver that reads every case from `/input/cases.json` and writes the answers to `/output/answers.json`. The edit script follows the reference's rule exactly (common prefix and suffix kept, then Myers's greedy search: furthest into the old text on each diagonal, a deletion wins a tie, snakes followed to their end), but the search runs on interned integer line ids with the frontier stored in a flat `Int32Array`, so no path objects are built while searching and the winning path is replayed from the stored frontier afterwards.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=zpha5r25&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
