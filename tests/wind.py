"""Measure grass shader inputs at actual browser draw calls in a mobile viewport."""
import argparse
import hashlib
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("ENTROPY_TESTS", "test-results/grass"))
TEMP = Path(os.environ.get("ENTROPY_TEMP", OUT / "tmp")).resolve()
SEED = 307199

PROBE = """
(() => {
  const gl = WebGL2RenderingContext.prototype;
  const locations = new WeakMap(), programs = new WeakMap();
  let state, target = null;
  const frames = [], draws = [];
  function frame(t) {
    if (!document.hidden) frames.push(t);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const locate = gl.getUniformLocation;
  gl.getUniformLocation = function(p, name) {
    const loc = locate.call(this,p,name);
    if (loc && (name === 'time' || name === 'wind')) {
      if (!programs.has(p)) programs.set(p, {});
      locations.set(loc, [programs.get(p), name]);
    }
    return loc;
  };
  const set = gl.uniform1f;
  gl.uniform1f = function(loc, v) {
    const entry = locations.get(loc);
    if (entry) entry[0][entry[1]] = Math.fround(v);
    return set.call(this,loc,v);
  };
  const use = gl.useProgram;
  gl.useProgram = function(p) {
    state = programs.get(p);
    return use.call(this,p);
  };
  const bind = gl.bindFramebuffer;
  gl.bindFramebuffer = function(t, fb) {
    if (t !== this.READ_FRAMEBUFFER) target = fb;
    return bind.call(this,t,fb);
  };
  const draw = gl.drawElements;
  gl.drawElements = function(mode, count, type, offset) {
    if (state && Number.isFinite(state.time) && Number.isFinite(state.wind) && count) {
      draws.push({t:document.timeline.currentTime, time:state.time, wind:state.wind,
                  pass:target ? 'far' : 'near', count});
    }
    return draw.call(this,mode,count,type,offset);
  };
  window.windProbe = {frames,draws};
})();
"""

MEASURE = """
async ([label, duration]) => {
  const id = name => document.getElementById(name);
  const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
  id('backStart').click();
  if (label !== 'pause') {
    id('rate').click();
    const item = [...document.querySelectorAll('#popover button')].find(
      e => e.textContent.trim().replace(/\u00a0/g, ' ') === label);
    if (!item) throw new Error('Speed unavailable: ' + label);
    item.click();
  }
  await raf(); await raf();
  if (label !== 'pause') id('play').click();
  const start = await raf();
  let end = start;
  do end = await raf(); while(end-start < duration);
  const playing = id('play').classList.contains('playing');
  const stamp = id('scrub').getAttribute('aria-valuetext');
  if (playing) id('play').click();
  return {start, end, playing, stamp, label, rate:id('rate').textContent.trim(),
    frames:windProbe.frames.filter(t=>t>=start && t<end),
    draws:windProbe.draws.filter(d=>d.t>=start && d.t<end)};
}
"""


def summary(sample, which):
    rows = [d for d in sample["draws"] if d["pass"] == which]
    # The pebble batch and the distant vegetation share a program and timestamp.
    by_frame = {d["t"]: d for d in rows}
    distinct = []
    for row in by_frame.values():
        if not distinct or row["time"] != distinct[-1]["time"]:
            distinct.append(row)
    if not distinct:
        raise RuntimeError(f"No {which} grass draw calls. Check shader inputs and framebuffer.")
    delta = [(b["t"] - a["t"], abs(b["wind"] - a["wind"]), b["time"] - a["time"])
             for a, b in zip(distinct, distinct[1:])]
    elapsed = sample["end"] - sample["start"]
    return {
        "draw_frames": len(by_frame), "updates": len(distinct),
        "hz": round(1000 * len(distinct) / elapsed, 2),
        "share": round(len(distinct) / len(sample["frames"]), 3),
        "longest_gap_ms": round(max((d[0] for d in delta), default=elapsed), 2),
        "max_clock_step_ms": round(1000 * max((d[2] for d in delta), default=0), 2),
        "max_wind_step": round(max((d[1] for d in delta), default=0), 5),
        "max_wind_slope": round(max((1000 * d[1] / d[0] for d in delta if d[0] > 0), default=0), 3),
        "jumps_over_0.25": sum(d[1] > 0.25 for d in delta),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path, nargs="?", default=ROOT / "site/dist/index.html")
    parser.add_argument("--label", default="wind")
    parser.add_argument("--ms", type=int, default=2000)
    opts = parser.parse_args()
    html = opts.html.resolve(strict=True)
    OUT.mkdir(parents=True, exist_ok=True)
    TEMP.mkdir(parents=True, exist_ok=True)
    os.environ["TMP"] = os.environ["TEMP"] = str(TEMP)
    output = OUT / (Path(opts.label).name + ".json")
    report = {"html": str(html), "sha256": hashlib.sha256(html.read_bytes()).hexdigest(),
              "seed": SEED, "viewport": {"width": 390, "height": 844}, "samples": [], "errors": []}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, downloads_path=str(OUT),
                                     args=["--enable-unsafe-swiftshader"])
        try:
            page = browser.new_page(viewport=report["viewport"], is_mobile=True, has_touch=True)
            page.on("pageerror", lambda e: report["errors"].append(e.stack))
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
            page.wait_for_timeout(450)
            # At 25 years/s automatic slow-motion may activate. The 1000
            # years/s pass isolates fast processing without fracture replay.
            for label in ["pause", "1 ч/с", "7 дней/с", "25 лет/с", "1 000 лет/с"]:
                sample = page.evaluate(MEASURE, [label, opts.ms])
                report["samples"].append(sample)
                assert sample["playing"] == (label != "pause"), sample["stamp"]
                sample["raf_hz"] = round(1000 * len(sample["frames"]) / (sample["end"] - sample["start"]), 2)
                sample["near"] = summary(sample, "near")
                sample["far"] = summary(sample, "far")
                print(label, sample["raf_hz"], sample["near"], sample["far"], flush=True)
            assert not report["errors"], report["errors"]
        finally:
            output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            print(output, flush=True)
            browser.close()


if __name__ == "__main__":
    main()
