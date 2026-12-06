# maw-tmux-plugin

`maw ls` and the rest of the tmux fleet verbs, as a maw plugin. The tmux
counterpart to [maw-herdr-plugin](https://github.com/Soul-Brews-Studio/maw-herdr-plugin).

```bash
maw plugin install Soul-Brews-Studio/maw-tmux-plugin --root ~/.maw/plugins
maw default set tmux     # bare `maw ls` now routes here
maw tmux ls              # or address it explicitly
```

## Ported, not forwarded

The verbs are reimplemented in TypeScript from maw-rs (`core_impl/session_list_plan.rs`)
and maw-js (`commands/plugins/tmux/impl.ts`). No maw-rs binary is required at
runtime, and there is no shell-out to a legacy CLI.

Output is byte-identical to `maw-rs ls` for the modes implemented, including
colour codes and the JSON envelope, so switching costs nothing.

## Status

| verb | state |
|---|---|
| `ls`, `ls --json` | byte-identical to maw-rs |
| `a`/`attach` | live-session tier: exact, unique prefix, unique substring; `--print`, `--plan-json`, `--readonly` — plan output byte-identical to maw-rs |
| `peek` | `--lines N` (default 30), `--history` |
| `resolve` | `<target> [--json]`: which live pane or session the target names, confirmed with tmux. `--json` prints `{"matches":[...]}`, empty (exit 0) when nothing matches, no server included. Never acts |
| `hey` | `[--dry-run] <target> <text...>`: types the text literally (`send-keys -l --`), then Enter. Refuses an ambiguous or missing target and sends nothing |
| `send-key` | `<target> <key> [key...]`: key names only (Enter, C-c, Up); a word that is not a key name is refused, nothing is sent |
| `send-escape` | `<target>`: sends Escape |
| `ls -v` | not yet |
| `wake`, `run`, `kill`, `bg`, `work` | not yet |

`a` resolves live sessions only. maw-rs additionally reaches sleeping
fleet-registry sessions, oracles, squads and remote nodes over ssh; this plugin
is local-only by design, so an unmatched target prints candidates rather than
guessing.

`peek` runs `capture-pane` through argv, never a shell. maw-js interpolated the
target into a shell string, so a target containing a quote reached `sh`; argv
arguments cannot be re-parsed, which removes that class of bug entirely.

The rules are maw-rs's own: pane age under 30s is `active`, under 300s `idle`,
otherwise `stale`; a session takes its liveliest pane's status; `NO_COLOR`
disables colour.

## Backend

`plugin.json` registers this plugin as a maw backend answering `ls`, `resolve`, `hey`, `peek` and `attach`
(see the maw-cli `docs/backends.md`). When the host itself reads an answer it sets `MAW_BACKEND_CONTRACT=1`:
`ls --json` then prints a list of `{id, name, windows, status, panes, agents}` per session (`[]` with no tmux
server). Without that variable every verb prints what it always did.

Text that tmux supplies (session, window, command, path) has control, bidi and zero-width characters stripped
before it is printed in contract mode and by `resolve` and `hey`.

`MAW_TMUX_SOCKET=<path>` makes every tmux call use `-S <path>`, a private server.

## Development

```bash
bun test/smoke-backend.mjs     # starts its own tmux server on a private socket; never touches yours
```
