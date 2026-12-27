import {
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  BufferTarget,
  CanvasSource,
  canEncodeVideo,
} from 'mediabunny'

export async function videoSupport({ width, height, fps }) {
  const bitrate = Math.round(width * height * 0.13 * fps ** 0.5 * 5.5)
  const options = { width, height, frameRate: fps, bitrate }
  const choices = []
  if (typeof VideoEncoder !== 'undefined') {
    for (const codec of ['avc', 'vp9', 'vp8']) {
      if (await canEncodeVideo(codec, options).catch(() => false))
        choices.push({ codec, bitrate, format: codec === 'avc' ? 'mp4' : 'webm' })
      if (choices.at(-1)?.format === 'webm') break
    }
  }
  if (!choices.length && window.MediaRecorder && HTMLCanvasElement.prototype.captureStream) {
    for (const type of ['video/mp4', 'video/webm;codecs=vp8', 'video/webm']) {
      if (!MediaRecorder.isTypeSupported(type)) continue
      const format = type.includes('mp4') ? 'mp4' : 'webm'
      if (!choices.some((c) => c.format === format)) choices.push({ type, format, bitrate })
    }
  }
  return choices
}

export async function encoder(canvas, { format, bitrate, codec, type }, fps) {
  if (type) return realtime(canvas, type, bitrate, fps)
  const target = new BufferTarget()
  const output = new Output({
    target,
    format: format === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
  })
  const source = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 })
  output.addVideoTrack(source, { frameRate: fps })
  await output.start()
  return {
    add: (i) => source.add(i / fps, 1 / fps),
    cancel: () => output.cancel(),
    async finish() {
      await output.finalize()
      return new Blob([target.buffer], { type: 'video/' + format })
    },
  }
}

// On older browsers use a clearly labelled real-time recording. Never
// silently substitute it for frame-accurate encoding.
function realtime(canvas, mimeType, videoBitsPerSecond, fps) {
  const stream = canvas.captureStream(fps)
  const release = () => stream.getTracks().forEach((track) => track.stop())
  let rec, start, error
  try {
    rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond })
  } catch (e) {
    release()
    throw e
  }
  const parts = []
  rec.ondataavailable = (e) => {
    if (e.data.size) parts.push(e.data)
  }
  rec.onerror = (e) => {
    error = e.error || Error('MediaRecorder')
  }
  const stopped = new Promise((resolve) => {
    rec.onstop = resolve
  })
  async function stop() {
    if (rec.state !== 'inactive') {
      rec.stop()
      await stopped
    }
    release()
  }
  return {
    async add(i) {
      if (!i) {
        rec.start(1000)
        start = performance.now()
      }
      if (error || rec.state === 'inactive') throw error || Error('Recorder stopped')
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, start + ((i + 1) * 1000) / fps - performance.now())),
      )
    },
    cancel: stop,
    async finish() {
      await stop()
      if (error || !parts.length) throw error || Error('Empty movie')
      return new Blob(parts, { type: rec.mimeType })
    },
  }
}
