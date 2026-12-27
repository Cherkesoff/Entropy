# Four materials in four climates

Offline production tools for the 30-second English film. Run from the Entropy root after building the standalone app. The capture stage uses the simulator's sampling, fracture, deposit and WebGL modules. Only this offline bundle adds scenery beyond the near ground. No site files are changed.

Use Node with the project's dependencies, Python with Playwright, Chrome, NumPy, SciPy, Pillow, fonttools, Brotli and imageio-ffmpeg. Use an empty, dedicated work directory for each new rendering. Existing shot archives there are reused.

```powershell
$work = Join-Path $PWD 'test-results/film/work'
$checks = Join-Path $PWD 'test-results/film/checks'
$dest = Join-Path $PWD 'test-results/film/output'
New-Item -ItemType Directory -Force -Path $work, "$checks\saves", $dest | Out-Null
$env:TEMP = $env:TMP = $work
$env:PYTHONDONTWRITEBYTECODE = '1'
node tools/climateFilm/studio.mjs $work "$checks\saves"
python tools/climateFilm/render.py $work $checks $dest
python tools/climateFilm/sound.py $work
python tools/climateFilm/verify.py $work $checks $dest
python tools/climateFilm/edit.py $work $checks $dest preview
python tools/climateFilm/edit.py $work $checks $dest
```

All materials use seed 17465. The opening compares four materials in the temperate preset. Each chapter follows one material in the four climate presets. Year 500 is the same sampling point as the exported JSON files. The stats show the model's lost fraction of the original specimen volume. They do not measure expelled mass or structural strength. The scene uses a fixed daytime weather phase for visibility. Camera movement, backgrounds and Foley are for presentation. The dates and losses are from the model.
