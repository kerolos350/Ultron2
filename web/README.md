# Ultron for the web

This directory turns the desktop app into a website. `web/server.js` serves the
same `index.html`, CSS and `js/features/FNNN-*.js` feature modules the Electron
build loads — it is not a second implementation — and exposes the feature
registry over `/api/*`. Every tool therefore runs on the machine hosting the
server.

## Requirements

- Node 18 or newer (the CI and the container use Node 22).
- No production npm dependencies: `package.json` only has build tooling
  (`electron`, `electron-builder`), so a deployed copy needs no `npm install`.

## The deployable archive

`npm run web:package` (also run by `.github/workflows/web.yml`) writes to
`release-web/`:

| File | Contents |
|---|---|
| `ultron-web-<version>.tar.gz` | `index.html`, `package.json`, `css/`, `assets/`, `js/`, `web/` |
| `ultron-web-<version>.zip` | the same tree, for hosts that want a zip |
| `SHA256SUMS` | checksums for both |

```bash
tar -xzf ultron-web-0.1.0.tar.gz
cd ultron-web-0.1.0
node web/server.js                     # http://127.0.0.1:4790/ — this machine only
```

On a server, add a password and allow the non-loopback bind:

```bash
ULTRON_WEB_PASSWORD='long random secret' \
  node web/server.js --host 0.0.0.0 --allow-remote
```

Without `--allow-remote` the server refuses to bind to a public interface, and
without a password it refuses to start on one. That is deliberate: anyone who
can load the page can read and write files and run commands on the host.

## Docker

```bash
docker build -f web/Dockerfile -t ultron-web .

docker run -d --name ultron \
  -p 4790:4790 \
  -e ULTRON_WEB_PASSWORD='long random secret' \
  -v ultron-data:/data \
  -v "$PWD/workspace:/workspace" \
  ultron-web
```

Open http://localhost:4790/ and use any username with that password (HTTP
Basic; the browser usually prompts once per session). The image sets
`ULTRON_WEB_ALLOW_REMOTE=1` and `ULTRON_WEB_HOST=0.0.0.0`, so omitting the
password makes the container exit instead of starting unprotected.

- `/data` (`ULTRON_DATA`) holds keys, sessions, memory and checkpoints — mount a
  volume or the setup is lost with the container.
- The workspace is `/workspace` in the image (`ULTRON_WORKSPACE`). Mount your
  project there, or change it at runtime with `--workspace <dir>` /
  `ULTRON_WORKSPACE`; the desktop app's own context is unaffected.
- The image is pushed to `ghcr.io/<owner>/ultron-web` on `v*` tags.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ULTRON_WEB_HOST` | `127.0.0.1` | Bind address (`0.0.0.0` for all interfaces) |
| `ULTRON_WEB_PORT` | `4790` | Port |
| `ULTRON_WEB_PASSWORD` | empty | HTTP Basic password; required for a non-loopback host |
| `ULTRON_WEB_ALLOW_REMOTE` | `0` | Must be `1` for a non-loopback bind |
| `ULTRON_DATA` | `~/.ultron` | Keys, sessions, memory, checkpoints (`/data` in Docker) |
| `ULTRON_WORKSPACE` | app directory | Project folder the file tools read and write |

The same values are available as flags: `--host`, `--port`, `--password`,
`--allow-remote`, `--workspace`, `--quiet`.

## Running behind a proxy

- Terminate TLS at the proxy; the server speaks plain HTTP.
- Disable response buffering for `/api/events` (server-sent events, used for
  usage/notification/session updates). For nginx: `proxy_buffering off;` and a
  long `proxy_read_timeout` (agent turns can take minutes).
- Do not add a second authentication layer that strips the `Authorization`
  header — the server reads the password from HTTP Basic.
- The served `index.html` carries a random per-run CSRF token; every `/api/*`
  call must send it (`X-Ultron-Token` header, or `?token=` for SSE). Reload the
  page after a server restart.

## Using the server from the desktop app

The desktop app has the same server built in: **Settings → Web app** starts and
stops it in-process, picks the port, sets the password and enables LAN access.
That is the easy path for "open Ultron on my other device"; this directory is
for hosting it as a standalone site.

## Checks

```bash
node tools/web-check.js      # 15 server/host checks (npm run web:check)
node tools/web-package.js    # build the archives (npm run web:package)
```