# Ultron CLI

`ultron` is the terminal half of Ultron: an agentic coding assistant that uses
your own provider keys and the same feature registry as the desktop app.

```bash
ultron                      # interactive TUI
ultron -p "explain this repo"   # one-shot answer
ultron chat                 # chat mode
ultron features             # list the 89 registered features
ultron doctor               # environment checks
ultron --help
```

Configuration and keys live in `~/.ultron` (`ULTRON_DATA` overrides it).
Run `ultron config` or set `ULTRON_ROOT` to work in another project folder.

- Package: `ultron-cli` (deb/rpm) or the portable `.AppImage` / `.tar.xz`.
- Binary: `/usr/bin/ultron`
- Project: https://example.com/ultron
- License: MIT