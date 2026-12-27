# Concrete

The block is fully cured normal-weight concrete with no reinforcement or external protection. Its dimensions and axes match the [clay specimen](model.md).

## Aggregate and paste

The seed fixes the aggregate distribution. A high `aggregate` value indicates a dense stone core. The `itz` field measures the influence of the interface between aggregate and cement paste. Core, interface and paste have different pore space and resistance. For seed 307197 the mean coarse aggregate indicator is about 41% and the initial model porosity is about 12.7%.

## Transport parameters

The calculation uses 60 control volumes and two-hour weather steps.

| Parameter | Value in this scenario |
| --- | --- |
| Thermal conductivity | 1.75 W/(m·K) |
| Dry volumetric heat capacity | 2.2 MJ/(m³·K) |
| Linear expansion | 10 × 10⁻⁶ K⁻¹ |
| Mean accessible pore fraction | 13% |
| Critical saturation for internal frost damage | 85% of accessible pores |

The moisture field includes liquid and frozen water. The ice field shows the frozen portion. Internal frost damage depends on saturation as well as freezing. The assumed threshold varies in real concrete with mix and entrained air.

Neighbouring volumes share a portion of the mechanical exposure. This redistribution is symmetric and conserves the total load. Bond resistance depends on shared area and local material phases. Weak paste may recede around harder inclusions.

## Experiments and limits

Keep the seed constant and compare wet soil with stone. Inspect the lower face in section. Compare wet and dry freeze cycles and follow the loss of paste around aggregate. The salt setting represents a relative exposure. The model omits reinforcement corrosion and ongoing hydration. See `tests/concreteModel.test.mjs`.

## Further reading

- [NIST on moisture and ion transport at interfaces](https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=861601)
- [Aggregate strength and concrete fracture](https://www.sciencedirect.com/science/article/pii/S016784422200163X)
- [NIST properties of normal-weight concrete](https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=101567#page=16)
- [FHWA concrete materials](https://www.fhwa.dot.gov/pavement/materials/hmec/pubs/module_g/lesson01_wbt.pdf#page=69)
- [FHWA research on freeze resistance](https://www.fhwa.dot.gov/pavement/pubs/hif17009.pdf#page=2)
- [Guide to pavement joint deterioration](https://www.cptechcenter.org/wp-content/uploads/2018/03/2016_joint_deterioration_in_pvmts_guide.pdf#page=13)
