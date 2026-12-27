# Reproducible simulation audit

Use Node.js 22 and install dependencies with `npm ci`. The numerical analysis runs locally without AI or a network service.

```sh
npm run audit -- --full
npm run audit -- --case wall-sahara-cement-lime --seed 17465
npm run audit -- --full --report
```

The base set contains 36 combinations. The full set covers six climates and twelve specimen configurations per climate, including the two plaster types and six mortar and finish combinations for the wall. The default seed is 17465. Set `--jobs` from 1 to 12 to control worker count.

Reports default to `test-results/audit/<seed>/` with a separate directory for the base matrix, full matrix or selected case. Use `--out` for another destination. Repeating a run in the same folder replaces matching results. To compare builds, use different output folders and point `--baseline` at the previous report directory. Use `--report` to rebuild pages from existing results.

## Reading the reports

Open the report's index.html and filter by climate, specimen or flag. A case page links to individual frames and exported experiments. Summary data lives in summary.json. Each case file contains the configuration, build digest, ordered frames and replay mismatches. Reproduce a case using the same source revision, dependencies, seed and case identifier.

Heights and coordinates are in millimetres. Masses are in kilograms. Numerical geometry excludes vegetation, snow and shader effects. A time to fall below half the peak or 1 mm is the first sampled observation below that threshold.

| Check | Interpretation |
| --- | --- |
| Mass balance | Compare the initial inventory with surviving bodies, deposits, soil and exports. |
| Rewind | Revisit the same date and compare the computed states. |
| Height | Check the top body, its tilt and its centre before interpreting a high corner. |
| Contact | A cell centre within another solid suggests penetration. Edge-only contacts can escape this test. |
| Surface step | Inspect changes in the loose bed around an episode. Separate changes in visible height from changes in support. |

A flag requests inspection. A mass residual or replay mismatch indicates a different class of problem from a high rotating corner. Multiple flags can refer to the same event.

## Motion checks

- `node tests/supportSweep.mjs` measures six seeds under six selected conditions. Outputs go to `test-results/support-sweep` unless overridden with `--out`. This is a targeted sample. It cannot estimate a real failure probability. Read [the reaction and margin definitions](gravity.md).
- `node tests/contactSweep.mjs` checks five historical contact cases at the original date and through the nearest corresponding episode. The strict check can stop if the chronology has moved. Add `--follow` to inspect shifted events separately. The output marks those cases as shifted.
- `node tests/bedSweep.mjs` checks the bed at 60 Hz through motion episodes, including the final partial step.

For a suspected collision, inspect the pair identifiers and neighbouring ticks. For settlement, inspect the maximum motion of the same contact vertices over the final observation window. For a sudden surface peak, compare local surface changes with the amount of newly deposited material.
