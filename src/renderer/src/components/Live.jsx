import { useEffect, useRef, useState } from 'react'

// Live previews (remote.js withLivePreview): the latest step picture of a render, pushed by the main process as
// jobs:live { promptId, image, step, total, take }. Every component that shows one shares this one listener.
const latest = new Map()
const listeners = new Set()
let subscribed = false
function subscribe() {
  if (subscribed || !window.ivstudio?.jobs?.onLive) return
  subscribed = true
  window.ivstudio.jobs.onLive((live) => {
    latest.delete(live.promptId)
    latest.set(live.promptId, live)
    if (latest.size > 12) latest.delete(latest.keys().next().value)
    for (const fn of listeners) fn(live)
  })
}

export function useLive(promptId) {
  const [live, setLive] = useState(() => latest.get(promptId) || null)
  useEffect(() => {
    subscribe()
    if (!promptId) return
    setLive(latest.get(promptId) || null)
    const fn = (l) => l.promptId === promptId && setLive(l)
    listeners.add(fn)
    return () => listeners.delete(fn)
  }, [promptId])
  return live?.promptId === promptId ? live : null
}

// KJNodes can send an MP4, animated WebP, or still image. Use a short-lived
// blob URL for video so media-src stays restricted to the existing policy.
export function LiveMedia({ image, alt = '', onSize }) {
  const video = useRef(null)
  const mp4 = image?.startsWith('data:video/mp4;base64,')
  useEffect(() => {
    const player = video.current
    if (!mp4 || !player) return
    let url
    try {
      const bytes = Uint8Array.fromBase64(image.slice(image.indexOf(',') + 1))
      url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }))
      player.src = url
    } catch {
      return
    }
    return () => {
      player.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [image, mp4])
  return mp4
    ? <video ref={video} muted autoPlay playsInline loop disablePictureInPicture aria-label={alt || 'Live render preview'}
        onLoadedMetadata={({ currentTarget: v }) => onSize?.(v.videoWidth, v.videoHeight)} />
    : <img src={image} alt={alt} draggable={false} onLoad={({ currentTarget: i }) => onSize?.(i.naturalWidth, i.naturalHeight)} />
}

// The picture with its take and step, for a running render; nothing until the first step arrives.
export function LiveFrame({ promptId, takes, compact = false }) {
  const live = useLive(promptId)
  if (!live) return null
  return (
    <figure className={`live-frame ${compact ? 'compact' : ''}`}>
      <LiveMedia image={live.image} />
      <figcaption className="mono small">
        {takes > 1 ? `take ${live.take} of ${takes} · ` : ''}step {live.step}/{live.total}
      </figcaption>
    </figure>
  )
}
