// Contract and CLI tests for the read-only xpowers kernel (CLI kernel design, step 1).
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const repoRoot = path.resolve(__dirname, "..")
const bin = path.join(repoRoot, "bin", "xpowers")
const snapshotPath = path.join(__dirname, "fixtures", "xpowers-caps.json")
const { ADAPTERS, HOST_IDS, adaptersForInstaller } = require("../kernel/adapters")
const { loadRegistry, validateRegistry, BINDING_KINDS } = require("../kernel/capabilities")

const bashPath = spawnSync("bash", ["-lc", "command -v bash"], { encoding: "utf8" }).stdout.trim()

// Isolated HOME/XDG and a PATH holding only node and bash, so no real harness is detected.
function sandbox(t, { dirs = [] } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "xpowers-kernel-"))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const binDir = path.join(home, "bin")
  fs.mkdirSync(binDir)
  fs.symlinkSync(process.execPath, path.join(binDir, "node"))
  fs.symlinkSync(bashPath, path.join(binDir, "bash"))
  for (const dir of dirs) fs.mkdirSync(path.join(home, dir), { recursive: true })
  const env = { HOME: home, PATH: binDir, XDG_CONFIG_HOME: path.join(home, ".config") }
  return { home, env }
}

function run(args, env = {}) {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd: repoRoot, encoding: "utf8", env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function runJson(args, env) {
  const result = run([...args, "--json"], env)
  return { ...result, json: JSON.parse(result.stdout) }
}

// ---------------------------------------------------------------------------
// Capability matrix contract
// ---------------------------------------------------------------------------

test("capability registry binds every capability for every adapter", () => {
  const registry = loadRegistry()
  assert.deepEqual(validateRegistry(registry, HOST_IDS), [])
  assert.deepEqual(registry.hosts, HOST_IDS)
  for (const [name, cap] of Object.entries(registry.capabilities)) {
    assert.deepEqual(Object.keys(cap.bindings).sort(), [...HOST_IDS].sort(), `${name} must bind all hosts`)
    for (const [host, binding] of Object.entries(cap.bindings)) {
      assert.ok(BINDING_KINDS.includes(binding.kind), `${name}.${host} kind`)
    }
  }
})

test("capability registry covers the design's capability list", () => {
  const registry = loadRegistry()
  assert.deepEqual(Object.keys(registry.capabilities), [
    "load-skill", "ask", "todo", "dispatch", "schedule", "task", "guard", "bootstrap", "context", "memory",
  ])
})

test("validateRegistry reports missing and malformed bindings", () => {
  const registry = loadRegistry()
  const broken = JSON.parse(JSON.stringify(registry))
  delete broken.capabilities.todo.bindings.pi
  broken.capabilities.ask.bindings.kimi = { kind: "unknown" }
  broken.capabilities.task.bindings.codex = { kind: "cli" }
  const errors = validateRegistry(broken, HOST_IDS)
  assert.ok(errors.includes('todo: no binding for host "pi"'))
  assert.ok(errors.includes("ask.kimi: unknown binding must be unverified: true"))
  assert.ok(errors.includes("task.codex: cli binding needs command"))
  assert.ok(validateRegistry(registry, [...HOST_IDS, "factory"]).includes('hosts: missing adapter "factory"'))
})

test("cells the design marks 'to verify' stay unverified, not invented", () => {
  const registry = loadRegistry()
  const unknownCells = []
  for (const [name, cap] of Object.entries(registry.capabilities)) {
    for (const [host, binding] of Object.entries(cap.bindings)) {
      if (binding.kind === "unknown") {
        assert.equal(binding.unverified, true, `${name}.${host}`)
        unknownCells.push(`${name}.${host}`)
      }
    }
  }
  assert.deepEqual(unknownCells.sort(), [
    "ask.kimi", "bootstrap.kimi", "context.kimi", "context.pi", "guard.kimi",
    "memory.kimi", "schedule.kimi", "todo.pi", "todo.zcode",
  ])
})

test("hosts without hooks report guards as advisory", () => {
  const { guard } = loadRegistry().capabilities
  for (const host of ["codex", "gemini", "antigravity", "zcode"]) {
    assert.equal(guard.bindings[host].kind, "unsupported")
    assert.equal(guard.bindings[host].advisory, true)
  }
})

test("Gemini/Antigravity agents-server only returns prompt text, so dispatch is unsupported", () => {
  const source = fs.readFileSync(path.join(repoRoot, ".gemini-extension", "mcp", "agents-server.js"), "utf8")
  // Tools take no arguments and answer with the agent markdown; nothing spawns a subagent.
  assert.match(source, /inputSchema:\s*\{[^}]*properties:\s*\{\s*\}/)
  assert.match(source, /text:\s*agent\.content/)
  assert.doesNotMatch(source, /child_process|spawn\(/)
  const { dispatch } = loadRegistry().capabilities
  for (const host of ["gemini", "antigravity", "zcode"]) {
    assert.equal(dispatch.bindings[host].kind, "unsupported", host)
    assert.match(dispatch.bindings[host].note, /prompt text|launch/)
  }
})

// ---------------------------------------------------------------------------
// Adapter descriptors (extracted from scripts/install.ts HOSTS)
// ---------------------------------------------------------------------------

test("adapters cover the nine harnesses with the descriptor fields", () => {
  assert.deepEqual(HOST_IDS, ["claude", "opencode", "kimi", "kimi_code", "codex", "gemini", "antigravity", "pi", "zcode"])
  for (const adapter of ADAPTERS) {
    assert.equal(typeof adapter.name, "string")
    assert.equal(typeof adapter.detect, "function")
    assert.equal(typeof adapter.targetDir, "function")
    assert.equal(typeof adapter.sources, "object")
    assert.ok(Array.isArray(adapter.availableFeatures))
    assert.ok(["in-place", "copy", "plugin-import"].includes(adapter.delivery), adapter.id)
    assert.ok(["session-hook", "context-file", "preamble", "none"].includes(adapter.bootstrap), adapter.id)
  }
})

test("install.ts keeps its host list and order; codex stays install.sh-only", () => {
  assert.deepEqual(adaptersForInstaller("install.ts").map((a) => a.id),
    ["claude", "opencode", "kimi", "kimi_code", "gemini", "antigravity", "pi", "zcode"])
  assert.deepEqual(adaptersForInstaller("install.sh").map((a) => a.id), HOST_IDS)
  const installTs = fs.readFileSync(path.join(repoRoot, "scripts", "install.ts"), "utf8")
  assert.match(installTs, /from "\.\.\/kernel\/adapters\/index\.js"/)
  assert.match(installTs, /adaptersForInstaller\("install\.ts"\)/)
  assert.doesNotMatch(installTs, /\n\s+id: "claude",/, "host descriptors must not be duplicated in install.ts")
})

test("adapter descriptors match the pre-extraction install.ts values", () => {
  const byId = Object.fromEntries(ADAPTERS.map((a) => [a.id, a]))
  const expected = {
    claude: ["Claude Code", ["memsearch", "statusline", "graphify", "claude-mem"], {
      skills: { from: "skills", exclude: ["common-patterns"] },
      agents: { from: "agents", exclude: ["CLAUDE.md"] },
      commands: { from: "commands" },
      hooks: { from: "hooks" },
    }],
    opencode: ["OpenCode", ["memsearch", "supermemory", "routing-wizard", "graphify", "claude-mem"], {
      skills: { from: ".opencode/skills", pattern: "xpowers-*|beads-*" },
      agents: { from: ".opencode/agents" },
      commands: { from: ".opencode/commands" },
      plugins: { from: ".opencode/plugins" },
      scripts: { from: ".opencode/scripts" },
    }],
    kimi: ["Kimi CLI", [], { skills: { from: ".kimi/skills" }, agents: { from: ".kimi/agents" } }],
    kimi_code: ["Kimi Code CLI", [], {}],
    gemini: ["Gemini CLI", ["graphify", "claude-mem"], {}],
    antigravity: ["Antigravity CLI", ["graphify"], {}],
    pi: ["Pi Agent", ["memsearch", "graphify"], {
      "extensions/xpowers": { from: ".pi/extensions/xpowers", exclude: ["routing.json"] },
    }],
    zcode: ["ZCode", [], {
      skills: { from: "skills" },
      agentWrappers: { from: ".agents/skills", pattern: "codex-agent-*", target: "skills" },
      commands: { from: "commands" },
    }],
  }
  for (const [id, [name, features, sources]] of Object.entries(expected)) {
    assert.equal(byId[id].name, name)
    assert.deepEqual(byId[id].availableFeatures, features, id)
    assert.deepEqual(byId[id].sources, sources, id)
  }
})

test("bun installer loads the shared descriptors (dry run)", { timeout: 60000 }, (t) => {
  const bun = spawnSync("bash", ["-lc", "command -v bun"], { encoding: "utf8" }).stdout.trim()
  if (!bun) return t.skip("bun not installed")
  const { env } = sandbox(t, { dirs: [".claude", ".zcode"] })
  const result = spawnSync(bun, ["scripts/install.ts", "--dry-run", "--json", "--yes", "--allow-conflicts"], {
    // Keep the system PATH: some bun installs are shell shims that need coreutils.
    cwd: repoRoot, encoding: "utf8", env: { ...env, PATH: `${env.PATH}:${path.dirname(bun)}:${process.env.PATH}` },
  })
  assert.equal(result.status, 0, result.stderr)
  const payload = JSON.parse(result.stdout.trim().split("\n").pop())
  // Auto-detection runs the shared descriptors: HOME-based hosts follow the sandbox.
  assert.ok(payload.hosts.includes("claude"), payload.hosts.join(","))
  assert.ok(payload.hosts.includes("zcode"), payload.hosts.join(","))
  for (const id of ["opencode", "kimi", "codex"]) assert.ok(!payload.hosts.includes(id), id)
})

// ---------------------------------------------------------------------------
// xpowers hosts
// ---------------------------------------------------------------------------

test("xpowers hosts --json detects from HOME/XDG and reports target dirs", (t) => {
  const { home, env } = sandbox(t, { dirs: [".claude", ".zcode", ".config/agents"] })
  const { status, json } = runJson(["hosts"], env)
  assert.equal(status, 0)
  assert.equal(json.ok, true)
  assert.deepEqual(json.hosts.map((h) => h.id), HOST_IDS)
  const byId = Object.fromEntries(json.hosts.map((h) => [h.id, h]))
  assert.deepEqual(json.hosts.filter((h) => h.detected).map((h) => h.id), ["claude", "kimi", "zcode"])
  assert.equal(byId.kimi.targetDir, path.join(home, ".config", "agents"))
  assert.equal(byId.claude.targetDir, path.join(home, ".claude"))
  assert.equal(byId.gemini.targetDir, path.join(repoRoot, ".gemini-extension"))
  assert.equal(byId.codex.delivery, "copy")
  assert.deepEqual(byId.codex.installers, ["install.sh"])
  assert.equal(byId.claude.installed, false)
})

test("xpowers hosts honours KIMI_CODE_HOME, ~/.kimi fallback and the install manifest", (t) => {
  const { home, env } = sandbox(t, { dirs: [".kimi", ".xpowers"] })
  fs.writeFileSync(path.join(home, ".xpowers", "manifest.json"), JSON.stringify({
    version: "2.14.2", installedAt: "x", hosts: { claude: { targetDir: path.join(home, ".claude"), files: [] } }, features: {},
  }))
  const { json } = runJson(["hosts"], { ...env, KIMI_CODE_HOME: path.join(home, "kc") })
  const byId = Object.fromEntries(json.hosts.map((h) => [h.id, h]))
  assert.equal(byId.kimi.targetDir, path.join(home, ".kimi"))
  assert.equal(byId.kimi_code.targetDir, path.join(home, "kc"))
  assert.equal(byId.claude.installed, true)
  assert.equal(byId.claude.installedVersion, "2.14.2")
})

test("xpowers hosts --host filters and prints a table without --json", (t) => {
  const { env } = sandbox(t)
  const { json } = runJson(["hosts", "--host", "pi"], env)
  assert.deepEqual(json.hosts.map((h) => h.id), ["pi"])
  const text = run(["hosts"], env)
  assert.equal(text.status, 0)
  assert.match(text.stdout, /^HOST\s+NAME\s+DETECTED/)
  assert.match(text.stdout, /antigravity\s+Antigravity CLI\s+no/)
})

// ---------------------------------------------------------------------------
// xpowers caps
// ---------------------------------------------------------------------------

test("xpowers caps --json matches the snapshot", (t) => {
  const { env } = sandbox(t)
  const { status, json } = runJson(["caps"], env)
  assert.equal(status, 0)
  if (process.env.UPDATE_SNAPSHOTS === "1") {
    fs.mkdirSync(path.dirname(snapshotPath), { recursive: true })
    fs.writeFileSync(snapshotPath, `${JSON.stringify(json, null, 2)}\n`)
  }
  assert.deepEqual(json, JSON.parse(fs.readFileSync(snapshotPath, "utf8")),
    "caps changed: review kernel/capabilities.yaml, then run UPDATE_SNAPSHOTS=1 node --test tests/xpowers-kernel.test.js")
})

test("xpowers caps --host narrows the matrix to one adapter", (t) => {
  const { env } = sandbox(t)
  const { json } = runJson(["caps", "--host", "kimi_code"], env)
  assert.deepEqual(json.hosts, ["kimi_code"])
  assert.equal(json.capabilities.todo.bindings.kimi_code.tool, "SetTodoList")
  assert.deepEqual(Object.keys(json.capabilities.todo.bindings), ["kimi_code"])
  const text = run(["caps", "--host", "codex"], env).stdout
  assert.match(text, /^Codex CLI \(codex\)/)
  assert.match(text, /dispatch\s+native\s+use spawn_agent/)
  assert.match(run(["caps"], env).stdout, /\? = unverified binding/)
})

// ---------------------------------------------------------------------------
// xpowers bind
// ---------------------------------------------------------------------------

test("xpowers bind prints the binding text for one host", (t) => {
  const { env } = sandbox(t)
  assert.equal(run(["bind", "todo", "--host", "kimi_code"], env).stdout, "todo -> use SetTodoList\n")
  assert.equal(run(["bind", "task", "--host=zcode"], env).stdout, "task -> run `tm`\n")
  assert.match(run(["bind", "dispatch", "--host", "gemini"], env).stdout, /^dispatch -> unsupported: No subagent launch/)
  assert.equal(run(["bind", "todo", "--host", "pi"], env).stdout, "todo -> unknown (to verify against the harness)\n")
  assert.match(run(["bind", "todo", "--host", "opencode"], env).stdout, /\[unverified\]\n$/)
})

test("xpowers bind uses XPOWERS_HOST, else lists every host", (t) => {
  const { env } = sandbox(t)
  const viaEnv = runJson(["bind", "ask"], { ...env, XPOWERS_HOST: "claude" }).json
  assert.equal(viaEnv.hostSource, "env")
  assert.deepEqual(viaEnv.bindings.map((b) => b.host), ["claude"])
  assert.equal(viaEnv.bindings[0].text, "ask -> use AskUserQuestion")
  const all = runJson(["bind", "ask"], env).json
  assert.equal(all.hostSource, null)
  assert.deepEqual(all.bindings.map((b) => b.host), HOST_IDS)
})

test("xpowers rejects unknown hosts, capabilities and commands", (t) => {
  const { env } = sandbox(t)
  assert.equal(run(["bind", "teleport", "--host", "claude"], env).status, 2)
  assert.equal(run(["bind"], env).status, 2)
  assert.equal(run(["caps", "--host", "factory"], env).status, 2)
  assert.equal(run(["bind", "ask"], { ...env, XPOWERS_HOST: "nope" }).status, 2)
  assert.equal(run(["install"], env).status, 2)
  assert.equal(run(["caps", "--bogus"], env).status, 2)
  const failed = run(["bind", "teleport", "--json"], env)
  assert.equal(JSON.parse(failed.stdout).ok, false)
})

test("xpowers --help and --version", (t) => {
  const { env } = sandbox(t)
  const help = run(["--help"], env)
  assert.equal(help.status, 0)
  for (const cmd of ["hosts", "caps", "bind", "doctor", "--json", "--host"]) assert.ok(help.stdout.includes(cmd), cmd)
  const version = JSON.parse(fs.readFileSync(path.join(repoRoot, ".claude-plugin", "plugin.json"), "utf8")).version
  assert.equal(run(["--version"], env).stdout.trim(), version)
  assert.equal(run([], env).status, 2)
})

// ---------------------------------------------------------------------------
// xpowers doctor
// ---------------------------------------------------------------------------

test("xpowers doctor --json passes in a clean sandbox and flags missing tools", (t) => {
  const { env } = sandbox(t)
  const { status, json } = runJson(["doctor"], env)
  const byId = Object.fromEntries(json.checks.map((c) => [c.id, c]))
  assert.equal(byId["path:node"].status, "ok")
  assert.equal(byId["path:git"].status, "fail")
  assert.equal(byId["path:tm"].status, "warn")
  assert.equal(byId["path:br"].status, "info")
  assert.equal(byId.capabilities.status, "ok")
  assert.equal(byId["capabilities:unverified"].status, "info")
  assert.equal(byId.hooks.status, "ok")
  assert.equal(byId["drift:codex"].status, "ok")
  assert.equal(byId.manifest.status, "info")
  assert.equal(byId["host-identity"].status, "info")
  // git is missing from the sandbox PATH, so doctor fails with exit 1.
  assert.equal(json.ok, false)
  assert.equal(status, 1)
})

test("xpowers doctor reports stale and broken manifests and host identity", (t) => {
  const { home, env } = sandbox(t, { dirs: [".xpowers", ".zcode"] })
  const gitDir = path.dirname(spawnSync("bash", ["-lc", "command -v git"], { encoding: "utf8" }).stdout.trim())
  const withGit = { ...env, PATH: `${env.PATH}:${gitDir}` }
  const manifest = path.join(home, ".xpowers", "manifest.json")
  fs.writeFileSync(manifest, JSON.stringify({
    version: "0.0.1", hosts: { zcode: { targetDir: path.join(home, "gone"), files: [] } }, features: {},
  }))
  let report = runJson(["doctor", "--host", "zcode"], { ...withGit, XPOWERS_HOST: "zcode" })
  let byId = Object.fromEntries(report.json.checks.map((c) => [c.id, c]))
  assert.equal(byId.manifest.status, "warn")
  assert.match(byId.manifest.message, /0\.0\.1/)
  assert.equal(byId["manifest:zcode"].status, "warn")
  assert.equal(byId["host-identity"].status, "ok")
  assert.equal(byId["host:zcode"].status, "ok")
  assert.equal(report.json.host, "zcode")

  fs.writeFileSync(manifest, "{not json")
  report = runJson(["doctor"], { ...withGit, XPOWERS_HOST: "bogus" })
  byId = Object.fromEntries(report.json.checks.map((c) => [c.id, c]))
  assert.equal(byId.manifest.status, "fail")
  assert.equal(byId["host-identity"].status, "fail")
  assert.equal(report.status, 1)

  const text = run(["doctor"], withGit)
  assert.match(text.stdout, /^xpowers doctor \(v/)
  assert.match(text.stdout, /\[FAIL\]/)
})

test("xpowers commands never write to HOME", (t) => {
  const { home, env } = sandbox(t, { dirs: [".claude"] })
  const before = fs.readdirSync(home, { recursive: true }).sort()
  for (const args of [["hosts"], ["caps"], ["bind", "todo"], ["doctor"]]) {
    run(args, env)
    run([...args, "--json"], env)
  }
  assert.deepEqual(fs.readdirSync(home, { recursive: true }).sort(), before)
})
