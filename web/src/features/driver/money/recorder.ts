/** Запись голоса. Телефоны пишут в разные форматы (webm, mp4), а помощник понимает WAV:
 * перед отправкой переводим в моно 16 кГц - для речи хватает, минута весит меньше 2 МБ. */
const RATE = 16_000
export const MAX_SECONDS = 60

export const canRecord = (): boolean => typeof MediaRecorder !== 'undefined' && typeof navigator !== 'undefined' && 'mediaDevices' in navigator

export function toWav(samples: Float32Array, rate: number): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i += 1) view.setUint8(at + i, s.charCodeAt(i)) }
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, samples.length * 2, true)
  samples.forEach((v, i) => { view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true) })
  return new Blob([view.buffer], { type: 'audio/wav' })
}

async function convert(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext()
  try {
    const source = await ctx.decodeAudioData(await blob.arrayBuffer())
    const offline = new OfflineAudioContext(1, Math.max(Math.ceil(source.duration * RATE), 1), RATE)
    const node = offline.createBufferSource()
    node.buffer = source
    node.connect(offline.destination)
    node.start()
    return toWav((await offline.startRendering()).getChannelData(0), RATE)
  } finally {
    await ctx.close()
  }
}

export interface Recording { stop: () => Promise<Blob>; cancel: () => void }

export async function startRecording(onLimit: () => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const recorder = new MediaRecorder(stream)
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
  const limit = window.setTimeout(onLimit, MAX_SECONDS * 1000)
  const release = () => { window.clearTimeout(limit); stream.getTracks().forEach((x) => { x.stop() }) }
  recorder.start()
  return {
    stop: () => new Promise((resolve, reject) => {
      recorder.onstop = () => { release(); convert(new Blob(chunks, { type: recorder.mimeType })).then(resolve, reject) }
      recorder.stop()
    }),
    cancel: () => { recorder.onstop = null; if (recorder.state !== 'inactive') recorder.stop(); release() },
  }
}
