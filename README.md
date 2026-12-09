# MMM-QBittorrent

A glanceable qBittorrent dashboard for [MagicMirror²](https://magicmirror.builders/). Read speeds, progress and problems from across the room, and pause or resume torrents with a tap.

![MagicMirror](https://img.shields.io/badge/MagicMirror-v2.33.0-blue)
![qBittorrent](https://img.shields.io/badge/qBittorrent-v4%20%7C%20v5-green)
![Version](https://img.shields.io/badge/Version-1.2.29-yellow)
![License](https://img.shields.io/badge/License-MIT-lightgrey)

<p align="center">
<img src="Media/MMM-QBittorrent.png?raw=true" alt="MMM-QBittorrent on a mirror" width="320"/>
</p>

## Install

```bash
cd ~/MagicMirror/modules
git clone https://github.com/th3pajay/MMM-QBittorrent.git
```

Enable the Web UI in qBittorrent, then add to `config/config.js`:

```javascript
{
  module: "MMM-QBittorrent",
  position: "bottom_left",
  config: {
    connection: { host: "http://192.168.1.100:8080", username: "user", password: "password" }
  }
}
```

That's it. No `npm install`, no build step.

<details>
<summary><b>Layouts</b>: glance (default) or table</summary>

| `display.layout` | Best for | Defaults |
| --- | --- | --- |
| `"glance"` | Reading from 2–3 m away | `scale: 1`, `maxItems: 4` |
| `"table"` | Dense lists, close up | `scale: 0.6`, `maxItems: 5` |

</details>

<details>
<summary><b>Full example</b>: every option</summary>

```javascript
config: {
  connection: { host: "http://192.168.1.100:8080", username: "user", password: "password" },
  polling: { updateInterval: 5000, pollTimeout: 8000, maxConsecutiveFailures: 3, pauseOnRepeatedFailures: false },
  display: {
    layout: "glance",
    maxItems: 4,
    viewFilter: "all",
    sortBy: "smart",
    sortOrder: "desc",
    columns: ["name", "progress", "status", "dlspeed", "eta", "ratio", "actions"],
    scale: 1,
    compact: false,
    showProgressBar: true,
    headerAlign: "left",
    headerDetails: { show: true },
    idleCollapse: false,
    problems: { stalledMinutes: 10, minFreeGB: 10 },
    colors: { rowTint: false }
  },
  notifications: { showAlert: false }
}
```

See [`config.js.example`](config.js.example) for comments on each option.

</details>

<details>
<summary><b>What the glance layout shows</b></summary>

- **Problems first**: errored torrents, missing files and downloads stalled for `problems.stalledMinutes` are pinned to the top in red and pulse once when they appear.
- **One alert line** under the speeds for low disk space (under `problems.minFreeGB`), a firewalled connection or a lost connection.
- **Smart order**: problems, then downloads finishing soonest, then downloads finished in the last 30 minutes, then the rest. Rows only swap when one is clearly ahead, so the list stays calm.
- **Readable ETAs**: "12m left" under an hour, then the clock time, e.g. "ready ~22:30" or "Fri 8:30". Finished downloads show "Done 22:09" for 30 minutes.
- **Spotlight**: rotates free disk, finished today, session totals and share ratio. Set `headerDetails.components` to choose your own stats instead.
- **Speed history**: a faint chart behind the download speed. A turtle appears next to the upload speed when alternative speed limits are on.
- **Idle collapse** (off by default): set `idleCollapse: true` and, when nothing needs you, the module shrinks to the speeds and one line, e.g. "All quiet · 2 seeding · 279 GB free".

</details>

<details>
<summary><b>Notifications for other modules</b></summary>

The glance layout sends these when something changes, never for what was already there at startup:

| Notification | Payload |
| --- | --- |
| `QB_TORRENT_COMPLETED` | `{ hash, name, size }` |
| `QB_TORRENT_PROBLEM` | `{ hash, name, reason }` |

Set `notifications: { showAlert: true }` to also show them with MagicMirror's built-in alert module.

</details>

<details>
<summary><b>Filtering, sorting and columns</b></summary>

- `viewFilter`: `all`, `downloading`, `completed`, `paused`
- `sortBy`: `smart` (glance default) `name` `size` `progress` `status` `seeds` `peers` `dlspeed` `upspeed` `eta` `ratio` `added_on` · `sortOrder`: `asc` or `desc`
- `columns` also controls what each row shows; add `actions` for the pause/resume button.
- Any `sortBy` other than `smart` keeps that exact order, with no problem pinning.

</details>

<details>
<summary><b>HTTPS and security</b></summary>

- Self-signed certificate: set `connection.tls.ca` (recommended) or `connection.tls.rejectUnauthorized: false` (testing only).
- Mutual TLS: set both `connection.tls.cert` and `connection.tls.key`.
- On a trusted LAN you can let qBittorrent bypass authentication for localhost or a whitelisted subnet.

</details>

## License

MIT
