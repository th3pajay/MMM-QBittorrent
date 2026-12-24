(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") module.exports = factory()
  else root.MMMQBMotion = factory()
})(typeof self !== "undefined" ? self : this, function () {
  const TICK_MS = 500
  const COMPLETE_MS = 1400

  function create({ win = typeof window !== "undefined" ? window : null } = {}) {
    const tickTimers = new Map()
    const pulseTimers = new Map()

    const query = win?.matchMedia?.("(prefers-reduced-motion: reduce)")
    const reduced = () => Boolean(query?.matches)

    return {
      reduced,

      flashTick(el, key, cls = "qb-tick", duration = TICK_MS) {
        if (!el || reduced()) return
        if (el.classList.contains(cls)) {
          el.classList.remove(cls)
          void el.offsetWidth
        }
        el.classList.add(cls)
        const existing = tickTimers.get(key)
        if (existing) clearTimeout(existing)
        tickTimers.set(key, setTimeout(() => {
          el.classList.remove(cls)
          tickTimers.delete(key)
        }, duration))
      },

      triggerComplete(bar, text, hash) {
        if (!bar || reduced()) return
        bar.classList.add("just-completed")
        if (text) text.classList.add("qb-flash-complete")
        if (pulseTimers.has(hash)) clearTimeout(pulseTimers.get(hash))
        pulseTimers.set(hash, setTimeout(() => {
          bar.classList.remove("just-completed")
          if (text) text.classList.remove("qb-flash-complete")
          pulseTimers.delete(hash)
        }, COMPLETE_MS))
      },

      dispose() {
        for (const id of tickTimers.values()) clearTimeout(id)
        for (const id of pulseTimers.values()) clearTimeout(id)
        tickTimers.clear()
        pulseTimers.clear()
      }
    }
  }

  return { create }
})
