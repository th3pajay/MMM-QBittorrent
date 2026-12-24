(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") module.exports = factory(require("./format"), require("./torrent-view"), require("./triage"), require("./roller"))
  else root.MMMQBGlance = factory(root.MMMQBFormat, root.MMMQBTorrentView, root.MMMQBTriage, root.MMMQBRoller)
})(typeof self !== "undefined" ? self : this, function (Format, TorrentView, Triage, Roller) {
  const ENTER_MS = 260
  const LEAVE_MS = 200
  const REORDER_MS = 300
  const PULSE_MS = 900
  const SWAP_MS = 620
  const ROTATE_MS = 4000
  const GROUPS = ["downloading", "seeding", "paused", "stalled", "error"]
  const EASE = "cubic-bezier(0.25, 1, 0.5, 1)"
  const PULSE = [{ opacity: 0 }, { opacity: 0.5 }, { opacity: 0 }]
  const ENTER = [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }]
  const LEAVE = [{ opacity: 1 }, { opacity: 0 }]
  const TURTLE = '<svg viewBox="0 0 26 16" fill="currentColor"><path d="M3 10a8 6.5 0 0 1 16 0z"/><circle cx="22" cy="8.5" r="2.6"/><rect x="5" y="10" width="3" height="5" rx="1.2"/><rect x="14" y="10" width="3" height="5" rx="1.2"/><path d="M1 10h20v1.6H1z"/></svg>'
  const make = html => {
    const d = document.createElement("div")
    d.innerHTML = html.trim()
    return d.firstElementChild
  }
  const part = (el, key) => el.querySelector(`[data-k="${key}"]`)
  const setHtml = (node, html) => {
    if (node._html === html) return
    node._html = html
    node.innerHTML = html
  }

  const ROW = actions => `<div class="qg-row"><b class="qg-pulse"></b><div class="qg-main">
    <div class="qg-line"><span class="qg-name" data-k="name"></span><span class="qg-pct" data-k="pct"></span></div>
    <div class="qg-bar"><i></i></div>
    <div class="qg-sub"><span class="qg-lbl" data-k="label"></span><span data-k="speed"></span><span data-k="eta"></span><span data-k="extra"></span></div>
    </div>${actions ? '<button class="qg-btn qb-action" data-k="btn"></button>' : ""}</div>`

  const SHELL = `<div class="qb-g">
    <div class="qg-hero">
      <div class="qg-top"><span class="qg-title">QBittorrent</span><span class="qg-ssl" data-k="ssl"></span><span class="qg-conn" data-k="conn"><i></i><span data-k="connText"></span></span></div>
      <div class="qg-dl"><svg class="qg-spark" viewBox="0 0 119 100" preserveAspectRatio="none"><path/></svg><b class="qg-arrow">↓</b><span class="qg-num" data-k="dl"></span><small data-k="dlu"></small></div>
      <div class="qg-ul"><b class="qg-arrow">↑</b><span class="qg-num" data-k="ul"></span><small data-k="ulu"></small><span class="qg-turtle" data-k="turtle" hidden>${TURTLE}</span></div>
      <div class="qg-counts"></div>
    </div>
    <div class="qg-alerts"></div>
    <div class="qg-msg"><span></span><small></small></div>
    <div class="qg-rows"></div><div class="qg-rest"></div><div class="qg-details"><div class="qg-spot"><span class="qg-spk" data-k="spk"></span><span class="qg-spv" data-k="spv"></span></div><div class="qg-dots"></div></div></div>`

  function create({ config, motion, view, locale, align, emit = () => {} }) {
    const el = make(SHELL)
    el.dataset.align = align
    const rows = el.querySelector(".qg-rows")
    const alerts = el.querySelector(".qg-alerts")
    const msg = el.querySelector(".qg-msg")
    const rest = el.querySelector(".qg-rest")
    const details = el.querySelector(".qg-details")
    const spot = el.querySelector(".qg-spot")
    const dots = el.querySelector(".qg-dots")
    const counts = el.querySelector(".qg-counts")
    const ui = Object.fromEntries([...el.querySelectorAll("[data-k]")].map(node => [node.dataset.k, node]))
    const spark = el.querySelector(".qg-spark")
    const sparkPath = spark.firstChild
    const actions = config.columns.includes("actions")
    const proto = make(ROW(actions))
    const byHash = new Map()
    let placed = []
    const cols = new Set(config.columns)
    const EXTRAS = {
      size: t => Format.size(t.size),
      seeds: t => `${t.num_seeds || 0} seeds`,
      peers: t => `${t.num_leechs || 0} peers`,
      ratio: t => `ratio ${(t.ratio || 0).toFixed(2)}`,
      added_on: t => Format.date(t.added_on, locale)
    }
    const extras = config.columns.filter(c => EXTRAS[c]).map(c => EXTRAS[c])
    el.classList.toggle("qg-compact", config.compact)
    el.classList.toggle("qg-tint", config.colors.rowTint)
    el.classList.toggle("qg-nobar", !config.showProgressBar)
    for (const c of ["name", "progress", "status", "eta"]) el.classList.toggle(`qg-no-${c}`, !cols.has(c))
    for (const [group, color] of Object.entries(config.colors.statusBadge)) if (color) el.style.setProperty(`--qg-${group}`, color)
    const triage = Triage.create({
      locale,
      colors: config.colors,
      viewFilter: config.viewFilter,
      maxItems: config.maxItems,
      idleCollapse: config.idleCollapse,
      stalledMinutes: config.problems.stalledMinutes,
      minFreeGB: config.problems.minFreeGB,
      sorter: config.sortBy === "smart" ? null : TorrentView.sorter(config.sortBy, config.sortOrder)
    })
    let mounted = false
    let stats = []
    let index = 0
    let timer = null
    const dlRoll = Roller.create(ui.dl, ui.dlu)
    const ulRoll = Roller.create(ui.ul, ui.ulu)

    const put = (node, value, flashKey) => {
      if (node._t === value) return
      const had = Boolean(node._t)
      node._t = value
      node.textContent = value
      if (flashKey && had) motion.flashTick(node, flashKey)
    }

    function build() {
      const row = proto.cloneNode(true)
      row._k = {
        pulse: row.querySelector(".qg-pulse"), bar: row.querySelector(".qg-bar"), fill: row.querySelector(".qg-bar > i"),
        name: part(row, "name"), pct: part(row, "pct"), label: part(row, "label"), speed: part(row, "speed"),
        eta: part(row, "eta"), extra: part(row, "extra"), btn: part(row, "btn")
      }
      return row
    }

    function patch(row, r) {
      const t = r.torrent
      const k = row._k
      const known = row._state !== undefined
      if (row._tone !== r.tone) {
        row._tone = r.tone
        row.dataset.group = r.tone
      }
      if (row._cb !== r.barColor) {
        row._cb = r.barColor
        row.style.setProperty("--cb", r.barColor)
      }
      row.classList.toggle("qg-active", r.active)
      row.classList.toggle("qg-problem", r.section === "problem")
      if (row._p !== r.progress) {
        row._p = r.progress
        k.fill.style.transform = `translateX(${(r.progress - 1) * 100}%)`
      }
      put(k.name, t.name)
      put(k.pct, `${r.pct}%`)
      put(k.speed, t.dlspeed > 0 && cols.has("dlspeed") ? `↓ ${Format.speed(t.dlspeed)}` : t.upspeed > 0 && cols.has("upspeed") ? `↑ ${Format.speed(t.upspeed)}` : "", `${t.hash}:speed`)
      put(k.eta, r.eta)
      put(k.extra, extras.map(f => f(t)).join(" · "))
      if (k.label._t !== r.label) {
        put(k.label, r.label)
        if (known && (row._state !== t.state || row._section !== r.section)) motion.flashTick(k.label, `${t.hash}:flip`, "qg-flip", ENTER_MS)
      }
      if (k.btn && k.btn._t !== r.glyph) {
        put(k.btn, r.glyph)
        k.btn.dataset.hash = t.hash
        k.btn.dataset.action = r.action
        if (known) motion.flashTick(k.btn, `${t.hash}:glyph`, "qg-glyph", ENTER_MS)
      }
      row._state = t.state
      row._section = r.section
    }

    function measure() {
      const tops = new Map()
      for (const [hash, row] of byHash) tops.set(hash, row.offsetTop)
      return tops
    }

    function place(list, tops) {
      placed = list.map(r => r.hash)
      const keep = new Set(placed)
      for (const [hash, row] of byHash) {
        if (keep.has(hash)) continue
        byHash.delete(hash)
        if (!tops) {
          row.remove()
          continue
        }
        row.style.cssText += `;position:absolute;left:0;right:0;top:${tops.get(hash)}px`
        row.animate(LEAVE, { duration: LEAVE_MS, easing: "ease-in" }).onfinish = () => row.remove()
      }
      let prev = null
      for (const r of list) {
        let row = byHash.get(r.hash)
        if (!row) {
          row = build()
          byHash.set(r.hash, row)
        }
        patch(row, r)
        const ref = prev ? prev.nextSibling : rows.firstChild
        if (row !== ref) rows.insertBefore(row, ref)
        prev = row
      }
      if (!tops) return
      const moves = list.map(r => {
        const row = byHash.get(r.hash)
        const was = tops.get(r.hash)
        return [row, was === undefined ? null : was - row.offsetTop]
      })
      for (const [row, dy] of moves) {
        if (dy === null) row.animate(ENTER, { duration: ENTER_MS, easing: "ease-out" })
        else if (dy) row.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: REORDER_MS, easing: EASE })
      }
    }

    function flash(f) {
      for (const hash of f.rowPulses) byHash.get(hash)?._k.pulse.animate(PULSE, { duration: PULSE_MS, easing: "ease-out" })
      if (f.alertPulse) alerts.querySelector(".qg-pulse").animate(PULSE, { duration: PULSE_MS, easing: "ease-out" })
    }

    function showStat(animate) {
      const stat = stats[index]
      put(ui.spk, stat.label)
      put(ui.spv, stat.value)
      ;[...dots.children].forEach((dot, i) => dot.classList.toggle("on", i === index))
      if (animate) motion.flashTick(spot, "spot", "qg-swap", SWAP_MS)
    }

    function syncStats(next, hold) {
      if (next.length !== stats.length) {
        setHtml(dots, next.map(() => "<i></i>").join(""))
        index = 0
      }
      stats = next
      details.hidden = !next.length
      details.classList.toggle("qg-held", hold)
      if (next.length) showStat(false)
      const spin = !hold && next.length > 1
      if (spin && !timer) {
        timer = setInterval(() => {
          if (document.hidden) return
          index = (index + 1) % stats.length
          showStat(true)
        }, ROTATE_MS)
      } else if (!spin && timer) {
        clearInterval(timer)
        timer = null
      }
    }

    function show(title, detail, error) {
      msg.hidden = false
      msg.classList.toggle("qg-err", Boolean(error))
      msg.firstChild.textContent = title
      msg.lastChild.textContent = detail || ""
    }

    return {
      el,
      update(status) {
        const ok = status.state === "ok"
        el.classList.toggle("qg-off", !ok)
        el.classList.toggle("qg-stale", Boolean(status.stale))
        put(ui.ssl, status.ssl ? "⚠ SSL off" : "")
        msg.hidden = true
        rows.hidden = rest.hidden = details.hidden = alerts.hidden = !ok
        const info = view.info() || {}
        const link = status.link || info.connection_status || "connected"
        ui.conn.hidden = status.state === "connecting"
        ui.conn.dataset.state = link
        put(ui.connText, link[0].toUpperCase() + link.slice(1))
        if (!ok) {
          dlRoll.reset()
          ulRoll.reset()
          return show(status.message, status.details, status.state === "error")
        }

        const f = triage.step({ torrents: view.list(), finished: view.takeFinished(), server: info, outage: status.message, now: Date.now() })
        const still = motion.reduced() || document.hidden
        const animate = mounted && !f.quiet && !still
        const next = f.idle ? [] : f.rows
        const moved = next.length !== placed.length || next.some((r, i) => r.hash !== placed[i])
        dlRoll.set(f.dl, still)
        ulRoll.set(f.ul, still)
        ui.turtle.hidden = !f.turtle
        spark.style.display = f.spark ? "" : "none"
        if (f.spark && sparkPath._d !== f.spark) {
          sparkPath._d = f.spark
          sparkPath.setAttribute("d", f.spark)
        }
        setHtml(counts, GROUPS.filter(n => f.groups[n]).map(n => `<span data-group="${n}"><b>${f.groups[n]}</b> ${n}</span>`).join(""))
        setHtml(alerts, f.alert ? `<div class="qg-alert"><b class="qg-pulse"></b>${f.alert.text}</div>` : "")

        el.classList.toggle("qg-idle", f.idle)
        if (!f.total && !f.idle) show("No torrents")
        place(next, animate && moved ? measure() : null)
        rest.hidden = !f.idle && !f.more
        rest.classList.toggle("qg-summary", f.idle)
        setHtml(rest, f.idle ? `<span>${f.summary}</span>` : f.more ? `<span>+ ${f.more} more</span>` : "")
        const hd = config.headerDetails
        syncStats(f.idle || !hd.show ? [] : hd.custom ? view.headerStats(hd.components) : f.spotlight, f.alert !== null)
        for (const hash of f.finished) {
          const row = byHash.get(hash)
          if (row) motion.triggerComplete(row._k.bar, row._k.pct, hash)
        }
        if (animate) flash(f)
        for (const e of f.events) emit(e.type, e.payload)
        mounted = true
      },
      stop() {
        clearInterval(timer)
        timer = null
      }
    }
  }

  return { create }
})
