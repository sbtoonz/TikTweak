# TikTweak

**[sbtoonz.github.io/TikTweak](https://sbtoonz.github.io/TikTweak/)**

A free, open-source TikTok Live stream overlay system for OBS. Desktop app built with Tauri v2 — one installer, zero dependencies.

## What It Does

Connects to your TikTok Live stream and powers real-time OBS widgets: alerts, gift trackers, follower counts, chat overlays, TTS, music player, and more. Everything is configured from a single desktop app — no code editing required.

## Features

- **Stream Alerts** — Tiered alert system (fullscreen takeover, slide-in, toasts) with particles, screen shake, and glitch effects. Customizable colors per event type.
- **Gift Tracking** — Top gifter leaderboard, gift counter with configurable goals, 1,620 built-in gift images.
- **Follower Count** — Live follower counter with optional profile display.
- **Chat Overlay** — Styled chat bubbles for OBS with highlight support.
- **Text-to-Speech** — AI-powered TTS (Kokoro) reads chat messages aloud. 20+ voices, configurable speed/volume, automatic rate limiting for busy streams.
- **Music Player** — YouTube song requests via `!song` command with token economy.
- **Subathon Timer** — Start/pause/extend countdown timer.
- **Spin Wheel** — Randomized wheel for giveaways.
- **Scene Transitions** — Portal, shatter, and tunnel stinger transitions.
- **Economy System** — Token-based chat economy with `!points`, `!gamble`, `!song`, `!skip` commands.
- **Sound Alerts** — Trigger sounds on gifts, follows, keywords, and custom chat commands.
- **OBS Docks** — Activity feed, song queue, and quick controls as dockable panels.
- **Theme Engine** — Global color/font theming applied to all widgets from one config.

## Quick Start

### From Installer (Recommended)

1. Run `TikTweak_0.1.0_x64-setup.exe`
2. Launch the app, enter your TikTok username, click **Start Bridge**
3. In OBS: **View → Docks → Custom Browser Docks**, add `http://localhost:8766/dock-activity.html`
4. Add browser sources for widgets: `http://localhost:8766/alerts-vertical.html`, etc.

The installer bundles everything — Node.js runtime, all widgets, gift images, and the TikTok bridge.

### From Source (Development)

**Prerequisites:** Node.js 20+, Rust toolchain, `@tauri-apps/cli`

```bash
cd tiktok-bridge && npm install
cd ../src-tauri && npx @tauri-apps/cli dev
```

## Widgets

Add these as **Browser Sources** in OBS, pointing to `http://localhost:8766/<filename>`:

| Widget | URL | Recommended Size |
|--------|-----|-----------------|
| Stream Alerts (Vertical) | `alerts-vertical.html` | 1080×1920 |
| Stream Alerts (Horizontal) | `alerts-horizontal.html` | 1920×1080 |
| Follower Count | `follower-count.html` | 400×400 |
| Gift Counter | `gift-counter.html?gift=rose&goal=50` | 300×400 |
| Top Gifter | `top-gift.html` | 400×600 |
| Top Streak | `top-streak.html` | 400×500 |
| Sub/Follow Goal | `sub-goal.html` | 800×200 |
| Moment Notify | `moment-notify-vertical.html` | 400×800 |
| Likes Counter | `likes-vertical.html` | 300×600 |
| Chat Overlay | `chat-overlay.html` | 500×800 |
| Chat Bubbles | `chat-bubbles.html` | 600×800 |
| Music Player | `music-player.html` | 400×120 |
| Subathon Timer | `subathon-timer.html` | 500×200 |
| Spin Wheel | `wheel.html` | 600×600 |
| Sound Alerts | `sound-alerts.html` | 1×1 |
| TTS Player | `tts-player.html` | 1×1 |

### OBS Docks

**View → Docks → Custom Browser Docks:**

| Dock | URL |
|------|-----|
| Activity Feed | `http://localhost:8766/dock-activity.html` |
| Song Queue | `http://localhost:8766/dock-queue.html` |
| Quick Controls | `http://localhost:8766/dock-controls.html` |

## Chat Commands

| Command | Cost | Description |
|---------|------|-------------|
| `!points` | Free | Check your token balance |
| `!gamble <amount>` | Varies | 50/50 double or nothing |
| `!song <query>` | 50 tokens | Request a YouTube song |
| `!skip` | 100 tokens | Skip the current song |
| `!np` | Free | Show what's currently playing |
| `!help` | Free | List available commands |

## Building the Installer

```bash
# 1. Create the bridge archive
tar -czf src-tauri/bridge-pkg.tar.gz tiktok-bridge

# 2. Copy node.exe as sidecar
cp "$(which node)" src-tauri/binaries/node-x86_64-pc-windows-msvc.exe

# 3. Build
cd src-tauri && npx @tauri-apps/cli build
```

Output: `src-tauri/target/release/bundle/nsis/TikTweak_0.1.0_x64-setup.exe` (~170 MB)

## Architecture

```
obs-overlay/
├── src/                    # Tauri frontend (config UI)
│   ├── index.html
│   ├── app.js
│   └── app.css
├── src-tauri/              # Tauri backend (Rust)
│   └── src/lib.rs          # Bridge management, config I/O
├── tiktok-bridge/          # Node.js WebSocket bridge
│   ├── bridge.js           # WS + HTTP server, TikTok connection
│   ├── commands.js          # Chat command handler
│   ├── economy.js           # Token economy system
│   ├── youtube.js           # YouTube song queue
│   ├── spotify.js           # Spotify integration
│   └── sounds.js            # Sound alert rules
├── widgets/                # OBS widget HTML files (served via HTTP :8766)
├── gift_images/            # 1,620 TikTok gift images (.webp)
├── theme.js                # Shared theme engine for widgets
└── config.js               # User config (generated, gitignored)
```

**Data flow:** Tauri app → spawns Node.js bridge → connects to TikTok Live API → broadcasts events over WebSocket (:8765) → OBS browser sources receive events and render widgets. Bridge also serves widget files over HTTP (:8766).

## Production Server (prod branch)

TikTweak also runs as a hosted SaaS at `tiktweak.cerbius.xyz` — users sign in with TikTok, get a personal widget token, and add browser sources pointing at the server instead of localhost.

### Server Structure

```
server/
├── index.js                    # Express app — routes, WebSocket proxy, widget serving
├── bridge-manager.js           # Multi-tenant bridge (forks one bridge.js per user via IPC)
├── db/
│   └── schema.js               # SQLite schema — users, subscriptions, config, sessions, usage
├── routes/
│   ├── auth.js                 # TikTok OAuth + dev login fallback
│   └── stripe.js               # Stripe checkout, webhooks, cancellation
├── middleware/
│   ├── plan.js                 # Feature gating (free vs pro widgets & events)
│   └── rate-limit.js           # Per-IP rate limiter
├── views/
│   ├── index.html              # Landing page
│   └── dashboard.html          # Full dashboard (bridge control, widgets, theme, test panel)
├── .env.example                # Environment variable template
└── package.json
```

### Deployment Layout (VPS)

```
C:\inetpub\TikTweak\
├── server/                     # Express app + node_modules + tiktweak.db
├── tiktok-bridge-new/          # Bridge with node_modules (IPC mode)
├── widgets/                    # All widget HTML files
├── gift_images/                # 1600+ gift images
├── theme.js                    # Shared theme engine
└── iis-root/
    └── web.config              # IIS URL Rewrite reverse proxy → localhost:3100
```

**Stack:** IIS (port 80) → URL Rewrite + ARR → Express (port 3100) → SQLite + forked bridge processes

### API Routes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/auth/login` | — | TikTok OAuth (or dev login if keys not set) |
| GET | `/auth/callback` | — | OAuth callback |
| GET | `/auth/logout` | — | Destroy session |
| GET | `/api/me` | Session | User info, plan, widget token, bridge status |
| POST | `/api/regenerate-token` | Session | Generate new widget token |
| POST | `/api/config` | Session | Save theme/widget config (JSON) |
| POST | `/api/bridge/start` | Session | Start TikTok Live bridge for this user |
| POST | `/api/bridge/stop` | Session | Stop bridge |
| GET | `/u/:user/:widget?key=TOKEN` | Token | Serve widget with injected WebSocket URL |
| WS | `/ws/:user?key=TOKEN` | Token | Real-time event stream for OBS widgets |

### Widget Access (Hosted)

Widgets are served at `/u/{username}/{widget}.html?key={token}`. The token is per-user, shown on the dashboard. Free widgets are available to all; Pro widgets require a Stripe subscription.

### Environment Variables

Copy `server/.env.example` to `server/.env`:

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | — | Server port (default 3100) |
| `BASE_URL` | Yes | Public URL (`https://tiktweak.cerbius.xyz`) |
| `TIKTOK_CLIENT_KEY` | For OAuth | TikTok developer app key |
| `TIKTOK_CLIENT_SECRET` | For OAuth | TikTok developer app secret |
| `STRIPE_SECRET_KEY` | For billing | Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | For billing | Stripe webhook signing secret |
| `STRIPE_PRICE_MONTHLY` | For billing | Stripe Price ID (monthly) |
| `STRIPE_PRICE_YEARLY` | For billing | Stripe Price ID (yearly) |
| `ALLOWED_ORIGINS` | Yes | CORS origins, comma-separated |
| `SESSION_SECRET` | Yes | Random 32+ byte hex string |

### Server Setup

```bash
cd server
npm install
cp .env.example .env   # edit with your keys
node index.js
```

For Windows Server + IIS, run `deploy.ps1` to configure the reverse proxy and scheduled task.

## License

MIT
