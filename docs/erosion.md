# Local weathering in a wall

A full brick contains 14 × 5 × 8 cells and a half brick contains 7 × 5 × 8. Together the 27 units contain 13,440 cells. The local calculation starts from the [masonry climate model](masonry.md) and adjusts the exposure of individual faces.

## Exposure

- Edges and corners receive water from several directions. Ground contact affects the underside.
- Neighbours shield faces. The overlap of successive courses changes which parts of a bed joint are protected.
- Attached patches of plaster shield the corresponding parts of the front face. Detachment exposes the underlying ceramic.
- The seed fixes spatial variation in wetting and resistance. Local saturation adjusts progressively after exposure changes.

## After a fall

Loss of a support, a change of coating, a change of pose or a climate branch splits the history into intervals. The model uses the recorded event dates. A fallen brick may keep one face in contact with damp soil while another dries in the sun. A newly exposed neighbour starts accumulating its additional dose only after the shielding changes.

Removed material contributes to the [debris bed](talus.md). Separating a fragment changes its position and ownership, without charging the same loss twice. The rendering surface interpolates a coarse grid. Its fine pits and apparent crack widths are visual details.

To test this, follow the bed joint below a damaged unit and move the time slider across a support loss. Compare exposed cells to their shielded neighbours and inspect their contribution to the material inventory.

## Further reading

- [Moisture transfer at brick and mortar interfaces](https://doi.org/10.1016/j.buildenv.2021.108256)
- [Salt weathering in a coastal environment](https://nhess.copernicus.org/articles/5/465/2005/)
- [Drying of fired clay with salt](https://www.sciencedirect.com/science/article/pii/S0009250914000335)
- [RILEM methodology](https://doi.org/10.1617/s11527-023-02158-0)
