"""Observe the visible meadow in Chrome and compare each pause with the physical calendar."""

import argparse
import datetime
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("ENTROPY_TESTS", "test-results/season-clock"))
TEMP = Path(os.environ.get("ENTROPY_TEMP", OUT / "tmp")).resolve()
SEED = 307199

# Three caches unchanged uniforms. Read the current program's state at draw
# time, including the remaining dry stalks when the tall grass is culled.
PROBE = """
(() => {
  const gl = WebGL2RenderingContext.prototype;
  const programs = new WeakMap(), uniforms = new WeakMap();
  const raf = [], meadow = new Map(), soil = new Map();
  let program, target;
  function frame(t) {
    if (!document.hidden) raf.push(t);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const locate = gl.getUniformLocation;
  gl.getUniformLocation = function(p, name) {
    const loc = locate.call(this,p,name);
    if (loc && ['cover','winter','stemState','time'].includes(name)) {
      if (!programs.has(p)) programs.set(p, {});
      uniforms.set(loc, [programs.get(p), name]);
    }
    return loc;
  };
  for (const action of ['uniform1f','uniform2f','uniform2fv']) {
    const original = gl[action];
    gl[action] = function(loc, x, y) {
      const u = uniforms.get(loc);
      if (u) {
        const [values, key] = u;
        if (key === 'stemState') {
          values.stem = true;
          values.cover = Math.fround(action==='uniform2fv' ? x[0] : x);
          values.winter = Math.fround(action==='uniform2fv' ? x[1] : y);
        } else values[key] = Math.fround(x);
      }
      return original.apply(this, arguments);
    };
  }
  const use = gl.useProgram;
  gl.useProgram = function(p) {
    program = p;
    return use.call(this,p);
  };
  const bind = gl.bindFramebuffer;
  gl.bindFramebuffer = function(t, fb) {
    if (t !== this.READ_FRAMEBUFFER) target = fb;
    return bind.call(this,t,fb);
  };
  const draw = gl.drawElements;
  gl.drawElements = function(mode, count, type, offset) {
    const s = programs.get(program);
    if (count && s && isFinite(s.winter) && isFinite(s.cover)) {
      const t = document.timeline.currentTime;
      if (!target && s.stem) meadow.set(t, {t, cover:s.cover, winter:s.winter, time:s.time});
      if (target && !s.stem) soil.set(t, {t, cover:s.cover, winter:s.winter});
    }
    return draw.apply(this, arguments);
  };
  window.seasonProbe = {raf, meadow, soil};
})();
"""

MEASURE = r"""
async ([label, dir, duration, switchTo]) => {
  const $ = id => document.getElementById(id);
  const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
  const stamp = () => $('scrub').getAttribute('aria-valuetext');
  $('backStart').click();
  if (dir < 0) {
    $('when').click();
    $('ty').value = '10'; $('td').value = $('th').value = '0';
    $('go').click();
  }
  function choose(speed) {
    $('rate').click();
    const option = [...document.querySelectorAll('#popover button')].find(
      e => e.textContent.trim().replace(/\s+/g,' ') === speed);
    if (!option) throw Error('Unavailable playback speed: ' + speed);
    option.click();
  }
  if (dir) choose(label);
  const ready = await raf();
  let t = ready;
  while (t - ready < 1500) {
    t = await raf();
    const r = seasonProbe.meadow.get(t);
    if (r && t-ready > 300 && r.winter < 0.01 && r.cover < 0.01) break;
  }
  const before = stamp();
  const start = await raf();
  if (dir) $(dir > 0 ? 'play' : 'reverse').click();
  let end = start, switched = null;
  do {
    end = await raf();
    if (switchTo && !switched && end - start >= 2100) {
      switched = end;
      choose(switchTo);
    }
  } while(end-start < duration);
  const playing = $('play').classList.contains('playing');
  const replay = !$('motion').hidden;
  if (playing) $('play').click();
  const stopped = stamp();
  let settled = end;
  do settled = await raf(); while(settled-end < (dir ? 1420 : 150));
  const {raf:frames,meadow,soil}=window.seasonProbe;
  const take = m => [...m.values()].filter(d=>d.t>start && d.t<=settled);
  const gl = $('world').getContext('webgl2');
  return {label,dir,before,stopped,after:stamp(),playing,replay,start,end,settled,switchTo,switched,
          frames:frames.filter(t=>t>start && t<=end), draws:take(meadow), ground:take(soil),
          glError:gl.getError(), contextLost:gl.isContextLost()};
}
"""


def year(stamp):
    day, month, hour, minute = re.search(r"(\d+)\s+(\w{3})\s+(\d+):(\d+)", stamp).groups()
    m = "янв фев мар апр мая июн июл авг сен окт ноя дек".split().index(month) + 1
    date = datetime.datetime(2001, m, int(day), int(hour), int(minute))
    seconds = (date - datetime.datetime(2001, 6, 1, 15)).total_seconds()
    years = int(re.sub(r"\D", "", stamp.split("·")[0]))
    return years + (seconds / (86400 * 365)) % 1


def targets(samples):
    """Evaluate the unsmoothed model at the minute actually shown on pause."""
    code = """
      import {createModel,presets} from './src/model.js'
      import {meadowDormancy} from './src/sway.js'
      const config={...presets[0],seed:307199}
      const model=createModel(config)
      console.log(JSON.stringify(JSON.parse(process.argv[1]).map(t=>{
        const cover=model.weather(t).snowCover
        return {cover,winter:meadowDormancy(t,config,cover)}
      })))
    """
    times = [year(sample["after"]) for sample in samples]
    return json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", code, json.dumps(times)], cwd=ROOT, text=True
    ))


def stats(sample):
    frames = [r for r in sample["draws"] if r["t"] <= sample["end"]]
    if not frames:
        raise RuntimeError("No visible vegetation draw calls with stemState")
    sec = (sample["end"] - sample["start"]) / 1000
    pairs = list(zip(frames, frames[1:]))
    ground = {r["t"]: r for r in sample["ground"]}
    peak = next((r["t"] for r in frames if r["cover"] >= 0.5), None)
    stats = {
        "rafHz": round(len(sample["frames"]) / sec, 2),
        "drawHz": round(len(frames) / sec, 2),
        "longestGapMs": round(max((b["t"] - a["t"] for a, b in pairs), default=0), 2),
        "firstSnow50s": None if peak is None else round((peak - sample["start"]) / 1000, 3),
        "summer": any(r["cover"] < 0.1 and r["winter"] < 0.2 for r in frames),
        "winterReached": any(r["cover"] > 0.65 and r["winter"] > 0.85 for r in frames),
        "calendarYears": round(year(sample["after"]) - year(sample["before"]), 6),
    }
    for key in ("cover", "winter"):
        vals = [r[key] for r in frames]
        steps = [abs(b[key] - a[key]) for a, b in pairs]
        active = [(a, b) for a, b in pairs if 0.02 < a[key] < 0.98 or 0.02 < b[key] < 0.98]
        changing = [(a, b) for a, b in active if abs(b[key] - a[key]) > 1e-6]
        active_ms = sum(b["t"] - a["t"] for a, b in active)
        paused = [frames[-1]] + [r for r in sample["draws"] if r["t"] > sample["end"]]
        diff = [abs(ground[r["t"]][key] - r[key]) for r in frames if r["t"] in ground]
        stats[key] = {
            "range": [round(min(vals), 4), round(max(vals), 4)],
            "changeHz": round(sum(d > 1e-6 for d in steps) / sec, 2),
            "duringTransitionHz": round(1000 * len(changing) / active_ms, 2) if active_ms else 0,
            "transitionFrames": [len(changing), len(active)],
            "maxStep": round(max(steps, default=0), 5),
            "maxGroundError": round(max(diff), 6) if diff else None,
            "onPause": round(paused[0][key], 5),
            "maxPauseStep": round(max((abs(b[key] - a[key]) for a, b in zip(paused, paused[1:])), default=0), 5),
            "final": round(sample["draws"][-1][key], 5),
        }
        if sample["switched"]:
            stats[key]["switchStep"] = round(next(
                abs(a[key] - b[key]) for a, b in pairs if a["t"] <= sample["switched"] < b["t"]
            ), 5)
    return stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path)
    parser.add_argument("--label", default="season")
    parser.add_argument("--baseline", action="store_true", help="Measure the old calendar without quarters")
    args = parser.parse_args()
    html = args.html.resolve(strict=True)
    OUT.mkdir(parents=True, exist_ok=True)
    TEMP.mkdir(parents=True, exist_ok=True)
    os.environ["TEMP"] = os.environ["TMP"] = str(TEMP)
    output = OUT / (Path(args.label).name + ".json")
    report = {"html": str(html), "sha256": hashlib.sha256(html.read_bytes()).hexdigest(),
              "seed": SEED, "viewport": {"width": 390, "height": 844}, "samples": [], "errors": []}
    errors = report["errors"]
    cases = [("pause", 0, 550, None), ("1 год/с", 1, 4700, None),
             ("1 год/с", -1, 4700, None), ("1 000 лет/с", 1, 4700, None)]
    if not args.baseline:
        cases.insert(1, ("3 месяца/с", 1, 4700, None))
        cases.append(("1 год/с", 1, 2800, "1 000 лет/с"))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, downloads_path=str(OUT),
                                     args=["--enable-unsafe-swiftshader"])
        try:
            page = browser.new_page(viewport=report["viewport"], is_mobile=True, has_touch=True)
            page.on("pageerror", lambda e: errors.append(e.stack))
            page.on("console", lambda m: errors.append(m.text)
                    if m.type == "error" or re.search(r"GL_INVALID|WebGL: INVALID|context was lost", m.text, re.I)
                    else None)
            page.add_init_script(PROBE)
            page.goto(html.as_uri() + f"?seed={SEED}")
            page.wait_for_selector("#boot", state="hidden")
            report["chrome"] = browser.version
            report["gpu"] = page.evaluate("""() => {
                const g = document.querySelector('#world').getContext('webgl2');
                const e = g.getExtension('WEBGL_debug_renderer_info');
                return g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER);
            }""")
            print(browser.version, report["gpu"], flush=True)
            assert str(SEED) in page.locator("#specimen").text_content()
            page.tap("#breaks")
            page.locator("#slow").uncheck()
            assert not page.locator("#slow").is_checked()
            page.tap("#close")
            for label, direction, duration, switch_to in cases:
                sample = page.evaluate(MEASURE, [label, direction, duration, switch_to])
                report["samples"].append(sample)
                data = sample["stats"] = stats(sample)
                print(label, direction, switch_to or "", sample["after"], data, flush=True)
                if sample["replay"] or sample["playing"] != bool(direction):
                    errors.append(f"{label} Unexpected automatic replay or pause")
                if sample["contextLost"] or sample["glError"]:
                    errors.append(f"{label} WebGL error {sample['glError']}")
                if sample["after"] != sample["stopped"] or (direction and data["calendarYears"] * direction <= 0):
                    errors.append(f"{label} Calendar drift or wrong direction")
                if direction and not args.baseline and not (data["summer"] and data["winterReached"]):
                    errors.append(f"{label} Missing season")
            for sample, target in zip(report["samples"], targets(report["samples"])):
                error = max(abs(sample["draws"][-1][k] - v) for k, v in target.items())
                sample["pausedTarget"] = target
                sample["pauseError"] = round(error, 6)
                print(sample["label"], "paused error", sample["pauseError"])
                if error > 0.035:
                    errors.append(f"{sample['label']} Calendar mismatch after pause {error}")
        finally:
            output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            print(output, flush=True)
            browser.close()
    assert not errors, errors


if __name__ == "__main__":
    main()
