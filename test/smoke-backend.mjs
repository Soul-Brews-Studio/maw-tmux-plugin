#!/usr/bin/env bun
// Backend-contract smoke: real processes against a private tmux server.
//   bun test/smoke-backend.mjs
//   PLUGIN_DIR=<tree under test> BASELINE_DIR=<tree of the previous release> bun test/smoke-backend.mjs
// Never touches the caller's tmux: its own server on <tmp>/sock, a temp HOME.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = resolve(process.env.PLUGIN_DIR ?? root);
const BASE = process.env.BASELINE_DIR ? resolve(process.env.BASELINE_DIR) : undefined;
const tmp = mkdtempSync(join(tmpdir(), "maw-tmux-smoke-"));
const sock = join(tmp, "sock");
mkdirSync(join(tmp, "home"));

for (const [label, dir] of [["PLUGIN_DIR", PLUGIN], ["BASELINE_DIR", BASE]]) {
  if (dir && !readFileSync(join(dir, "src/tmux.mjs"), "utf8").includes("MAW_TMUX_SOCKET")) {
    console.error(`refusing to run: ${label} has no MAW_TMUX_SOCKET support, so it would talk to the real tmux server`);
    process.exit(3);
  }
}
const baseEnv = { ...process.env, HOME: join(tmp, "home"), MAW_TMUX_SOCKET: sock, NO_COLOR: "1" };
delete baseEnv.TMUX; delete baseEnv.TMUX_PANE; delete baseEnv.MAW_BACKEND_CONTRACT;

const tm = (...a) => spawnSync("tmux", ["-S", sock, ...a], { encoding: "utf8", env: baseEnv });
const maw = (dir, args, env = {}) => {
  const r = spawnSync("bun", [join(dir, "index.mjs"), ...args], { encoding: "utf8", env: { ...baseEnv, ...env } });
  return { out: r.stdout, err: r.stderr, code: r.status };
};
const sleep = ms => Bun.sleepSync(ms);

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) pass++; else { fail++; console.log(`  FAIL ${name}${detail ? `  (${detail})` : ""}`); }
}
const json = text => { try { return JSON.parse(text); } catch { return undefined; } };
const screen = pane => tm("capture-pane", "-p", "-t", pane).stdout;
const waitFor = (pane, needle) => { for (let i = 0; i < 40; i++) { if (screen(pane).includes(needle)) return true; sleep(50); } return false; };
const M = (args, env) => maw(PLUGIN, args, env);
const C = { MAW_BACKEND_CONTRACT: "1" };

try {
  // ---- no server at all
  check("no server: resolve --json is empty, exit 0", (() => { const r = M(["resolve", "alpha", "--json"]); return r.code === 0 && r.out === '{"matches":[]}\n'; })());
  check("no server: contract ls is [], exit 0", (() => { const r = M(["ls", "--json"], C); return r.code === 0 && r.out === "[]\n"; })());
  check("no server: hey refuses, exit 1", M(["hey", "alpha", "x"]).code === 1);

  // ---- fixtures
  tm("new-session", "-d", "-s", "alpha", "-x", "100", "-y", "30", "cat");
  tm("new-window", "-t", "alpha", "-n", "second", "cat");
  tm("new-session", "-d", "-s", "alphabet", "cat");
  tm("new-session", "-d", "-s", "beta", "cat");
  tm("new-session", "-d", "-s", "gamma-one", "cat");
  tm("new-session", "-d", "-s", "gamma-two", "cat");
  const betaPane = tm("display-message", "-p", "-t", "=beta:", "#{pane_id}").stdout.trim();
  check("fixture: private server is up", /^%\d+$/.test(betaPane), betaPane);

  // ---- resolve
  const byName = json(M(["resolve", "beta", "--json"]).out);
  const m = byName?.matches?.[0];
  check("resolve by session name: one match", byName?.matches?.length === 1);
  check("resolve by name: id is the pane id", m?.id === betaPane, m?.id);
  check("resolve by name: name, session, window, kind, cwd, source", m?.name?.startsWith("beta:") && m.session === "beta" && m.window === 0 && m.kind === "cat" && typeof m.cwd === "string" && m.cwd !== "" && m.source.startsWith("live-session"), JSON.stringify(m));
  const bySwp = json(M(["resolve", "beta:0.0", "--json"]).out);
  check("resolve by session:w.p", bySwp?.matches?.length === 1 && bySwp.matches[0].id === betaPane && bySwp.matches[0].source === "session:w.p", JSON.stringify(bySwp));
  const byPane = json(M(["resolve", betaPane, "--json"]).out);
  check("resolve by pane id", byPane?.matches?.length === 1 && byPane.matches[0].id === betaPane && byPane.matches[0].source === "pane-id");
  const exact = json(M(["resolve", "alpha", "--json"]).out);
  check("resolve exact name wins over longer prefix match", exact?.matches?.length === 1 && exact.matches[0].session === "alpha");
  const miss = M(["resolve", "nothing-here", "--json"]);
  check("resolve miss: empty list, exit 0, one document", miss.code === 0 && miss.out === '{"matches":[]}\n', miss.out);
  const missPane = M(["resolve", "%9999", "--json"]);
  check("resolve of a pane id that is absent: empty", missPane.code === 0 && missPane.out === '{"matches":[]}\n', missPane.out);
  const missSwp = M(["resolve", "beta:7.0", "--json"]);
  check("resolve of an absent window: empty", missSwp.code === 0 && missSwp.out === '{"matches":[]}\n', missSwp.out);
  const amb = json(M(["resolve", "gamma", "--json"]).out);
  check("resolve ambiguous: one match per candidate", amb?.matches?.length === 2 && amb.matches.every(x => typeof x.id === "string" && x.id === x.name) && amb.matches.map(x => x.id).join() === "gamma-one,gamma-two", JSON.stringify(amb));
  check("resolve human hit prints a line, exit 0", (() => { const r = M(["resolve", "beta"]); return r.code === 0 && r.out.includes(betaPane) && r.out.includes("beta:"); })());
  check("resolve human miss: exit 1 with hint", (() => { const r = M(["resolve", "nothing-here"]); return r.code === 1 && r.err.includes("maw tmux ls"); })());
  check("resolve without target: exit 2, usage", (() => { const r = M(["resolve", "--json"]); return r.code === 2 && r.err.includes("usage: maw tmux resolve"); })());
  check("resolve target starting with -: exit 2", M(["resolve", "-x", "--json"]).code === 2);

  // ---- hey
  const hello = M(["hey", "beta", "hello", "from", "hey"]);
  check("hey exits 0", hello.code === 0, hello.err);
  check("hey typed the text into the pane", waitFor(betaPane, "hello from hey"));
  const nasty = `-n 'q"x' ; echo $HOME \\ #end`;
  check("hey text with dash, quotes, semicolon arrives literally", M(["hey", "beta", nasty]).code === 0 && waitFor(betaPane, nasty), screen(betaPane));
  check("hey did not expand $HOME", !screen(betaPane).includes(baseEnv.HOME));
  const before = screen(betaPane);
  const dry = M(["hey", "--dry-run", "beta", "DRYRUNTEXT"]);
  sleep(200);
  check("hey --dry-run exits 0, says so, sends nothing", dry.code === 0 && dry.out.includes("dry run") && !screen(betaPane).includes("DRYRUNTEXT") && screen(betaPane) === before);
  const gone = M(["hey", "nothing-here", "MISSINGTEXT"]);
  sleep(200);
  check("hey to a missing target: exit 1, nothing sent anywhere", gone.code === 1 && ["alpha", "alphabet", "beta", "gamma-one", "gamma-two"].every(s => !screen(`=${s}:`).includes("MISSINGTEXT")));
  const goneWin = M(["hey", "beta:7.0", "MISSINGWIN"]);
  sleep(200);
  check("hey to an absent window: exit 1, nothing sent", goneWin.code === 1 && !screen(betaPane).includes("MISSINGWIN"));
  const ambig = M(["hey", "gamma", "AMBIGTEXT"]);
  sleep(200);
  check("hey ambiguous: exit 1, candidates listed, nothing sent", ambig.code === 1 && ambig.err.includes("gamma-one") && ambig.err.includes("gamma-two") && !screen("=gamma-one:").includes("AMBIGTEXT") && !screen("=gamma-two:").includes("AMBIGTEXT"));
  check("hey without text: exit 2", M(["hey", "beta"]).code === 2);
  check("hey with option as target: exit 2", M(["hey", "-x", "text"]).code === 2);

  // ---- ls contract shape
  const rows = json(M(["ls", "--json"], C).out);
  check("contract ls is a list", Array.isArray(rows) && rows.length === 5, JSON.stringify(rows));
  check("contract ls rows: string id and name, same", (Array.isArray(rows) && rows.every(r => typeof r.id === "string" && r.id && typeof r.name === "string" && r.id === r.name)));
  const alphaRow = (Array.isArray(rows) ? rows : []).find(r => r.id === "alpha");
  check("contract ls: windows count and status", alphaRow?.windows === 2 && typeof alphaRow.status === "string", JSON.stringify(alphaRow));

  // ---- unchanged without the env var
  const plain = json(M(["ls", "--json"]).out);
  check("plain ls --json keeps its envelope", plain?.command === "ls" && plain.mode === "compact" && Array.isArray(plain.sessions));
  check("plain ls --json does not use the contract shape", !Array.isArray(plain));
  if (BASE) {
    const pairs = [["ls", "--json"], ["ls"], ["peek", "beta"], ["peek", "beta", "--lines", "5"], ["send-key", "beta", "Enter"], ["a", "beta", "--print"]];
    for (const args of pairs) {
      const a = M(args), b = maw(BASE, args);
      const norm = s => s.replace(/\s+$/, "");
      check(`unchanged vs baseline: ${args.join(" ")}`, a.code === b.code && norm(a.out) === norm(b.out) && a.err === b.err, `${a.code}/${b.code}`);
    }
  } else check("BASELINE_DIR is set for the unchanged-output comparison", false, "set BASELINE_DIR=<previous tree>");

  // ---- control characters
  tm("new-session", "-d", "-s", "ctl", "cat");
  tm("rename-window", "-t", "=ctl:", "evil\u001b]0;pwn\u0007\u202etitle\u200b");
  const nameWithEsc = tm("list-windows", "-t", "=ctl:", "-F", "#{window_name}").stdout;
  const bad = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069]/;
  const outs = [
    M(["ls", "--json"], C).out,
    M(["resolve", "ctl", "--json"]).out,
    M(["resolve", "ctl"]).out,
    M(["hey", "--dry-run", "ctl", "x"]).out,
    M(["hey", "ctl", "y"]).out,
  ];
  check("fixture: tmux keeps the bidi character in the window name", nameWithEsc.includes("\u202e"), JSON.stringify(nameWithEsc));
  check("no control characters on stdout from contract ls / resolve / hey", outs.every(o => !bad.test(o.replace(/\n$/, ""))) && outs.every(o => !o.includes("\u001b")), JSON.stringify(outs));
  const { clean } = await import(join(PLUGIN, "src/tmux.mjs"));
  check("clean() strips C0, DEL, C1, bidi and zero-width", typeof clean === "function" && clean("a\u0000\u001b\u007f\u0085\u200b\u202e\u2066\ufeffb\n") === "ab");
} finally {
  tm("kill-server");
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
