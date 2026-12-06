import { tmux, clean } from "./tmux.mjs";
import { locate } from "./resolve-verb.mjs";

// `maw tmux hey [--dry-run] <target> <text...>`: type text into a pane, then
// Enter. The text goes through `send-keys -l --` as one argv element, so it is
// never a key name, never an option and never re-parsed by a shell. The target
// is confirmed to exist first: send-keys with an unknown target can fall back
// to the current pane, which would type into the wrong place.

const USAGE = `usage: maw tmux hey [--dry-run] <target> <text...>
  target: pane id (%N), session:w.p, team-agent name, or session name`;

export function hey(argv) {
  const args = [...argv];
  let dry = false;
  if (args[0] === "--dry-run") { dry = true; args.shift(); }
  const [target, ...words] = args;
  if (!target || target.startsWith("-") || words.length === 0) {
    console.error("maw tmux hey: a target and some text are required");
    console.error(USAGE);
    return 2;
  }
  const text = words.join(" ");
  const hit = locate(target);
  if (hit.ambiguous) {
    console.error(`maw tmux hey: "${clean(target)}" matches multiple sessions, so nothing was sent`);
    for (const name of hit.candidates.slice(0, 10)) console.error(`  maw tmux hey ${clean(name)} ${clean(text)}`);
    return 1;
  }
  if (!hit.found) {
    console.error(`maw tmux hey: "${clean(target)}" matches no live session or pane, so nothing was sent`);
    console.error("  maw tmux ls");
    return 1;
  }
  const { id, name } = hit.match;
  if (dry) {
    console.log(`dry run: would type ${text.length} chars + Enter → ${id} (${name}); nothing was sent`);
    return 0;
  }
  tmux(["send-keys", "-t", id, "-l", "--", text]);
  tmux(["send-keys", "-t", id, "Enter"]);
  console.log(`▸ typed ${text.length} chars + Enter → ${id} (${name}) [${hit.match.source}]`);
  return 0;
}
