# Material balance for a single specimen

Each original cell supplies one unit of source material. For dry mass, multiply by initial cell volume and the source density. Pore water is excluded. The initial block occupies 1.95 litres.

```text
initial material = surviving solid and large fragments
                 + attached steel corrosion products
                 + three surface fractions + soil store
                 + mineralized organic matter
                 + wind export + water export
```

The internal removed total groups the soil store, mineralization and both exported fractions. Material no longer visible may still be present in the soil.

## Surface profile

The surface has 145 × 105 nodes spaced 3.5 mm apart. A cell releases material when it reaches the removal threshold. The source position is retained across later fractures. The inventory follows coarse fragments C, grains G, fines F and material R outside the visible layer. A simplified form of the transfer equations is

```text
dC/dt = -(k1 + e1) C
dG/dt = k1 C - (k2 + e2) G
dF/dt = k2 G - e3 F
dR/dt = e1 C + e2 G + e3 F
```

The k terms transfer material between sizes. The e terms remove it from the visible layer. Fractions spread over different distances. Fines fill some gaps between coarse grains. Compaction reduces excess void space over time, so a change in height need not imply a change in dry mass.

## Material-specific stores

Wood chips, fibres and decayed wood mineralize at different rates. Organic matter in the ground can continue to decompose. The soil state also affects the conditions near the remaining wood.

Steel tracks the original metal content of attached and detached corrosion products. Water and oxygen added during corrosion are excluded from this balance. The six recession maps locate the changing lower edge, which controls contact with loose material.

Changing climate preserves prior stores and exports. The transformation, compaction, burial and export rates are scenario parameters. Use [the audit](audit.md) to compare mass residuals and surface heights separately.

## Further reading

- [ISO 17225-4 draft, Annex A](https://www.aielenergia.it/public/documenti/579_ISO_FDIS_17225-4.pdf#page=13)
- [Crushed concrete properties](https://doi.org/10.1155/2018/8368351)
- [Volume of corrosion products](https://www.sciencedirect.com/science/article/pii/S0008884621000880)
- [USACE numerical methods for slope relaxation](https://www.hec.usace.army.mil/confluence/rasdocs/d2sd/ras2dsedtr/6.6/numerical-methods/avalanching-numerical-methods)
- [Packing of particles of different sizes](https://pmc.ncbi.nlm.nih.gov/articles/PMC7866379/)
- [USDA guide to wind erosion](https://infosys.ars.usda.gov/WindErosion/publications/pdf/mf2860.pdf)
- [Carbon exchange in boreal forests](https://doi.org/10.1007/s10533-024-01170-y)
