import { tmux } from "./tmux.mjs";
import { resolveTmuxTarget } from "./resolve.mjs";

// Ported from maw-rs `send-key` and `send-escape`. Only key names are accepted:
// tmux types any other word as literal text, and typing text into an agent is
// `send`'s job, with its own checks. argv only, never a shell string.

const KEY = /^(?:[CMS]-)*(?:[A-Za-z0-9]|Enter|Escape|Tab|BTab|BSpace|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|PPage|NPage|DC|IC|F(?:[1-9]|1[0-2]))$/;

const USAGE = `usage: maw tmux send-key <target> <key> [key...]
       maw tmux send-escape <target>
  target: pane id (%N), session:w.p, team-agent name, or session name
  key:    a tmux key name: Enter, Escape, Tab, Up, C-c, M-x, F5 ...`;

function send(verb, target, keys) {
  const resolution = resolveTmuxTarget(target);
  if (resolution.ambiguous) {
    console.error(`maw tmux ${verb}: "${target}" matches multiple sessions`);
    for (const name of resolution.ambiguous.slice(0, 10)) console.error(`  maw tmux ${verb} ${name} ${keys.join(" ")}`.trimEnd());
    return 1;
  }
  const { resolved, source } = resolution;
  tmux(["send-keys", "-t", resolved, ...keys]);
  console.log(`▸ ${keys.join(" ")} → ${resolved} [${source}]`);
  return 0;
}

export function sendKey(argv) {
  const [target, ...keys] = argv;
  if (!target || target.startsWith("-") || keys.length === 0) {
    console.error("maw tmux send-key: a target and at least one key are required");
    console.error(USAGE);
    return 2;
  }
  const bad = keys.find(key => !KEY.test(key));
  if (bad !== undefined) {
    console.error(`maw tmux send-key: "${bad}" is not a key name, so nothing was sent`);
    console.error(`  maw tmux send-key ${target} Enter`);
    return 2;
  }
  return send("send-key", target, keys);
}

export function sendEscape(argv) {
  if (argv.length !== 1 || argv[0].startsWith("-")) {
    console.error("maw tmux send-escape: exactly one target is required");
    console.error(USAGE);
    return 2;
  }
  return send("send-escape", argv[0], ["Escape"]);
}
