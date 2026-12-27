# Entropy

[Run the simulator](https://cherkesov.com/entropy/?lang=en) · [Model and limits](docs/model.md) · [Sample experiments](examples/)

How does a block of birch change on the coast? What happens to the same brick in the Sahara? Entropy lets you compare up to four 3D specimens, move the clock in either direction and replay a fracture at the scale of milliseconds.

![Simulated volume loss of steel, birch, concrete and brick after 500 years across four climates](docs/comparison.jpg)

These are model outputs for specimen seed 17465. The percentages describe the volume lost from the original solid. Some of that material remains in the scene as fragments or sediment. The film tools add distant scenery for presentation.

## Try an experiment

- [Compare four materials at year 500](https://cherkesov.com/entropy/?lang=en&material=steel&compare=birch&compare=concrete&compare=brick&seed=17465&span=500&years=500).
- [Inspect an impact in a brick wall](https://cherkesov.com/entropy/?lang=en&material=wall&seed=17465&span=500&event=impact). Choose lime or cement mortar and test how plaster changes the failure sequence.
- Load an [example JSON file](examples/) through **Menu → Open experiment**. The four material files compare a single specimen across climates. The file `all.json` compares the four materials in a temperate climate.

Switch between EN and RU without restarting. Use a section plane and field maps to explore the interior. Select a timeline marker to replay a chip, split or collapse.

## Build and run offline

Use Node.js 22 and npm. From the project root run

```sh
npm ci
npm run build
npm test
```

Open the generated HTML file in `dist/` in a browser with WebGL 2 and WebAssembly. The file includes the renderer, physics code, fonts and dependency notices. It runs without a server.

## Export a video

Choose **Menu → Export video**. Set a year range, duration, camera, aspect ratio and overlay. Cinematic mode adds event replays and a before/after comparison. Time-lapse follows the selected interval at a constant rate.

Frames are rendered on your device. Keep the tab visible until the preview is ready. The browser determines available formats and resolutions. The built-in export produces silent MP4 or WebM files. The [film tools](tools/climateFilm/) reproduce the separate four-climate montage with sound.

## Model and limits

The simulation couples repeated weather cycles to heat and moisture transport, freezing, corrosion, wood decay and mechanical damage. The masonry solver tracks contact, support loss, falling blocks and impacts. The time slider reconstructs states from the same seed and history.

The climate is synthetic and repeats every 365 days. Long runs extrapolate exposure. The results are illustrative and cannot establish the service life or safety of a real structure.

[Physical model](docs/model.md) · [Concrete](docs/concrete.md) · [Birch](docs/birch.md) · [Steel](docs/steel.md) · [Masonry](docs/masonry.md) · [Gravity](docs/gravity.md) · [Sediment](docs/talus.md)

## Reproducible checks

`npm run audit -- --full` runs the material and climate matrix. `node tests/supportSweep.mjs` examines support and contact forces. Both accept `--out` for the report directory. See the [audit guide](docs/audit.md) for interpreting flagged frames.

The optional browser checks use Python, Playwright and Google Chrome. After building, run `python tests/film.py` to test video export, cancellation and restoring the experiment. Set `ENTROPY_TESTS` to choose an output directory.

## Dependencies

Three.js renders the scene. Rapier handles rigid-body motion. Mediabunny packages video frames. Lucide and Manrope supply the icons and font. Open **Menu → How it works → Licences** for the bundled notices.


## License and attribution

Copyright © 2026 [Alexander Cherkesov](https://cherkesov.com/).

- The software, including the simulator, tests and film tools, is available under the [MIT License](LICENSE). Keep the copyright and permission notice in copies and substantial portions of the software.
- The original guides, illustrations and example experiments are available under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). You may reuse and adapt them for any purpose, including commercial use. Credit the author, link to the license and indicate any changes.
- Third-party libraries, fonts, icons and linked publications retain their own licenses.

### Suggested credit for the guides and examples

> [Entropy](https://github.com/Cherkesoff/Entropy) by [Alexander Cherkesov](https://cherkesov.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
