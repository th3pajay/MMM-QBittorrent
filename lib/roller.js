(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") module.exports = factory(require("./format"))
  else root.MMMQBRoller = factory(root.MMMQBFormat)
})(typeof self !== "undefined" ? self : this, function (Format) {
  const SLOW_MS = 1200
  const FAST_MS = 350
  const RATIO_MAX = 16
  const MAX_SPINS = 2
  const JITTER = 0.25
  const STAGGER_MS = 150
  const speedParts = bytes => (Format.speed(bytes) || "0 KB/s").split(" ")
  const LINE = 1.1
  const mod10 = n => ((n % 10) + 10) % 10

  function createReel(digit) {
    const el = document.createElement("span")
    const strip = document.createElement("span")
    el.className = "qg-reel"
    strip.className = "qg-strip"
    strip.textContent = digit
    el.append(strip)
    let anim = null
    let from = 0
    let to = 0
    let cells = [digit]
    const reel = { el, value: digit, settle, roll }

    function settle(d) {
      if (!anim && reel.value === d) return
      if (anim) anim.cancel()
      anim = null
      reel.value = d
      cells = [d]
      strip.textContent = d
      strip.style.willChange = ""
      el.classList.remove("qg-rolling")
    }

    function roll(target, { dur, delay, spins, dir }) {
      let p = 0
      if (anim) {
        p = from + (to - from) * (anim.effect.getComputedTiming().progress || 0)
        anim.cancel()
      }
      const fl = Math.min(Math.floor(p), cells.length - 1)
      const split = p - fl > 0.001 && fl + 1 < cells.length
      const frac = split ? p - fl : 0
      const win = split ? [cells[fl], cells[fl + 1]] : [cells[Math.min(Math.round(p), cells.length - 1)]]
      let next
      if (dir > 0) {
        const anchor = win[win.length - 1]
        next = win.slice()
        for (let k = 1, m = mod10(target - anchor) + 10 * spins; k <= m; k++) next.push(mod10(anchor + k))
        from = frac
        to = next.length - 1
      } else {
        const anchor = win[0]
        const n = mod10(anchor - target) + 10 * spins
        next = []
        for (let k = n; k >= 1; k--) next.push(mod10(anchor - k))
        next.push(...win)
        from = n + frac
        to = 0
      }
      reel.value = target
      if (from === to) return settle(target)
      cells = next
      strip.textContent = next.join("\n")
      strip.style.willChange = "transform"
      el.classList.add("qg-rolling")
      const current = strip.animate(
        [{ transform: `translateY(${-from * LINE}em)` }, { transform: `translateY(${-to * LINE}em)` }],
        { duration: dur, delay, easing: "cubic-bezier(0.22, 0.9, 0.28, 1)", fill: "both" }
      )
      anim = current
      current.onfinish = () => {
        if (anim === current) settle(target)
      }
    }

    return reel
  }

  function createRoller(host, unitEl) {
    let items = []
    let shown = ""
    let shownUnit = ""
    let bytes = 0

    function set(value, instant) {
      const [numStr, unit] = speedParts(value)
      if (numStr === shown && unit === shownUnit) {
        bytes = value
        return
      }
      const still = instant || shown === ""
      const norm = Math.min(1, Math.log1p(Math.abs(value - bytes) / Math.max(bytes, 1024)) / Math.log1p(RATIO_MAX))
      const opts = {
        dur: SLOW_MS + (FAST_MS - SLOW_MS) * norm,
        spins: Math.round(norm * MAX_SPINS),
        dir: value >= bytes ? 1 : -1
      }
      const offset = Math.random() * STAGGER_MS
      const chars = [...numStr]
      const next = []
      for (let i = 0; i < Math.max(items.length, chars.length); i++) {
        const old = items[items.length - 1 - i]
        const c = chars[chars.length - 1 - i]
        if (c === undefined) {
          old.el.remove()
          continue
        }
        const digit = c !== "."
        let item = old && Boolean(old.reel) === digit ? old : null
        if (old && !item) old.el.remove()
        if (!item) {
          if (digit) {
            const reel = createReel(still ? +c : 0)
            item = { el: reel.el, reel }
          } else {
            const dot = document.createElement("span")
            dot.className = "qg-dot"
            dot.textContent = "."
            item = { el: dot }
          }
        }
        if (digit) {
          if (still) item.reel.settle(+c)
          else if (item.reel.value !== +c) {
            const jitter = 1 + (Math.random() * 2 - 1) * JITTER
            item.reel.roll(+c, { ...opts, dur: opts.dur * jitter * (1 + 0.05 * i), delay: offset + Math.random() * 100 + i * 20 })
          }
        }
        next.unshift(item)
      }
      next.forEach((item, idx) => {
        if (host.childNodes[idx] !== item.el) host.insertBefore(item.el, host.childNodes[idx] || null)
      })
      items = next
      if (unit !== shownUnit) {
        unitEl.textContent = unit
        if (!still) unitEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, easing: "ease-out" })
      }
      shown = numStr
      shownUnit = unit
      bytes = value
    }

    return { set, reset() { shown = "" } }
  }

  return { create: createRoller }
})
