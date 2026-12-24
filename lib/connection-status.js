(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") module.exports = factory()
  else root.MMMQBConnectionStatus = factory()
})(typeof self !== "undefined" ? self : this, function () {
  const PHASES = ["connecting", "signing-in", "syncing"]
  const PHASE_TEXT = ["Connecting to qBittorrent...", "Signing in...", "Syncing torrents..."]
  const CAUSES = new Map([
    ["auth", ["qBittorrent rejected the login", "Check the username and password"]],
    ["timeout", ["qBittorrent did not respond in time"]],
    ["network", ["Cannot reach qBittorrent", "Check the host and that the Web UI is on"]],
    ["http", ["qBittorrent returned an error"]],
    ["parse", ["Unexpected reply from qBittorrent"]],
    ["config", ["Invalid configuration", "See the MagicMirror log"]]
  ])

  function create() {
    let ssl = false
    let loaded = false
    let phase = 0
    let failure = null

    return {
      take(notification, payload) {
        if (notification === "QB_WARN") ssl = true
        else if (notification === "QB_PHASE") phase = Math.max(0, PHASES.indexOf(payload.phase))
        else if (notification === "QB_UPDATE") {
          loaded = true
          failure = null
        } else if (notification === "QB_ERROR") {
          failure = payload
          if (payload.paused) loaded = false
        }
      },

      read() {
        const [title, hint] = CAUSES.get(failure?.reason) || CAUSES.get("network")
        if (loaded) return { state: "ok", stale: Boolean(failure), message: failure ? `${title} · retrying` : "", details: "", link: failure ? "reconnecting" : "", ssl }
        if (failure?.persistent) return { state: "error", message: title, details: [hint, failure.failures && `${failure.failures} failed attempts`, failure.failures && failure.paused && "polling paused"].filter(Boolean).join(" · "), link: "offline", ssl }
        const step = `Step ${phase + 1} of ${PHASES.length}`
        return { state: "connecting", message: PHASE_TEXT[phase], details: failure ? `Retry ${failure.failures} · ${step}` : step, link: "", ssl }
      }
    }
  }

  return { create }
})
