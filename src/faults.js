// Scalar cohesive network. For one loading direction, each cell group has a
// balanced demand b + t*r and each contact can sustain up to its own capacity.
// The critical load is the FIRST t for which some connected region cannot
// transfer its resultant to its neighbours. No endpoints, planes or required
// breaks are prescribed. Max flow tests all partitions in one pass.
const EPS = 1e-9
export function weakestCut(count, links, loads, rate, limit, capacityAt = null) {
  const source = count,
    sink = count + 1,
    n = count + 2,
    slots = (links.length + count) * 2
  const head = new Int32Array(n).fill(-1),
    to = new Int32Array(slots),
    next = new Int32Array(slots)
  const layer = new Int32Array(n),
    work = new Int32Array(n),
    queue = new Int32Array(n)
  const residual = new Float64Array(slots),
    base = new Float64Array(slots)
  let ptr = 0
  function edge(i, j, q) {
    next[ptr] = head[i]
    head[i] = ptr
    to[ptr] = j
    base[ptr++] = q
  }
  for (const { a, b, capacity } of links) {
    edge(a, b, capacity)
    edge(b, a, capacity)
  }
  const split = ptr
  function bfs() {
    layer.fill(-1)
    layer[source] = 0
    let start = 0,
      end = 1
    queue[0] = source
    while (start < end) {
      const u = queue[start++]
      for (let i = head[u]; i !== -1; i = next[i])
        if (residual[i] > EPS && layer[to[i]] === -1) {
          layer[to[i]] = layer[u] + 1
          if (to[i] === sink) return true
          queue[end++] = to[i]
        }
    }
    return false
  }
  function send(u, amount) {
    if (u === sink) return amount
    for (let i = work[u]; i !== -1; i = next[i]) {
      if (residual[i] > EPS && layer[to[i]] === layer[u] + 1) {
        const d = send(to[i], Math.min(amount, residual[i]))
        if (d > EPS) {
          residual[i] -= d
          residual[i ^ 1] += d
          return d
        }
      }
      work[u] = next[i]
    }
    return 0
  }
  const fixed = head.slice()
  let at = limit,
    side = null
  // Parametric min-cut. Replacing t by the exact failure load of the
  // over-stressed region converges from above, usually in 2–5 iterations.
  for (let iteration = 0; iteration < 24; iteration++) {
    ptr = split
    head.set(fixed)
    if (capacityAt) {
      let j = 0
      for (const e of links) {
        const capacity = capacityAt(e, at)
        base[j++] = capacity
        base[j++] = capacity
      }
    }
    for (let i = 0; i < count; i++) {
      const v = loads[i] + at * rate[i]
      if (v > EPS) {
        edge(source, i, v)
        edge(i, source, 0)
      }
      if (v < -EPS) {
        edge(i, sink, -v)
        edge(sink, i, 0)
      }
    }
    residual.set(base)
    while (bfs()) {
      work.set(head)
      while (send(source, Infinity) > EPS) {}
    }
    let capacity = 0,
      carried = 0,
      slope = 0,
      total = 0
    for (let i = 0; i < count; i++)
      if (layer[i] >= 0) {
        carried += loads[i]
        slope += rate[i]
        total++
      }
    if (!total || total === count) break
    let bound
    if (capacityAt) {
      // Strength can decrease even when a gravity load stays constant.
      // Locate the first failure of this section before testing all cuts
      // again. The previous separating configuration bounds the next one.
      const path = links.filter((e) => layer[e.a] >= 0 !== layer[e.b] >= 0)
      const exceeded = (t) => {
        let demand = carried + slope * t
        for (const e of path) demand -= capacityAt(e, t)
        return demand > 1e-9
      }
      if (!exceeded(at)) break
      let lo = 0,
        hi = at
      if (exceeded(0)) hi = 0
      else
        for (let j = 0; j < 46 && hi - lo > 1e-8; j++) {
          const mid = (hi + lo) / 2
          if (exceeded(mid)) hi = mid
          else lo = mid
        }
      bound = lo
    } else {
      for (const e of links) if (layer[e.a] >= 0 !== layer[e.b] >= 0) capacity += e.capacity
      if (slope < 1e-10 && carried <= capacity + 1e-8) break
      bound = carried >= capacity ? 0 : (capacity - carried) / slope
    }
    if (!Number.isFinite(bound) || bound >= at - 1e-9) break
    side = Uint8Array.from(layer.subarray(0, count), (v) => (v >= 0 ? 1 : 0))
    at = bound
    if (at <= 1e-9) break
  }
  return side ? { time: at, side } : null
}
