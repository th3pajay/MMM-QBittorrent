(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") {
    module.exports = factory(require("./torrent"), require("./format"))
  } else {
    root.MMMQBTorrentView = factory(root.MMMQBTorrent, root.MMMQBFormat)
  }
})(typeof self !== "undefined" ? self : this, function (Torrent, Format) {
  const PENDING_MS = 4000
  const REDRAW_MS = 60000
  const MAX_HEADER_STATS = 9

  const num = field => (a, b) => (a[field] || 0) - (b[field] || 0)
  const etaValue = t => (t.eta === Format.INFINITE_ETA ? Infinity : (t.eta || 0))

  const COMPARATORS = {
    name: (a, b) => (a.name || "").localeCompare(b.name || ""),
    size: num("size"),
    progress: num("progress"),
    status: (a, b) => Torrent.describe(b.state).sortRank - Torrent.describe(a.state).sortRank,
    seeds: num("num_seeds"),
    peers: num("num_leechs"),
    dlspeed: num("dlspeed"),
    upspeed: num("upspeed"),
    eta: (a, b) => etaValue(a) - etaValue(b),
    ratio: num("ratio"),
    added_on: num("added_on")
  }

  const newest = (a, b) => (b.added_on || 0) - (a.added_on || 0) || (a.hash < b.hash ? -1 : 1)

  const sorter = (sortBy, sortOrder) => {
    const cmp = COMPARATORS[sortBy]
    if (!cmp) return newest
    const directed = sortOrder === "desc" ? (a, b) => cmp(b, a) : cmp
    return (a, b) => directed(a, b) || newest(a, b)
  }

  const predict = (t, stopped) => ({ ...t, actual: t, dlspeed: stopped ? 0 : t.dlspeed, state: stopped ? (t.progress >= 1 ? "pausedUP" : "pausedDL") : (t.progress >= 1 ? "uploading" : "downloading") })

  function hasChanged(oldT, newT) {
    if (!oldT) return true
    for (const field in newT) if (oldT[field] !== newT[field]) return true
    return false
  }

  const sumOf = (list, fn) => list.reduce((s, t) => s + fn(t), 0)

  function create() {
    const torrents = new Map()
    const reached = new Map()
    const pending = new Map()
    let finished = new Set()
    let all = []
    let transferInfo = null

    function expire(now) {
      for (const [hash, p] of pending) if (now >= p.until) pending.delete(hash)
    }

    function shown(t) {
      const p = pending.get(t.hash)
      if (!p) return t
      if (p.row?.actual !== t) p.row = predict(t, p.stopped)
      return p.row
    }

    function list() {
      if (pending.size > 0) expire(Date.now())
      return pending.size > 0 ? all.map(shown) : all
    }

    function store(t) {
      const existing = torrents.get(t.hash)
      if (!hasChanged(existing, t)) return existing
      if (!Torrent.describe(t.state).checking) {
        if (reached.get(t.hash) < 1 && t.progress >= 1) finished.add(t.hash)
        reached.set(t.hash, t.progress || 0)
      }
      torrents.set(t.hash, t)
      return t
    }

    const STAT_DEFS = {
      downloadedSession: { label: "DL Session", value: ({ info }) => info ? Format.size(info.dl_info_data) : "—" },
      uploadedSession: { label: "UL Session", value: ({ info }) => info ? Format.size(info.up_info_data) : "—" },
      downloadLimit: { label: "DL Limit", value: ({ info }) => info ? (info.dl_rate_limit > 0 ? Format.speed(info.dl_rate_limit) : "∞") : "—" },
      uploadLimit: { label: "UL Limit", value: ({ info }) => info ? (info.up_rate_limit > 0 ? Format.speed(info.up_rate_limit) : "∞") : "—" },
      totalShareRatio: {
        label: "Share Ratio",
        value: ({ all }) => {
          const up = sumOf(all, t => t.uploaded || 0)
          const down = sumOf(all, t => t.downloaded || 0)
          return down === 0 ? "—" : (up / down).toFixed(2)
        }
      },
      completionRatio: {
        label: "Complete",
        value: ({ all }) => all.length === 0 ? "—" : `${Math.round((all.filter(t => t.progress === 1).length / all.length) * 100)}%`
      },
      connectedSeeds: { label: "Seeds", value: ({ all }) => String(sumOf(all, t => t.num_seeds || 0)) },
      connectedLeechers: { label: "Leechers", value: ({ all }) => String(sumOf(all, t => t.num_leechs || 0)) },
      totalPeers: { label: "Peers", value: ({ all }) => String(sumOf(all, t => (t.num_seeds || 0) + (t.num_leechs || 0))) }
    }

    return {
      ingest(torrentList, info) {
        transferInfo = info || null
        all = torrentList.map(store)
        if (torrents.size > all.length) {
          const live = new Set(all.map(t => t.hash))
          for (const hash of torrents.keys()) if (!live.has(hash)) for (const m of [torrents, reached, pending, finished]) m.delete(hash)
        }
        for (const [hash, p] of pending) if (Torrent.describe(torrents.get(hash).state).stopped === p.stopped) pending.delete(hash)
      },

      expect(hash, action) {
        if (torrents.has(hash)) pending.set(hash, { stopped: action === "pause", until: Date.now() + PENDING_MS })
      },

      cancel(hashes) {
        for (const hash of hashes) pending.delete(hash)
      },

      redrawIn() {
        const now = Date.now()
        expire(now)
        return Math.min(REDRAW_MS, ...[...pending.values()].map(p => p.until - now))
      },

      takeFinished() {
        const taken = finished
        finished = new Set()
        return taken
      },

      select: ({ viewFilter, sortBy, sortOrder, maxItems }) => list().filter(t => Torrent.matchesFilter(t, viewFilter)).sort(sorter(sortBy, sortOrder)).slice(0, maxItems),

      list,

      info: () => transferInfo,

      aggregateSpeed() {
        let down = 0
        let up = 0
        for (const t of list()) {
          down += t.dlspeed || 0
          up += t.upspeed || 0
        }
        const parts = []
        if (down > 0) parts.push(`↓ ${Format.speed(down)}`)
        if (up > 0) parts.push(`↑ ${Format.speed(up)}`)
        return parts.join("  ")
      },

      headerStats(components) {
        const ctx = { info: transferInfo, all: list() }
        const results = []
        for (const key of components) {
          const def = STAT_DEFS[key]
          if (def) results.push({ key, label: def.label, value: def.value(ctx) })
        }
        return results.slice(0, MAX_HEADER_STATS)
      }
    }
  }

  return { create, sorter }
})
