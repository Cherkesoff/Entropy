# How Entropy models ageing

To isolate a single change, use the same material and specimen number in two windows. Change only the ground, rainfall or another climate setting in one window. The seed fixes spatial variation within the sample. Branching retains the exposure already accumulated at the selected date.

The default block is 250 mm along X, 65 mm along Y and 120 mm along Z. It rests on a horizontal surface. The coefficients illustrate mechanisms and have not been calibrated to a specific batch of material.

## The weather clock

Time zero is 1 June at 15:00. A synthetic year contains 4,380 two-hour intervals. Values between steps are interpolated. Minute-level scrubbing changes the point sampled on this curve, without adding weather observations. The same 365 days repeat, including the timing of storms and frosts.

- The temperature limits apply to air. A sunlit face may exceed the upper limit.
- Latitude, day of year, time of day and clouds affect direct radiation.
- The total water equivalent of rain and snow matches the annual precipitation setting. Wind exposes the sides. Excess water runs off when pore storage fills.
- Snow stores water, insulates the upper face and releases water on melting. Ground wetness responds to weather and the selected surface.

At high playback rates the calendar can skip whole years while visible seasons advance smoothly. Wind and camera motion use screen time.

## Heat and water in fired clay

The model warms up over the final 45 days of the preceding year with damage disabled. It advances heat and water on 5 × 3 × 4 finite volumes. Adjacent volumes exchange heat and moisture. An internal water flux is subtracted at one end and added at the other. Boundary fluxes account for the difference between exposed faces and contact with the ground.

A second grid samples these results on 50 × 13 × 24 cells at 5 mm spacing. It resolves local variation in pore space and resistance. These 15,600 cells do not represent 15,600 independent weather solutions.

| Field | Interpretation |
| --- | --- |
| Temperature | Local material temperature in °C |
| Length change | Thermal change over the nominal 250 mm gauge relative to 20 °C |
| Water | Liquid and frozen water as a fraction of available pore space |
| Ice | Frozen portion of the same volume, in water equivalent |
| Stress | Scalar estimate in MPa from nonuniform conditions |
| Damage | Accumulated irreversible degradation |
| Porosity | Initial pore fraction plus the contribution from damage |
| Volume loss | Fraction of the original cells that have crossed the removal threshold |

Averages of temperature, water, ice, stress and porosity cover surviving material. Their values can shift when a weak region disappears. A freeze count alone does not capture how much water was present.

## Damage, fractures and support

The model accumulates a dimensionless exposure dose in each volume. Given the local adjusted dose A, the clay damage law is

```text
dD/dA = (1 - D) (1 + 2D)
D(A)  = (1 - exp(-3A)) / (1 + 2 exp(-3A))
```

A cell is counted as lost at D = 0.8. The renderer smooths the transition. A seed-dependent graph represents bonded regions. Loss of connections can detach a chip or split an existing fragment. The interface lets you replay the separation and subsequent motion. The geometry of a section cut has no effect on physical support.

Single-block motion integrates translation and rotation at 240 Hz. Masonry uses a [separate solver](gravity.md). Transport coordinates remain tied to the original sample, so the model cannot reconstruct every new thermal boundary after a fall. The scalar stress field is unsuitable for structural design.

## Time travel

Whole years contribute their integrated exposure. A partial year contributes the corresponding prefix. Changing climate starts another segment with the existing dose. The event picker focuses on the chosen break while the timeline retains the current camera. The [material inventory](inventory.md) accounts for debris during a seek.

## Checks to try

1. Cut vertically through a block on a June afternoon. Compare the upper and lower temperatures.
2. Jump to a storm. Rewind several hours and compare the moisture profile.
3. Compare a cold wet year to one with no precipitation.
4. Branch the experiment. Check that the damage maps agree at the branch point before changing a climate setting.

See [birch](birch.md), [concrete](concrete.md), [steel](steel.md), [masonry](masonry.md) and the [audit guide](audit.md) for material-specific assumptions and tests.

## Further reading

- [USDA Wood Handbook, chapter 4](https://research.fs.usda.gov/download/treesearch/62243.pdf)
- [Silva Fennica, page 40](https://silvafennica.fi/pdfMono/1#page=40)
- [Brischke and Rapp on wood moisture and temperature](https://research.uni-hannover.de/en/publications/dose-response-relationships-between-wood-moisture-content-wood-te/)
- [USDA Wood Handbook on surface weathering](https://www.fpl.fs.usda.gov/documnts/fplgtr/fplgtr190/chapter_16.pdf)
- [Brick Industry Association on volume changes](https://www.gobrick.com/media/file/18-tn18.pdf)
- [Field observations of brick masonry](https://pmc.ncbi.nlm.nih.gov/articles/PMC6479985/)
- [Mensinga on frost resistance of brick](https://uwspace.uwaterloo.ca/items/a31db3fe-29fc-4e24-bff9-9aa35cdedaf7)
- [Salt weathering in a coastal environment](https://nhess.copernicus.org/articles/5/465/2005/nhess-5-465-2005.pdf)
- [Exposure and durability in building materials](https://doi.org/10.1016/j.buildenv.2024.111399)
