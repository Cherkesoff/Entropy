// One self-contained ES module runs either as a dedicated worker or as
// a lazy main-thread fallback. Never replace the application's onmessage.
import { buildGravity } from './gravitySolver.js'

export { buildGravity }

if (typeof document === 'undefined' && typeof self !== 'undefined') {
  self.onmessage = async ({ data: { id, history } }) => {
    try {
      const progress = (value) => self.postMessage({ id, type: 'progress', value })
      const result = await buildGravity(history, progress)
      // Structured cloning preserves typed arrays and leaves solver caches intact.
      self.postMessage({ id, type: 'result', result })
    } catch (error) {
      self.postMessage({ id, type: 'error', message: error?.message ?? String(error) })
    }
  }
}
