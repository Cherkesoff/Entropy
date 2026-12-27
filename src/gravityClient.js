const IDLE_TIMEOUT = 90000
let worker = null
let supported = true
let sequence = 0
let mainModule = null
let queue = Promise.resolve()

// Keep exactly one reference to the multi-megabyte esbuild definition.
// The compat module includes its own WASM, so no HTTP request is needed.
function moduleUrl() {
  const blob = new Blob([__ENTROPY_GRAVITY_WORKER__], { type: 'text/javascript' })
  return URL.createObjectURL(blob)
}

// Long histories may take several minutes on mobile. Only a stall (no
// increase in the solver's reported fraction) should trigger recovery.
function monitor(report, fail) {
  let timer
  let last = -1
  function stop() {
    clearTimeout(timer)
    last = 1
  }
  function arm() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      stop()
      fail(new Error('Расчёт движения не продвигался 90 секунд'))
    }, IDLE_TIMEOUT)
  }
  arm()
  return {
    stop,
    progress(value) {
      if (!Number.isFinite(value) || value <= last || value > 1 || value < 0) return
      last = value
      arm()
      report(value)
    },
  }
}

function inWorker(history, progress) {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    let url = null
    function revoke() {
      if (url) URL.revokeObjectURL(url)
      url = null
    }
    const timer = monitor(progress, fail)
    function finish() {
      timer.stop()
      revoke()
      if (worker) worker.onmessage = worker.onerror = worker.onmessageerror = null
    }
    function fail(error, unavailable = false) {
      finish()
      worker?.terminate()
      worker = null
      if (unavailable) supported = false
      reject(error)
    }
    try {
      if (!worker) {
        url = moduleUrl()
        worker = new Worker(url, { type: 'module', name: 'Entropy gravity' })
      }
      worker.onmessage = ({ data }) => {
        if (data?.id !== id) return
        revoke()
        if (data.type === 'progress') return timer.progress(data.value)
        finish()
        if (data.type === 'result') resolve(data.result)
        else reject(new Error(data.message || 'Ошибка расчёта движения'))
      }
      worker.onerror = worker.onmessageerror = (event) => {
        event.preventDefault?.()
        fail(new Error(event.message || 'Не удалось запустить расчёт движения в фоне'), true)
      }
      worker.postMessage({ id, history })
    } catch (error) {
      fail(error, !worker)
    }
  })
}

async function localModule() {
  const url = moduleUrl()
  try {
    return await import(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function inPage(history, progress) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = monitor(progress, reject)
  })
  try {
    mainModule ??= localModule()
    return await Promise.race([mainModule.then((m) => m.buildGravity(history, timer.progress)), timeout])
  } finally {
    timer.stop()
  }
}

async function run(history, onProgress) {
  let last = -1
  function report(x) {
    if (!Number.isFinite(x)) return
    const value = Math.max(0, Math.min(1, x))
    if (value <= last) return
    last = value
    try {
      onProgress?.(value)
    } catch {
      // A stale progress widget cannot stall another specimen's simulation.
    }
  }
  report(0)
  let result
  try {
    if (supported && typeof Worker === 'function') {
      try {
        result = await inWorker(history, report)
      } catch (background) {
        try {
          result = await inPage(history, report)
        } catch (local) {
          throw new Error('Фоновый расчёт — ' + background.message + '. Локальный расчёт — ' + local.message)
        }
      }
    } else result = await inPage(history, report)
    report(1)
    return result
  } finally {
    last = 1
  }
}

// Clone immediately: an edit while a job is queued must not change its input.
// An unsuccessful job rejects only its own promise, never the rest of the queue.
export async function calculateGravity(history, onProgress) {
  const snapshot =
    typeof structuredClone === 'function'
      ? structuredClone(history)
      : history.map(({ start, config }) => ({ start, config: { ...config } }))
  const job = queue.then(() => run(snapshot, onProgress))
  queue = job.then(
    () => {},
    () => {},
  )
  return job
}
