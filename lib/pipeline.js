const { createSession } = require("./qb-session")
const Torrent = require("./torrent")

const BATCH_DELAY_MS = 100
const FOLLOW_UP_MS = [800, 2500]
const MAX_QUEUED = 50
const MAX_BACKOFF_MS = 40000
const IDLE_MULTIPLIER = 4
const MAX_LOG_CHARS = 200

function createPipeline({ connection, polling, adapter, onUpdate, onError, onActionFailed, onPhase, log: write = () => {}, timers = globalThis, random = Math.random }) {
  const log = msg => write(String(msg).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").slice(0, MAX_LOG_CHARS))
  const session = createSession({ connection, adapter, log, onPhase })
  const base = polling.updateInterval
  let queue = new Map()
  let flushTimer = null
  let pollTimer = null
  let interval = null
  let lastSent = null
  let failures = 0
  let busy = false
  let rerun = false
  let paused = false
  let suspended = false
  let stopped = false

  function pollEvery(ms) {
    if (ms === interval) return
    timers.clearInterval(pollTimer)
    interval = ms
    pollTimer = timers.setInterval(() => {
      if (!paused && !suspended) poll()
    }, ms)
  }

  function fail({ reason, message }) {
    failures++
    lastSent = null
    const persistent = failures >= polling.maxConsecutiveFailures
    paused = persistent && polling.pauseOnRepeatedFailures
    log(`Poll failed (${reason}: ${message}). Consecutive failures: ${failures}${paused ? ", pausing" : ""}`)
    pollEvery(Math.max(base, Math.min(Math.round(base * 2 ** (failures - 1) * (0.75 + random() * 0.5)), MAX_BACKOFF_MS)))
    onError({ reason, failures, persistent, paused })
  }

  function succeed({ torrents, transferInfo }) {
    failures = 0
    paused = false
    const data = { torrents, transferInfo }
    const text = JSON.stringify(data)
    if (text !== lastSent) {
      lastSent = text
      onUpdate(data)
    }
    pollEvery(torrents.some(t => Torrent.describe(t.state).active) ? base : base * IDLE_MULTIPLIER)
  }

  async function poll() {
    if (busy || stopped) return
    busy = true
    const result = await session.snapshot({ timeout: polling.pollTimeout }).catch(e => ({ ok: false, reason: "parse", message: `Invalid sync data: ${e.message}` }))
    busy = false
    if (stopped) return
    if (result.ok) succeed(result)
    else fail(result)
    if (!rerun) return
    rerun = false
    return poll()
  }

  async function flush() {
    const wanted = queue
    queue = new Map()
    flushTimer = null
    const { failed, reason } = await session.applyActions(wanted)
    if (stopped) return
    if (failed.length > 0) onActionFailed(failed)
    if (reason === "auth") return log("Re-auth failed, dropped action queue")
    pollEvery(base)
    FOLLOW_UP_MS.forEach(ms => timers.setTimeout(poll, ms))
    if (busy) rerun = true
    else await poll()
  }

  function resume() {
    suspended = false
    paused = false
    return poll()
  }

  return {
    resume,

    start() {
      pollEvery(base)
      poll()
    },

    stop() {
      stopped = true
      timers.clearInterval(pollTimer)
      timers.clearTimeout(flushTimer)
    },

    suspend() {
      suspended = true
    },

    replay() {
      lastSent = null
      return resume()
    },

    act(request) {
      if (stopped || !request?.hash || queue.size >= MAX_QUEUED) return
      queue.set(request.hash, request.action)
      if (!flushTimer) flushTimer = timers.setTimeout(flush, BATCH_DELAY_MS)
    }
  }
}

module.exports = { createPipeline }
