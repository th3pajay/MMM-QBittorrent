const LOGIN = "/api/v2/auth/login"
const VERSION = "/api/v2/app/version"
const MAINDATA = "/api/v2/sync/maindata"
const TORRENTS = "/api/v2/torrents/"
const INITIAL_SYNC_TIMEOUT_MS = 20000
const TORRENT_FIELDS = ["name", "state", "progress", "size", "dlspeed", "upspeed", "eta", "ratio", "num_seeds", "num_leechs", "added_on", "completion_on", "uploaded", "downloaded"]
const SERVER_FIELDS = ["dl_info_speed", "up_info_speed", "dl_info_data", "up_info_data", "dl_rate_limit", "up_rate_limit", "free_space_on_disk", "connection_status", "global_ratio", "use_alt_speed_limits"]

const isAuthStatus = status => status === 401 || status === 403
const merge = (target, source, fields) => {
  for (const field of fields) if (field in source) target[field] = source[field]
  return target
}
const FORM = { "Content-Type": "application/x-www-form-urlencoded" }

function createSession({ connection, adapter, log = () => {}, onPhase = () => {} }) {
  const { host, username, password } = connection
  let cookie = null
  let majorVersion = 4
  let loginInFlight = null
  let rid = 0
  let serverState = {}
  const store = new Map()

  function resetSync() {
    rid = 0
    serverState = {}
    store.clear()
  }

  const failure = (reason, message, status) => ({ ok: false, reason, message, ...(status !== undefined && { status }) })

  function classify(err) {
    if (err && err.code === "TIMEOUT") return failure("timeout", "Request timeout")
    return failure("network", err ? err.message : "Network error")
  }

  async function detectVersion() {
    try {
      const res = await adapter.request({
        url: `${host}${VERSION}`,
        headers: { Cookie: cookie },
        timeout: 3000
      })
      if (res.status >= 200 && res.status < 300) {
        const major = parseInt(res.body.replace(/^v/i, "").split(".")[0], 10)
        if (!isNaN(major)) {
          majorVersion = major
        }
      }
    } catch (e) {
      log(`Version detection failed, defaulting to v${majorVersion} API: ${e.message}`)
    }
  }

  async function login() {
    onPhase("signing-in")
    let res
    try {
      res = await adapter.request({
        url: `${host}${LOGIN}`,
        method: "POST",
        headers: FORM,
        body: `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`,
        timeout: 5000
      })
    } catch (e) {
      log(`Auth error: ${e.message}`)
      return classify(e)
    }

    if (res.status !== 401 && (res.status < 200 || res.status >= 300)) {
      log(`Auth failed with HTTP status ${res.status}`)
      return failure("auth", `Login failed with HTTP ${res.status}`, res.status)
    }
    if (res.status !== 204 && res.body !== "Ok.") {
      log(`Auth failed. Verify username and password. qBittorrent returned "${res.body}"`)
      return failure("auth", "Login rejected: check username and password")
    }

    const cookies = [].concat(res.headers["set-cookie"] || []).join("; ")
    if (!cookies) {
      log("Auth failed: No session cookie received")
      return failure("auth", "Login returned no session cookie")
    }
    const sid = cookies.match(/\b(QBT_)?SID(_\d+)?=[^;]+/)
    cookie = sid ? sid[0].trim() : cookies.split(";")[0].trim()
    resetSync()
    await detectVersion()
    return { ok: true }
  }

  async function ensureLogin() {
    if (cookie) return { ok: true }
    if (!loginInFlight) loginInFlight = login().finally(() => { loginInFlight = null })
    return loginInFlight
  }

  function noteStatus(status) {
    if (isAuthStatus(status)) {
      log("Auth may have expired, clearing cookie")
      cookie = null
    }
  }

  const authedGet = (path, timeout) => adapter.request({ url: `${host}${path}`, headers: { Cookie: cookie }, timeout })

  function verbFor(action) {
    return majorVersion >= 5
      ? (action === "pause" ? "stop" : "start")
      : (action === "start" ? "resume" : "pause")
  }

  return {
    async snapshot({ timeout = 2000 } = {}) {
      const loggedIn = await ensureLogin()
      if (!loggedIn.ok) return loggedIn

      const initial = rid === 0
      if (initial) onPhase("syncing")
      let res
      try {
        res = await authedGet(`${MAINDATA}?rid=${rid}`, initial ? Math.max(timeout, INITIAL_SYNC_TIMEOUT_MS) : timeout)
      } catch (e) {
        log(`Fetch error: ${e.message}`)
        return classify(e)
      }

      if (res.status < 200 || res.status >= 300) {
        log(`Fetch failed with status ${res.status}`)
        noteStatus(res.status)
        return failure(isAuthStatus(res.status) ? "auth" : "http", `HTTP ${res.status}`, res.status)
      }

      let data
      try {
        data = JSON.parse(res.body)
      } catch (e) {
        resetSync()
        return failure("parse", `Invalid sync response: ${e.message}`)
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        resetSync()
        log(`Unexpected API response type: ${typeof data}`)
        return failure("parse", "Unexpected sync response format")
      }

      if (data.full_update) {
        store.clear()
        serverState = {}
      }
      for (const [hash, fields] of Object.entries(data.torrents || {})) store.set(hash, merge(store.get(hash) || { hash }, fields, TORRENT_FIELDS))
      for (const hash of data.torrents_removed || []) store.delete(hash)
      merge(serverState, data.server_state || {}, SERVER_FIELDS)
      rid = data.rid ?? rid
      return { ok: true, torrents: [...store.values()], transferInfo: Object.keys(serverState).length ? { ...serverState } : null }
    },

    async applyActions(wanted) {
      const failed = []
      const grouped = new Map([["pause", []], ["start", []]])
      for (const [hash, action] of wanted) (store.has(hash) && grouped.get(action) || failed).push(hash)
      if (failed.length > 0) log("Skipping an unknown action or torrent")

      const loggedIn = await ensureLogin()
      if (!loggedIn.ok) return { failed: [...wanted.keys()], reason: loggedIn.reason }

      for (const [action, hashes] of grouped) {
        if (hashes.length === 0) continue
        const post = () => adapter.request({
          url: `${host}${TORRENTS}${verbFor(action)}`,
          method: "POST",
          headers: { Cookie: cookie, ...FORM, Origin: host, Referer: `${host}/`, "X-Requested-With": "XMLHttpRequest" },
          body: `hashes=${hashes.join("|")}`,
          timeout: 5000
        })
        try {
          let res = await post()
          if (res.status === 404) {
            majorVersion = majorVersion >= 5 ? 4 : 5
            log(`Action endpoint not found, switching to the v${majorVersion} endpoints`)
            res = await post()
          }
          if (res.status < 200 || res.status >= 300) {
            failed.push(...hashes)
            log(`Batch ${action} failed with status ${res.status}: ${res.body}`)
            noteStatus(res.status)
          }
        } catch (e) {
          failed.push(...hashes)
          log(`Batch ${action} error: ${e.message}`)
        }
      }
      return { failed }
    }
  }
}

module.exports = { createSession }
