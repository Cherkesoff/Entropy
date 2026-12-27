// Keys contain a centre in mm and a world rotation. Hull vertices are
// stored in metres relative to that centre. Measure the same material
// points at both ends of the interval, including rotation about the COM.
function matrix(a, k) {
  const x = a[k + 4],
    y = a[k + 5],
    z = a[k + 6],
    w = a[k + 7]
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ]
}
export const restWindow = 1 / 15
export const restTravel = 3 // mm over the observation window
export function edgeTravel(keys, hulls) {
  const end = keys.length - 8
  if (end <= 0) return 0
  let start = end - 8
  while (start > 0 && keys[end] - keys[start] < restWindow - 1e-6) start -= 8
  const x = keys[end + 1] - keys[start + 1],
    y = keys[end + 2] - keys[start + 2],
    z = keys[end + 3] - keys[start + 3]
  let squared = x * x + y * y + z * z
  if (hulls?.length) {
    const before = matrix(keys, start),
      change = matrix(keys, end)
    for (let i = 0; i < 9; i++) change[i] = (change[i] - before[i]) * 1000
    for (const hull of hulls)
      for (let k = 0; k < hull.length; k += 3) {
        const u = hull[k],
          v = hull[k + 1],
          r = hull[k + 2]
        const dx = x + change[0] * u + change[1] * v + change[2] * r
        const dy = y + change[3] * u + change[4] * v + change[5] * r
        const dz = z + change[6] * u + change[7] * v + change[8] * r
        squared = Math.max(squared, dx * dx + dy * dy + dz * dz)
      }
  }
  return Math.sqrt(squared)
}
