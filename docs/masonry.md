# Brickwork and plaster

The wall is 1,030 mm wide, 440 mm high and 120 mm deep. Six staggered courses contain 27 brick units. Courses with four 250 mm bricks alternate with courses bounded by two 120 mm half bricks. The 10 mm bed and head joints are divided into 44 mortar elements. The wall can be bare or coated with 10 mm of plaster. The front coating uses 52 × 22 cells.

A separately plastered brick has coating grids of 25 × 7 on the long sides, 25 × 12 on top and 12 × 7 at the ends. The model tracks adhesion separately from the volume of coating that remains.

## Moisture paths

The masonry model first conditions the materials for 60 days. Scenario porosities are about 32% for lime mortar, 19% for cement mortar and 23% for ceramic. Neighbours, intact joints and adherent plaster shield parts of the surface. Where the plaster debonds, the newly exposed area receives more rain. The wall stores histories at 60 intervals of the climate year.

## Loads and loss of support

Weight passes down through the surviving contact area. Local exposure A reduces the model's allowable compressive stress according to

```text
f = f0 exp(-4.2 A)
```

The initial values are 0.73 MPa for lime mortar and 2.25 MPa for cement mortar. The nominal dry densities for brick, lime mortar and cement mortar are 1,800, 1,620 and 1,910 kg/m³ respectively. Contact strength and bond fracture energy are separate inputs. Forces depend on both strength and remaining area.

A joint can retain some material after losing the ability to support a brick. Surviving joint geometry follows the adjacent faces. When support is lost, the solver evaluates remaining contacts before moving the affected bodies. See [local erosion](erosion.md) for surface changes and [gravity](gravity.md) for the short motion episodes.

## Comparisons

Keep the seed constant and change only the binder. Then compare a bare wall to one with lime or cement plaster. Look for changes in wetting, local loss of support and which joints carry the next course. The simulation responds to geometry and load history. It cannot certify a real wall.

## Further reading

- [Ramirez et al. on hygrothermal properties](https://doi.org/10.1016/j.buildenv.2021.108256)
- [Lime renders under weather cycles](https://www.mdpi.com/2412-3811/3/3/34)
- [Water transport, ice and salts](https://doi.org/10.1016/j.conbuildmat.2011.10.059)
- [Freezing tests on brick walls](https://www.sciencedirect.com/science/article/pii/S0950061815003359)
- [Modelling masonry contacts](https://www.osti.gov/servlets/purl/966219#page=9)
- [Bui and Limam on loss of support](https://webapp.tudelft.nl/proceedings/cst2012/pdf/bui.pdf#page=4)
- [Clinker masonry bond tests](https://www.mdpi.com/1996-1944/16/6/2171)
