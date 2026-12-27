# Gravity, impacts and replay

Try [an impact on a lime mortar wall](https://cherkesov.com/entropy/?lang=en&material=wall&mortar=lime&seed=42&event=impact). Scrub the event slider forward and back while watching the supporting course. The long timeline shows climatic ageing. The event slider resolves a single mechanical episode.

## From exposure to motion

Weathering changes bearing surfaces and bond strengths. The timeline identifies changes in support, detachment of plaster and separation of brick fragments. Between events the solver can settle a fragment as its bearing geometry erodes. It rechecks contacts that actually carried load before waking neighbouring bodies.

Rapier advances the rigid bodies at 120 Hz under 9.81 m/s². Forces and collision impulses are evaluated in the mechanical calculation. A body can settle on a neighbour, dislodge another piece or split on impact. The original ceramic fracture energy parameter is 105 J/m². Weakening, contact geometry and impact conditions change the outcome.

The debris bed uses an 83 × 53 grid. It contributes to contact heights. Detached material enters the surface layer with a delay as described in [wall debris](talus.md).

## What the support diagram means

The vertical component of normal impulse divided by the last step length estimates the reaction at a contact. The diagram groups reactions by supporting body. Geometric support and the largest measured reaction can belong to different bodies. Frictional and lateral forces are absent from this diagnostic.

A positive margin places the projected centre of mass inside the convex hull of support points. A negative margin is a reason to inspect the episode. Side contacts and friction can also matter. Check the timestamp, since the latest measured force distribution can predate the current view.

## Accuracy

Collision shapes approximate eroded material. The visible mesh can differ locally from its contact surface. During settling, both displacement and rotation matter. A rotating corner may rise even while the centre of mass descends. Inspect motion across frames and compare it with the support record. See [audit instructions](audit.md).

## Further reading

- [Rapier JavaScript guide](https://rapier.rs/docs/user_guides/javascript/)
- [Jafari et al. on masonry behaviour](https://pure.tudelft.nl/ws/portalfiles/portal/103037046/1_s2.0_S2352710221013085_main.pdf#page=11)
