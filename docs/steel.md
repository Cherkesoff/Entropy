# Uncoated carbon steel

The solid block measures 250 × 65 × 120 mm along X, Y and Z. Its nominal initial mass is 15.31 kg at 7,850 kg/m³. A thin rust film can cover nearly the entire exposed area while leaving most of the metal intact.

## Weather and corrosion

Each two-hour interval updates a shared thermal state and a water store on each face. Full surface film storage corresponds to 0.1 mm of water. The liquid fraction, temperature, salt exposure and oxygen availability drive corrosion. Frost changes how much of the film remains liquid. The salt slider represents relative exposure. Water does not saturate the interior of a solid metal cell.

Model parameters include a heat capacity of 480 J/(kg·K), conductivity of 52 W/(m·K) and linear expansion of 12 × 10⁻⁶ K⁻¹.

## Penetration depth

Each face retains two nondecreasing exposure integrals, A for general corrosion and B for pitting. The surface layer slows the first term. A residual linear term continues even at high exposure.

```text
h    = 0.042 mm
d(A) = 0.091 A + 0.909 h (sqrt(1 + 2A/h) - 1)
u    = max(0, B - q)
D    = s d(A) + p · 5.2 u / (1 + 0.56 u)
```

The seed controls background susceptibility s, local pitting contribution p and threshold q. Branching carries all twelve integrals forward.

## Field layout

The six `fields.depths` maps follow −X, +X, −Y, +Y, −Z, +Z. Index the X faces by `iy + 13*iz`, the Y faces by `ix + 50*iz` and the Z faces by `ix + 50*iy`. The coating maps use the same order. Across all six faces there are 4,324 equal-area patches.

Rust coverage excludes the ground-facing underside. Mean and maximum penetration use the depth maps. The maximum includes both general recession and pits. The surviving metal is where the following expression is negative, with distances in mm.

```text
max(D0 - 125 - x, D1 + x - 125, D2 - y, D3 + y - 65, D4 - 60 - z, D5 + z - 60)
```

The expression classifies material and is not an exact signed distance. Loss uses fractional volume on a 50 × 13 × 24 grid. Each original cell contains 125 mm³. Fine rust texture below the 5 mm grid spacing is for display. See [inventory](inventory.md) for the distinction between metal mass and oxide volume.

## Further reading

- [NIST study of structural steels](https://nvlpubs.nist.gov/nistpubs/Legacy/NCSTAR/ncstar1-3e.pdf)
- [NIST Technical Note 1681, section 5.2](https://nvlpubs.nist.gov/nistpubs/TechnicalNotes/NIST.TN.1681.pdf)
- [MICAT field programme](https://doi.org/10.1155/2012/824365)
- [Schindelholz, Risteen and Kelly on atmospheric corrosion](https://doi.org/10.1149/2.0221410jes)
- [National Bureau of Standards Circular 579](https://nvlpubs.nist.gov/nistpubs/Legacy/circ/nbscircular579.pdf)
- [Thirteen years of exposure in five atmospheres](https://www.sciencedirect.com/science/article/pii/S0010938X10005160)
