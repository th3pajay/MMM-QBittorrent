(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") module.exports = factory()
  else root.MMMQBTorrent = factory()
})(typeof self !== "undefined" ? self : this, function () {
  const STATES = new Map(Object.entries({
    downloading:  { group: "downloading", label: "Downloading", sortRank: 5, active: true },
    forcedDL:     { group: "downloading", label: "Downloading", sortRank: 5, active: true },
    metaDL:       { group: "downloading", label: "Metadata", sortRank: 5, active: true },
    forcedMetaDL: { group: "downloading", label: "Metadata", sortRank: 5, active: true },
    uploading:    { group: "seeding", label: "Seeding", sortRank: 4 },
    forcedUP:     { group: "seeding", label: "Seeding", sortRank: 4 },
    stalledUP:    { group: "seeding", label: "Seeding", sortRank: 4 },
    queuedUP:     { group: "seeding", label: "Queued", sortRank: 1 },
    pausedUP:     { group: "paused", label: "Paused", sortRank: 2 },
    stoppedUP:    { group: "paused", label: "Paused", sortRank: 2 },
    pausedDL:     { group: "paused", label: "Paused", sortRank: 2 },
    stoppedDL:    { group: "paused", label: "Paused", sortRank: 2 },
    stalledDL:    { group: "stalled", label: "Stalled", sortRank: 1 },
    queuedDL:     { group: "stalled", label: "Queued", sortRank: 1 },
    checkingDL:   { group: "stalled", label: "Checking", sortRank: 1, checking: true },
    checkingUP:   { group: "stalled", label: "Checking", sortRank: 1, checking: true },
    checkingResumeData: { group: "stalled", label: "Checking", sortRank: 1, checking: true },
    allocating:   { group: "stalled", label: "Allocating", sortRank: 1 },
    moving:       { group: "stalled", label: "Moving", sortRank: 1 },
    error:        { group: "error", label: "Error", sortRank: 3 },
    missingFiles: { group: "error", label: "Missing files", sortRank: 3 }
  }).map(([state, s]) => [state, { active: false, checking: false, ...s, stopped: s.group === "paused" || s.group === "error" }]))

  const describe = state => STATES.get(state) || { group: "stalled", label: state, sortRank: 0, active: false, checking: false, stopped: false }

  function matchesFilter(torrent, viewFilter) {
    switch (viewFilter) {
      case "downloading": return describe(torrent.state).active
      case "completed": return torrent.progress === 1
      case "paused": return describe(torrent.state).group === "paused"
      default: return true
    }
  }

  function present(torrent, colors) {
    const { group, label, stopped } = describe(torrent.state)
    const progress = torrent.progress || 0
    const bar = group === "error" ? "error" : progress >= 1 ? "seeding" : group === "paused" ? "stalled" : group
    return {
      hash: torrent.hash,
      torrent, group, label, stopped, progress, bar,
      pct: Math.floor(progress * 100),
      glyph: stopped ? "▶" : "⏸",
      action: stopped ? "start" : "pause",
      active: torrent.dlspeed > 0,
      barColor: colors.progressBar[bar] || "",
      badgeColor: colors.statusBadge[group] || ""
    }
  }

  return { describe, matchesFilter, present }
})
