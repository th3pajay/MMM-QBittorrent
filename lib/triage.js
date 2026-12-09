(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") module.exports = factory(require("./config"), require("./torrent-state"), require("./format"))
  else root.MMMQBTriage = factory(root.MMMQBConfig, root.MMMQBTorrentState, root.MMMQBFormat)
})(typeof self !== "undefined" ? self : this, function (Config, TorrentState, Format) {
  const RANK = { problem: 0, downloading: 1, done: 2, rest: 3 }
  const MIN = 60000
  const DAY = 86400000
  const GB = 1073741824
  const INFINITE_ETA = Config.CONSTANTS.INFINITE_ETA
  const BROKEN = { error: "Error", missingFiles: "Missing files" }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

  function clock(locale) {
    const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" })
    const day = new Intl.DateTimeFormat(locale, { weekday: "short" })
    const midnight = ms => new Date(ms).setHours(0, 0, 0, 0)
    return {
      midnight,
      time: ms => time.format(ms),
      eta(seconds, now) {
        if (!(seconds > 0) || seconds >= INFINITE_ETA) return ""
        if (seconds < 3600) return `${Format.eta(seconds)} left`
        const at = now + seconds * 1000
        const days = Math.round((midnight(at) - midnight(now)) / DAY)
        const t = time.format(at)
        return days === 0 ? `ready ~${t}` : days === 1 ? `tomorrow ${t}` : `${day.format(at)} ${t}`
      }
    }
  }

  function create(options = {}) {
    const opts = { stalledMinutes: 10, minFreeGB: 10, maxItems: 4, doneMinutes: 30, overtake: 0.75, idleCollapse: true, sparkPoints: 120, locale: undefined, ...options }
    const fmt = clock(opts.locale)
    const stallSince = new Map()
    const problemSince = new Map()
    const progressOf = new Map()
    const order = new Map()
    const groupOf = new Map()
    const shownAt = new Map()
    const spark = new Float64Array(opts.sparkPoints)
    let sparkLen = 0
    let sparkHead = 0
    let alertKeys = new Set()
    let lastServer = null
    let first = true

    function reset() {
      for (const m of [stallSince, problemSince, progressOf, order, groupOf, shownAt]) m.clear()
      sparkLen = 0
      sparkHead = 0
      alertKeys = new Set()
      lastServer = null
      first = true
    }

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

    function step({ torrents = [], server = {}, online = true, now = Date.now() }) {
      const quiet = first
      first = false
      const events = []
      const rowPulses = new Set()
      const completed = new Set()
      const today = fmt.midnight(now)
      const doneMs = opts.doneMinutes * MIN
      const counts = { problem: 0, downloading: 0, done: 0, seeding: 0, today: 0 }
      const groups = {}
      const list = new Array(torrents.length)

      for (let i = 0; i < torrents.length; i++) {
        const t = torrents[i]
        const d = TorrentState.describe(t.state)
        const progress = t.progress || 0
        const finished = t.completion_on > 0 ? t.completion_on * 1000 : 0
        let reason = BROKEN[t.state] || ""
        if (t.state === "stalledDL") {
          if (!stallSince.has(t.hash)) stallSince.set(t.hash, now)
          const mins = Math.floor((now - stallSince.get(t.hash)) / MIN)
          if (mins >= opts.stalledMinutes) reason = `Stalled ${mins}m`
        } else stallSince.delete(t.hash)
        const group = reason ? "problem" : progress >= 1 ? (finished && now - finished < doneMs ? "done" : "rest") : d.paused ? "rest" : "downloading"
        if (group !== "rest") counts[group]++
        groups[d.group] = (groups[d.group] || 0) + 1
        if (!reason && !d.paused && d.barGroup === "seeding") counts.seeding++
        if (finished >= today) counts.today++
        if (!reason) problemSince.delete(t.hash)
        else if (!problemSince.has(t.hash)) {
          problemSince.set(t.hash, now)
          if (!quiet) {
            rowPulses.add(t.hash)
            events.push({ type: "QB_TORRENT_PROBLEM", payload: { hash: t.hash, name: t.name, reason } })
          }
        }
        const was = progressOf.get(t.hash)
        if (was !== undefined && was < 1 && progress >= 1) {
          completed.add(t.hash)
          events.push({ type: "QB_TORRENT_COMPLETED", payload: { hash: t.hash, name: t.name, size: t.size } })
        }
        progressOf.set(t.hash, progress)
        list[i] = {
          t, d, group, reason, finished,
          rank: RANK[group],
          eta: t.dlspeed > 0 && t.eta > 0 && t.eta < INFINITE_ETA ? t.eta : Infinity,
          prev: order.has(t.hash) && groupOf.get(t.hash) === group ? order.get(t.hash) : Infinity,
          key: group === "problem" ? problemSince.get(t.hash) : group === "done" ? -finished : -(t.added_on || 0)
        }
      }

      if (progressOf.size > torrents.length) {
        const live = new Set(torrents.map(t => t.hash))
        for (const m of [progressOf, stallSince, problemSince, groupOf, shownAt]) for (const h of m.keys()) if (!live.has(h)) m.delete(h)
      }

      if (opts.sorter) list.sort((a, b) => opts.sorter(a.t, b.t))
      else list.sort((a, b) => a.rank - b.rank || (a.rank === RANK.downloading ? cmp(a.prev, b.prev) || cmp(a.eta, b.eta) : cmp(a.key, b.key)))
      let s = 0
      while (!opts.sorter && s < list.length && list[s].rank < RANK.downloading) s++
      let e = s
      while (!opts.sorter && e < list.length && list[e].rank === RANK.downloading) e++
      for (let i = s + 1; i < e; i++) {
        for (let j = i; j > s && list[j].eta < list[j - 1].eta * opts.overtake; j--) {
          const x = list[j]
          list[j] = list[j - 1]
          list[j - 1] = x
        }
      }
      order.clear()
      for (let i = 0; i < list.length; i++) {
        order.set(list[i].t.hash, i)
        groupOf.set(list[i].t.hash, list[i].group)
      }

      const shown = Math.min(opts.maxItems, list.length)
      const rows = new Array(shown)
      for (let i = 0; i < shown; i++) {
        const { t, d, group, reason, finished } = list[i]
        const before = shownAt.get(t.hash)
        const progress = t.progress || 0
        rows[i] = {
          hash: t.hash,
          torrent: t,
          name: t.name,
          group,
          progress,
          pct: Math.floor(progress * 100),
          tone: group === "problem" ? "error" : group === "done" ? "done" : d.group,
          label: reason || (group === "done" ? `Done ${fmt.time(finished)}` : d.label),
          eta: group === "downloading" ? fmt.eta(t.eta, now) : "",
          active: t.dlspeed > 0,
          stopped: d.stopped,
          moved: before !== undefined && before !== i
        }
      }
      shownAt.clear()
      for (let i = 0; i < shown; i++) shownAt.set(rows[i].hash, i)

      const free = server.free_space_on_disk
      const alerts = []
      if (!online) alerts.push({ key: "offline", text: "qBittorrent unreachable · retrying" })
      if (free != null && free < opts.minFreeGB * GB) alerts.push({ key: "disk", text: `Disk almost full · ${Format.size(free)} free` })
      if (server.connection_status === "firewalled") alerts.push({ key: "firewall", text: "Firewalled · peers can't reach you" })
      const alertPulses = quiet ? [] : alerts.filter(a => !alertKeys.has(a.key)).map(a => a.key)
      alertKeys = new Set(alerts.map(a => a.key))

      const idle = opts.idleCollapse && online && !counts.problem && !counts.downloading && !counts.done && !alerts.length
      if (server !== lastServer || !online) {
        lastServer = server
        spark[sparkHead] = online ? server.dl_info_speed || 0 : 0
        sparkHead = (sparkHead + 1) % spark.length
        if (sparkLen < spark.length) sparkLen++
      }

      return {
        quiet, online, rows, counts, groups, alerts, alertPulses, rowPulses, completed, events, idle,
        more: list.length - shown,
        total: list.length,
        turtle: Boolean(server.use_alt_speed_limits),
        firewalled: server.connection_status === "firewalled",
        dl: online ? server.dl_info_speed || 0 : 0,
        ul: online ? server.up_info_speed || 0 : 0,
        spark: idle ? "" : sparkPath(),
        summary: ["All quiet", counts.seeding && `${counts.seeding} seeding`, free != null && `${Format.size(free)} free`, counts.today && `${counts.today} done today`].filter(Boolean).join(" · "),
        spotlight: [
          free != null && { label: "Free disk", value: Format.size(free) },
          { label: "Done today", value: String(counts.today) },
          { label: "This session", value: `↓ ${Format.size(server.dl_info_data)}  ↑ ${Format.size(server.up_info_data)}` },
          server.global_ratio != null && { label: "Share ratio", value: Number(server.global_ratio).toFixed(2) }
        ].filter(Boolean)
      }
    }

    return { step, reset, options: opts }
  }

  return { create }
})
