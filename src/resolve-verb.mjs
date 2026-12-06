import { tmux, TmuxUnreachable, clean } from "./tmux.mjs";
import { resolveTmuxTarget } from "./resolve.mjs";

// `maw tmux resolve <target> [--json]`: the backend contract's "who is this?"
// question. It never acts. resolveTmuxTarget's last tier hands back the raw
// target even when nothing has that name, so every answer here is confirmed
// with tmux itself.

const USAGE = `usage: maw tmux resolve <target> [--json]
  target: pane id (%N), session:w.p, team-agent name, or session name`;

const FORMAT = "#{pane_id}|||#{session_name}|||#{window_index}|||#{window_name}|||#{pane_current_command}|||#{pane_current_path}|||#{pane_index}";

// A bare session name would be prefix-matched by tmux; "=name:" is exact.
function exactTarget(resolved, source) {
  if (/^%\d+$/.test(resolved)) return resolved;
  if (source === "session:w.p") return `=${resolved}`;
  return `=${resolved}:`;
}

// -> {found, match} | {ambiguous, candidates} | {absent}
export function locate(target) {
  const resolution = resolveTmuxTarget(target);
  if (resolution.ambiguous) return { ambiguous: true, candidates: resolution.ambiguous };
  let out;
  try {
    out = tmux(["display-message", "-p", "-t", exactTarget(resolution.resolved, resolution.source), FORMAT]);
  } catch (error) {
    if (error instanceof TmuxUnreachable) return { absent: true };
    throw error;
  }
  const [id, session, window, windowName, kind, cwd, paneIndex] = out.replace(/\n$/, "").split("|||");
  if (!id || !/^%\d+$/.test(id)) return { absent: true };
  // tmux answers "session:7.0" with the active window when window 7 is absent;
  // an explicit window and pane must come back as asked.
  if (resolution.source === "session:w.p" && `${session}:${window}.${paneIndex}` !== resolution.resolved) return { absent: true };
  return {
    found: true,
    match: {
      id,
      name: `${clean(session)}:${clean(windowName)}`,
      session: clean(session),
      window: Number(window),
      kind: clean(kind),
      cwd: clean(cwd),
      source: clean(resolution.source),
    },
  };
}

export function resolveVerb(argv) {
  let json = false;
  const rest = [];
  for (const arg of argv) {
    if (arg === "--json") json = true;
    else rest.push(arg);
  }
  const [target, ...extra] = rest;
  if (!target || target.startsWith("-") || extra.length) {
    console.error(extra.length ? `maw tmux resolve: unexpected extra argument "${clean(extra[0])}"` : "maw tmux resolve: exactly one target is required");
    console.error(USAGE);
    console.error("  maw tmux ls          list live sessions to pick a target from");
    return 2;
  }
  const hit = locate(target);
  const matches = hit.found
    ? [hit.match]
    : hit.ambiguous
      ? hit.candidates.map(name => ({ id: clean(name), name: clean(name), session: clean(name), source: "ambiguous" }))
      : [];
  if (json) {
    process.stdout.write(`${JSON.stringify({ matches })}\n`);
    return 0;
  }
  if (!matches.length) {
    console.error(`maw tmux resolve: "${clean(target)}" matches no live session or pane`);
    console.error("  maw tmux ls");
    return 1;
  }
  for (const m of matches) {
    console.log(hit.found
      ? `${m.name}  ${m.id}  ${m.kind}  ${m.cwd}  [${m.source}]`
      : `${m.name}  (ambiguous: maw tmux resolve ${m.name})`);
  }
  return 0;
}
