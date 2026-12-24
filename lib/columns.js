(function (root, factory) {
  if (typeof module === "object" && module.exports && typeof window === "undefined") {
    module.exports = factory(require("./torrent"), require("./format"))
  } else {
    root.MMMQBColumns = factory(root.MMMQBTorrent, root.MMMQBFormat)
  }
})(typeof self !== "undefined" ? self : this, function (Torrent, Format) {
  const FLIP_MS = 260

  const text = (read, { flash = false } = {}) => ({
    patch(td, t, ctx) {
      const next = read(t, ctx)
      if (td._v === next) return
      if (flash && td._v !== undefined && next) ctx.motion.flashTick(td, `${t.hash}:${ctx.column}`)
      td._v = next
      td.textContent = next
    }
  })

  const make = (tag, className) => {
    const node = document.createElement(tag)
    node.className = className
    return node
  }

  const progress = {
    build(td, ctx) {
      const cell = make("div", "qb-progress-cell")
      td.appendChild(cell)
      if (ctx.config.showProgressBar) {
        const track = make("div", "qb-progress-bar-container")
        td._bar = make("div", "qb-progress-bar")
        track.appendChild(td._bar)
        cell.appendChild(track)
      }
      td._label = make("div", td._bar ? "qb-progress-text" : "qb-progress-text-only")
      cell.appendChild(td._label)
    },
    patch(td, t, { p, motion, finished }) {
      const bar = td._bar
      const className = `qb-progress-bar ${p.bar}${p.active ? " is-active" : ""}`
      if (td._pct !== p.pct) {
        td._pct = p.pct
        td._label.textContent = `${p.pct}%`
        if (bar) bar.style.width = `${p.pct}%`
      }
      if (bar && td._class !== className) {
        td._class = className
        bar.className = className
        bar.style.background = p.barColor
      }
      if (finished.has(t.hash)) motion.triggerComplete(bar, td._label, t.hash)
    }
  }

  const status = {
    build: td => td.appendChild(make("span", "")),
    patch(td, t, { p, motion }) {
      if (td._state === t.state) return
      const badge = td.firstChild
      badge.className = `qb-status-badge status-${p.group}`
      badge.textContent = p.label
      badge.style.backgroundColor = p.badgeColor
      if (td._state !== undefined) motion.flashTick(badge, `${t.hash}:badge`, "qb-badge-flip", FLIP_MS)
      td._state = t.state
    }
  }

  const actions = {
    build: td => td.appendChild(make("div", "")),
    patch(td, t, { p, motion }) {
      const btn = td.firstChild
      if (btn.textContent === p.glyph) return
      const flash = btn.textContent !== ""
      btn.className = `qb-action ${p.stopped ? "action-play" : "action-pause"}`
      btn.textContent = p.glyph
      btn.dataset.hash = t.hash
      btn.dataset.action = p.action
      if (flash) motion.flashTick(btn, `${t.hash}:glyph`, "qb-glyph-fade", FLIP_MS)
    }
  }

  const DEFINITIONS = {
    name:     { label: "Name",       align: "left",   bold: true, cell: text(t => t.name || "Unknown") },
    size:     { label: "Size",       align: "right",  cell: text(t => Format.size(t.size)) },
    progress: { label: "Progress",   align: "center", bold: true, cell: progress },
    status:   { label: "Status",     align: "center", bold: true, cell: status },
    seeds:    { label: "Seeds",      align: "center", cell: text(t => String(t.num_seeds || 0)) },
    peers:    { label: "Peers",      align: "center", cell: text(t => String(t.num_leechs || 0)) },
    dlspeed:  { label: "Down Speed", align: "right",  cell: text(t => Format.speed(t.dlspeed), { flash: true }) },
    upspeed:  { label: "Up Speed",   align: "right",  cell: text(t => Format.speed(t.upspeed), { flash: true }) },
    eta:      { label: "ETA",        align: "center", cell: text(t => Format.eta(t.eta)) },
    ratio:    { label: "Ratio",      align: "center", cell: text(t => (t.ratio || 0).toFixed(2)) },
    added_on: { label: "Added",      align: "center", cell: text((t, ctx) => Format.date(t.added_on, ctx.locale)) },
    actions:  { label: "Actions",    align: "center", cell: actions }
  }

  function createHeaderRow(columns) {
    const tr = document.createElement("tr")
    tr.className = "qb-header-row"
    for (const name of columns) {
      const def = DEFINITIONS[name]
      const th = document.createElement("th")
      th.className = `qb-th col-${name}`
      th.textContent = def.label
      th.style.textAlign = def.align
      tr.appendChild(th)
    }
    return tr
  }

  function createRow(torrent, ctx, { enter = false } = {}) {
    const row = document.createElement("tr")
    row._cells = ctx.config.columns.map(name => {
      const def = DEFINITIONS[name]
      const td = make("td", `qb-td col-${name}`)
      td.style.textAlign = def.align
      if (def.bold) td.style.fontWeight = "bold"
      if (def.cell.build) def.cell.build(td, ctx)
      row.appendChild(td)
      return { name, cell: def.cell, td }
    })
    patchRow(row, torrent, ctx)
    if (enter && !ctx.motion.reduced()) row.classList.add("qb-row-enter")
    return row
  }

  function patchRow(row, torrent, ctx) {
    const cellCtx = { ...ctx, p: Torrent.present(torrent, ctx.config.colors) }
    if (row._group !== cellCtx.p.group) {
      row._group = cellCtx.p.group
      row.className = `qb-row state-${row._group}`
    }
    for (const { name, cell, td } of row._cells) {
      cellCtx.column = name
      cell.patch(td, torrent, cellCtx)
    }
  }

  return { createHeaderRow, createRow, patchRow }
})
