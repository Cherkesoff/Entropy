# Debris below a wall

Bond failure and deposition happen at different times. Material released above the ground must first fall. The simulation spreads the arriving volume over a finite interval so the visible bed does not rise instantaneously to the top of a falling piece.

## From source to height

Each deposit is distributed to the four nearest grid nodes. The wall grid has 83 × 53 nodes at 16.5 mm spacing. The release location and fall height affect the spread. A joint can shed material on both sides.

| Source | Chips and gravel | Sand | Dust |
| --- | ---: | ---: | ---: |
| Brick | 59% | 34% | 7% |
| Mortar | 14% | 64% | 22% |
| Plaster | 21% | 54% | 25% |

The sum of loose volumes divided by cell area gives the local thickness. Redistribution accounts for ground elevation, loose material and solid obstacles. Excess slope moves material to adjacent nodes while preserving mass. The outer boundary has zero height.

## Interaction with the wall

A release from eroded ceramic originates at the affected cell. The bed updates during collision episodes and between them. The mechanical solver samples the support surface under the fragments. Subsequent erosion, compaction and redistribution can reduce the support height.

Wind moves mobile dust and sand differently. Fines can enter the soil store. Weather continues to act over long intervals. The grid represents a surface layer and a soil fraction. It cannot resolve the trajectory of every grain or the stratigraphy of a real site.

## Further reading

- [Tafesse et al. on recycled material](https://doi.org/10.4334/JKCI.2020.32.6.583)
- [USACE sediment transport reference manual](https://www.hec.usace.army.mil/software/hec-ras/documentation/HEC-RAS%202D%20Sediment%20Technical%20Reference%20Manual-v6.4.1.pdf#page=85)
- [USDA guide to wind erosion](https://infosys.ars.usda.gov/WindErosion/publications/pdf/mf2860.pdf)
