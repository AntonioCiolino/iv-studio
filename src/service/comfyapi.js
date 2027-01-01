// Recent local ComfyUI builds deprecate unprefixed HTTP routes. Learn the
// prefix from the read-only setup check, never by retrying a render or upload.
export async function localStats(base, signal) {
  if (!/\/api$/i.test(base)) {
    const api = base + '/api'
    const res = await fetch(api + '/system_stats', { signal })
    if (res.ok) {
      // Older servers sometimes return the frontend HTML or {} on unknown paths.
      const stats = await res.clone().json().catch(() => null)
      if (stats?.system && Array.isArray(stats.devices)) return { res, api }
    } else if (![404, 405].includes(res.status)) {
      return { res, api: base }
    }
    await res.body?.cancel()
  }
  return { res: await fetch(base + '/system_stats', { signal }), api: base }
}
