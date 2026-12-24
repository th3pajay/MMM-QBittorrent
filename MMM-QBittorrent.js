const MMMQB_SCRIPTS = ["config", "format", "torrent", "torrent-view", "connection-status", "triage", "roller", "motion", "columns", "glance", "table"];

const mmmqbEscape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

Module.register("MMM-QBittorrent", {
  defaults: {},

  start() {
    const missing = MMMQB_SCRIPTS.filter(n => !window[`MMMQB${n.replace(/(^|-)(\w)/g, (_, dash, c) => c.toUpperCase())}`]);
    if (missing.length > 0) {
      this.startError = `Failed to load: ${missing.join(", ")}`;
      console.error("[MMM-QBittorrent]", this.startError);
      return;
    }

    this.view = MMMQBTorrentView.create();
    this.connection = MMMQBConnectionStatus.create();
    const position = this.data?.position || "";
    const normalized = MMMQBConfig.normalize(this.config);
    normalized.warnings.forEach(w => console.warn("[MMM-QBittorrent]", w));
    this.normalizedConfig = normalized.display;
    this.motion = MMMQBMotion.create();
    const layout = this.normalizedConfig.layout === "glance" ? MMMQBGlance : MMMQBTable;
    this.layout = layout.create({
      config: this.normalizedConfig,
      motion: this.motion,
      view: this.view,
      locale: this.config.language || navigator.language,
      align: this.normalizedConfig.headerAlign || ["right", "center"].find(side => position.includes(side)) || "left",
      emit: (type, payload) => {
        this.sendNotification(type, payload);
        if (!normalized.notifications.showAlert) return;
        const done = type === "QB_TORRENT_COMPLETED";
        this.sendNotification("SHOW_ALERT", { type: "notification", title: done ? "Download complete" : "Torrent problem", message: mmmqbEscape(done ? payload.name : `${payload.name}: ${payload.reason}`) });
      }
    });

    this.layout.el.addEventListener("click", e => {
      const btn = e.target.closest(".qb-action");
      if (!btn) return;
      const { hash, action } = btn.dataset;
      this.sendSocketNotification("QB_ACTION", { hash, action });
      this.view.expect(hash, action);
      this.render();
    });

    this.sendSocketNotification("QB_INIT", this.config);
  },

  getScripts() {
    return MMMQB_SCRIPTS.map(name => this.file(`lib/${name}.js`));
  },

  getStyles() {
    return ["styles.css"];
  },

  stop() {
    clearTimeout(this.redrawTimer);
    if (this.motion) this.motion.dispose();
    if (this.layout) this.layout.stop();
  },

  suspend() {
    clearTimeout(this.redrawTimer);
    this.sendSocketNotification("QB_SUSPEND", {});
  },

  resume() {
    this.render();
    this.sendSocketNotification("QB_RESUME", {});
  },

  /** @param {string} notification @param {any} payload */
  socketNotificationReceived(notification, payload) {
    if (!this.layout) return;
    if (notification === "QB_UPDATE") this.view.ingest(payload.torrents, payload.transferInfo);
    else if (notification === "QB_ACTION_FAILED") this.view.cancel(payload.hashes);
    this.connection.take(notification, payload);
    this.render();
  },

  render() {
    if (!this.layout) return;
    clearTimeout(this.redrawTimer);
    const status = this.connection.read();
    try {
      this.layout.update(status);
    } catch (error) {
      console.error("[MMM-QBittorrent] Error rendering layout:", error);
      this.layout.update({ state: "error", message: `Module Error: ${error.message}`, details: "Check browser console for details", link: "offline", ssl: false });
    }
    if (status.state === "ok" && !this.hidden) this.redrawTimer = setTimeout(() => this.render(), this.view.redrawIn());
  },

  /** @returns {HTMLElement} */
  getDom() {
    const wrapper = document.createElement("div");

    if (this.startError || !this.layout) {
      wrapper.className = "mmm-qb";
      const msg = document.createElement("div");
      msg.className = "dimmed small qb-status-message";
      msg.style.color = "#ff6b6b";
      msg.textContent = `MMM-QBittorrent did not start: ${this.startError || "start() did not complete (see browser console)"}`;
      wrapper.appendChild(msg);
      return wrapper;
    }

    wrapper.style.transform = `scale(${this.normalizedConfig.scale})`;
    wrapper.style.transformOrigin = (this.data?.position || "").includes("bottom") ? "bottom left" : "top left";
    wrapper.appendChild(this.layout.el);
    this.render();
    return wrapper;
  }
});
