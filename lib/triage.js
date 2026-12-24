(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") module.exports = factory(require("./torrent"), require("./format"))
  else root.MMMQBTriage = factory(root.MMMQBTorrent, root.MMMQBFormat)
})(typeof self !== "undefined" ? self : this, function (Torrent, Format) {
  const RANK = { problem: 0, downloading: 1, done: 2, rest: 3 }
  const MIN = 60000
  const DAY = 86400000
  const GB = 1073741824
  const { INFINITE_ETA } = Format
  const DONE_MS = 30 * MIN
  const OVERTAKE = 0.75
  const SPARK_POINTS = 120
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

  function clock(locale) {
    const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" })
    const day = new Intl.DateTimeFormat(locale, { weekday: "short" })
    const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" })
    const midnight = ms => new Date(ms).setHours(0, 0, 0, 0)
    return {
      midnight,
      time: ms => time.format(ms),
      eta(seconds, now) {
        if (!(seconds > 0) || seconds >= INFINITE_ETA) return ""
        if (seconds < 3600) return `${Format.eta(seconds)} left`
        const at = now + seconds * 1000
        const days = Math.round((midnight(at) - midnight(now)) / DAY)
        if (days >= 7) return date.format(at)
        const t = time.format(at)
        return days === 0 ? `ready ~${t}` : days === 1 ? `tomorrow ${t}` : `${day.format(at)} ${t}`
      }
    }
  }

  function create({ locale, colors, viewFilter, sorter, maxItems, idleCollapse, stalledMinutes, minFreeGB }) {
    const fmt = clock(locale)
    const stallSince = new Map()
    const problemSince = new Map()
    const order = new Map()
    const sectionOf = new Map()
    const spark = new Float64Array(SPARK_POINTS)
    let sparkLen = 0
    let sparkHead = 0
    let alertKey = null
    let lastServer = null
    let sampledAt = 0
    let sparkline = ""
    let first = true

    function sparkPath() {
      let max = 0
      for (let i = 0; i < sparkLen; i++) if (spark[i] > max) max = spark[i]
      if (!max) return ""
      const n = spark.length
      const start = sparkLen < n ? 0 : sparkHead
      const x0 = n - sparkLen
      let d = `M${x0} 100`
      for (let k = 0; k < sparkLen; k++) d += `L${x0 + k} ${(100 - (spark[(start + k) % n] / max) * 92).toFixed(1)}`
      return `${d}L${n - 1} 100Z`
    }

    function problem(t, now) {
      if (t.state !== "stalledDL") {
        stallSince.delete(t.hash)
        const { group, label } = Torrent.describe(t.state)
        return group === "error" ? label : ""
      }
      if (!stallSince.has(t.hash)) stallSince.set(t.hash, now)
      const mins = Math.floor((now - stallSince.get(t.hash)) / MIN)
      return mins >= stalledMinutes ? `Stalled ${mins}m` : ""
    }

    function classify(t, now, today, f) {
      const d = Torrent.describe(t.state)
      const progress = t.progress || 0
      const doneAt = t.completion_on > 0 ? t.completion_on * 1000 : 0
      const fault = problem(t.actual || t, now)
      const reason = t.actual ? "" : fault
      const section = reason ? "problem" : progress >= 1 ? (doneAt && now - doneAt < DONE_MS ? "done" : "rest") : d.group === "paused" ? "rest" : "downloading"
      if (section !== "rest") f.counts[section]++
      if (!reason && d.group === "seeding") f.counts.seeding++
      if (doneAt >= today) f.counts.today++
      if (!fault) problemSince.delete(t.hash)
      else if (!problemSince.has(t.hash)) {
        problemSince.set(t.hash, now)
        if (!f.quiet) {
          f.rowPulses.add(t.hash)
          f.events.push({ type: "QB_TORRENT_PROBLEM", payload: { hash: t.hash, name: t.name, reason: fault } })
        }
      }
      if (f.finished.has(t.hash)) f.events.push({ type: "QB_TORRENT_COMPLETED", payload: { hash: t.hash, name: t.name, size: t.size } })
      return {
        t, group: d.group, section, reason, doneAt,
        rank: RANK[section],
        eta: t.dlspeed > 0 && t.eta > 0 && t.eta < INFINITE_ETA ? t.eta : Infinity,
        prev: sectionOf.get(t.hash) === section ? order.get(t.hash) : Infinity,
        key: section === "problem" ? problemSince.get(t.hash) : section === "done" ? -doneAt : -(t.added_on || 0)
      }
    }

    function forget(torrents) {
      if (stallSince.size + problemSince.size === 0) return
      const live = new Set(torrents.map(t => t.hash))
      for (const m of [stallSince, problemSince]) for (const h of m.keys()) if (!live.has(h)) m.delete(h)
    }

    function smartSort(list) {
      list.sort((a, b) => a.rank - b.rank || (a.rank === RANK.downloading ? cmp(a.prev, b.prev) || cmp(a.eta, b.eta) : cmp(a.key, b.key)))
      let s = 0
      while (s < list.length && list[s].rank < RANK.downloading) s++
      let e = s
      while (e < list.length && list[e].rank === RANK.downloading) e++
      for (let i = s + 1; i < e; i++) {
        for (let j = i; j > s && list[j].eta < list[j - 1].eta * OVERTAKE; j--) [list[j], list[j - 1]] = [list[j - 1], list[j]]
      }
    }

    function remember(list) {
      order.clear()
      sectionOf.clear()
      list.forEach(({ t, section }, i) => {
        order.set(t.hash, i)
        sectionOf.set(t.hash, section)
      })
    }

    function row({ t, section, reason, doneAt }, now) {
      const r = Torrent.present(t, colors)
      r.section = section
      r.tone = section === "problem" ? "error" : section === "done" ? "done" : r.group
      r.label = reason || (section === "done" ? `Done ${fmt.time(doneAt)}` : r.label)
      r.eta = section === "downloading" ? fmt.eta(t.eta, now) : ""
      return r
    }

    function urgent(server, outage) {
      const free = server.free_space_on_disk
      if (outage) return { key: "offline", text: outage }
      if (free != null && free < minFreeGB * GB) return { key: "disk", text: `Disk almost full · ${Format.size(free)} free` }
      if (server.connection_status === "firewalled") return { key: "firewall", text: "Firewalled · peers can't reach you" }
      return null
    }

    function sample(server, outage, now) {
      if (server === lastServer && !outage && now - sampledAt < MIN) return
      lastServer = server
      sampledAt = now
      spark[sparkHead] = outage ? 0 : server.dl_info_speed || 0
      sparkHead = (sparkHead + 1) % spark.length
      if (sparkLen < spark.length) sparkLen++
      sparkline = sparkPath()
    }

    function step({ torrents = [], finished = new Set(), server = {}, outage = "", now = Date.now() }) {
      const f = { quiet: first, events: [], finished, rowPulses: new Set(), groups: {}, counts: { problem: 0, downloading: 0, done: 0, seeding: 0, today: 0 } }
      first = false
      const today = fmt.midnight(now)
      const list = []
      for (const t of torrents) {
        const item = classify(t, now, today, f)
        if (!(item.reason && !sorter) && !Torrent.matchesFilter(t, viewFilter)) continue
        f.groups[item.group] = (f.groups[item.group] || 0) + 1
        list.push(item)
      }
      forget(torrents)
      if (sorter) list.sort((a, b) => sorter(a.t, b.t))
      else smartSort(list)
      remember(list)

      const { counts } = f
      const rows = list.slice(0, maxItems).map(item => row(item, now))
      const free = server.free_space_on_disk
      const alert = urgent(server, outage)
      const alertPulse = !f.quiet && alert !== null && alert.key !== alertKey
      alertKey = alert && alert.key

      const idle = idleCollapse && !alert && !counts.problem && !counts.downloading && !counts.done
      sample(server, outage, now)

      return {
        ...f, rows, alert, alertPulse, idle,
        more: list.length - rows.length,
        total: list.length,
        turtle: Boolean(server.use_alt_speed_limits),
        dl: outage ? 0 : server.dl_info_speed || 0,
        ul: outage ? 0 : server.up_info_speed || 0,
        spark: idle ? "" : sparkline,
        summary: ["All quiet", counts.seeding && `${counts.seeding} seeding`, free != null && `${Format.size(free)} free`, counts.today && `${counts.today} done today`].filter(Boolean).join(" · "),
        spotlight: [
          free != null && { label: "Free disk", value: Format.size(free) },
          { label: "Done today", value: String(counts.today) },
          { label: "This session", value: `↓ ${Format.size(server.dl_info_data)}  ↑ ${Format.size(server.up_info_data)}` },
          server.global_ratio != null && { label: "Share ratio", value: Number(server.global_ratio).toFixed(2) }
        ].filter(Boolean)
      }
    }

    return { step }
  }

  return { create }
})
