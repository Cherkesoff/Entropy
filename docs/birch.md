# Bare birch

The specimen represents bark-free silver birch (*Betula pendula*). The grain follows X. The volume contains 15,600 cells. The climate uses the same weather generator as the mineral materials, but the wood has distinct moisture, dimensional and damage rules.

## Drying and decay

Heat and moisture advance every two hours. End grain and side faces exchange water at different rates. Shrinkage is directional, so a change in moisture can open a longitudinal check without implying fungal decay. Warm, wet exposure raises a separate decay dose A. A dry period slows new decay without repairing existing damage.

| Quantity | Scenario function |
| --- | --- |
| Colonized fraction | 1 − exp(−3.2 A) |
| Bond strength remaining after decay | 0.012 + 0.988 / (1 + (1.1 A)²) |

Summary values average the surviving material. If the most decayed fibres fall away, the mean remaining strength may rise without any recovery of individual bonds.

## Fracture direction

Elongated fibre bundles share a graph of contacts. Bonds that cut across bundles resist separation more strongly. The weak interface and its distance from the end grain affect how a check appears. The visual width is illustrative. It does not determine the separation time.

At a separation or climate change, the model estimates dry mass and support reactions under the fragment. Existing [organic matter in the ground](inventory.md) can affect conditions near the lower face.

The model does not resolve species-specific fungal growth. Surface colour, loss of solid volume and loss of strength are distinct. See `tests/birchDecay.test.mjs` for branching and load checks.

## Further reading

- [USDA Wood Handbook on decay and strength](https://www.fpl.fs.usda.gov/documnts/fplgtr/fpl_gtr190.pdf#page=143)
