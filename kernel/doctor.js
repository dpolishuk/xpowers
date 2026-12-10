// `xpowers doctor`: read-only health checks. Never writes anything.
const { existsSync, readFileSync } = require("node:fs")
const { spawnSync } = require("node:child_process")
const { homedir } = require("node:os")
const { join } = require("node:path")
const { REPO_ROOT, commandExists } = require("./adapters/_shared")
const { ADAPTERS, HOST_IDS, getAdapter } = require("./adapters")
const { loadRegistry, validateRegistry } = require("./capabilities")

const manifestPath = () => join(homedir(), ".xpowers", "manifest.json")
const legacyManifestPath = () => join(homedir(), `.${"hyper" + "powers"}`, "manifest.json")

const repoVersion = () => JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin", "plugin.json"), "utf8")).version

const readManifest = () => {
  const path = manifestPath()
  if (!existsSync(path)) return { path, manifest: null }
  try {
    return { path, manifest: JSON.parse(readFileSync(path, "utf8")) }
  } catch (error) {
    return { path, manifest: null, error: error.message }
  }
}

// scripts/install.sh records an install per host home as `.xpowers-version` and
// `.xpowers-manifest` (not in ~/.xpowers/manifest.json). Gemini and Antigravity
// install through their plugin registries and leave no marker in a home.
const SHELL_MARKER_HOSTS = ["claude", "opencode", "kimi", "kimi_code", "codex", "pi", "zcode"]

const readMarker = (file) => {
  try {
    return readFileSync(file, "utf8").trim() || null
  } catch {
    return null
  }
}

// Install state for one adapter: the JSON manifest entry wins, then the shell
// installer's per-host markers in the adapter's target directory.
const hostInstallState = (adapter, manifest) => {
  const entry = manifest?.hosts?.[adapter.id]
  if (entry) return { installed: true, installedVersion: manifest.version || null, installSource: "manifest.json" }
  if (SHELL_MARKER_HOSTS.includes(adapter.id)) {
    const dir = adapter.targetDir()
    const version = join(dir, ".xpowers-version")
    if (existsSync(version) || existsSync(join(dir, ".xpowers-manifest"))) {
      return { installed: true, installedVersion: readMarker(version), installSource: "install.sh" }
    }
  }
  return { installed: false, installedVersion: null, installSource: null }
}

// CLI detection: adapters may widen `detect` with `cliDetect` to match scripts/install.sh
// without changing what scripts/install.ts detects.
const detectHost = (adapter) => Boolean((adapter.cliDetect || adapter.detect)())

const check = (id, status, message, details) => ({ id, status, message, ...(details ? { details } : {}) })

const checkTools = () => {
  const tools = [
    { cmd: "node", need: "required", why: "runs xpowers, hooks and generators" },
    { cmd: "git", need: "required", why: "repository operations" },
    { cmd: "tm", need: "recommended", why: "task capability (tm CLI)" },
    { cmd: "bun", need: "recommended", why: "scripts/install.ts and the Pi extension build" },
    { cmd: "br", need: "optional", why: "Beads Rust tm backend" },
    { cmd: "bd", need: "optional", why: "legacy bd tm backend" },
  ]
  return tools.map(({ cmd, need, why }) => {
    if (commandExists(cmd)) return check(`path:${cmd}`, "ok", `${cmd} found on PATH`)
    const status = need === "required" ? "fail" : need === "recommended" ? "warn" : "info"
    return check(`path:${cmd}`, status, `${cmd} not found on PATH (${need}: ${why})`)
  })
}

const checkRegistry = () => {
  try {
    const errors = validateRegistry(loadRegistry(), HOST_IDS)
    if (errors.length === 0) return check("capabilities", "ok", "kernel/capabilities.yaml binds every capability for every adapter")
    return check("capabilities", "fail", `kernel/capabilities.yaml has ${errors.length} contract error(s)`, errors)
  } catch (error) {
    return check("capabilities", "fail", `kernel/capabilities.yaml could not be loaded: ${error.message}`)
  }
}

const checkUnverified = () => {
  try {
    const registry = loadRegistry()
    const cells = []
    for (const [name, cap] of Object.entries(registry.capabilities || {})) {
      for (const [host, binding] of Object.entries(cap.bindings || {})) {
        if (binding.unverified) cells.push(`${name}.${host}`)
      }
    }
    if (cells.length === 0) return check("capabilities:unverified", "ok", "no unverified bindings")
    return check("capabilities:unverified", "info", `${cells.length} binding(s) still to verify against the harness`, cells)
  } catch {
    return null
  }
}

const checkHooks = () => {
  const path = join(REPO_ROOT, "hooks", "hooks.json")
  let config
  try {
    config = JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    return check("hooks", "fail", `hooks/hooks.json could not be parsed: ${error.message}`)
  }
  const missing = []
  let count = 0
  for (const groups of Object.values(config.hooks || {})) {
    for (const group of groups) {
      for (const hook of group.hooks || []) {
        if (hook.type !== "command" || typeof hook.command !== "string") continue
        const match = hook.command.match(/\$\{CLAUDE_PLUGIN_ROOT\}\/(\S+)/)
        if (!match) continue
        count += 1
        if (!existsSync(join(REPO_ROOT, match[1]))) missing.push(match[1])
      }
    }
  }
  if (missing.length > 0) return check("hooks", "fail", `hooks/hooks.json references ${missing.length} missing script(s)`, missing)
  return check("hooks", "ok", `hooks/hooks.json wiring resolves (${count} hook commands)`)
}

const checkCodexDrift = () => {
  const script = join(REPO_ROOT, "scripts", "sync-codex-skills.js")
  if (!existsSync(script)) return check("drift:codex", "info", "scripts/sync-codex-skills.js not present")
  const result = spawnSync(process.execPath, [script, "--check"], { cwd: REPO_ROOT, encoding: "utf8" })
  if (result.status === 0) return check("drift:codex", "ok", "generated Codex wrappers match canonical skills")
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim().split("\n").slice(-5)
  return check("drift:codex", "warn", "generated Codex wrappers are out of date (run node scripts/sync-codex-skills.js)", output)
}

const checkManifest = (hostFilter) => {
  const results = []
  const version = repoVersion()
  const { path, manifest, error } = readManifest()
  if (error) {
    results.push(check("manifest", "fail", `${path} is not valid JSON: ${error}`))
  } else if (!manifest) {
    results.push(check("manifest", "info", `no install manifest at ${path}`))
  } else {
    if (manifest.version && manifest.version !== version) {
      results.push(check("manifest", "warn", `install manifest is from ${manifest.version}; this checkout is ${version} (re-run the installer to update)`))
    } else {
      results.push(check("manifest", "ok", `install manifest matches ${version}`))
    }
    for (const [hostId, entry] of Object.entries(manifest.hosts || {})) {
      if (hostFilter && hostId !== hostFilter) continue
      if (!getAdapter(hostId)) {
        results.push(check(`manifest:${hostId}`, "warn", `manifest lists unknown host "${hostId}"`))
      } else if (entry?.targetDir && !existsSync(entry.targetDir)) {
        results.push(check(`manifest:${hostId}`, "warn", `manifest target ${entry.targetDir} no longer exists (stale entry)`))
      }
    }
  }
  if (existsSync(legacyManifestPath())) {
    results.push(check("manifest:legacy", "warn", `legacy manifest found at ${legacyManifestPath()}`))
  }
  return results
}

const checkHostIdentity = () => {
  const value = process.env.XPOWERS_HOST
  if (!value) return check("host-identity", "info", "XPOWERS_HOST is not set; pass --host <id> when a host matters")
  if (!HOST_IDS.includes(value)) return check("host-identity", "fail", `XPOWERS_HOST="${value}" is not a known host (${HOST_IDS.join(", ")})`)
  return check("host-identity", "ok", `XPOWERS_HOST=${value}`)
}

const checkHost = (hostId) => {
  const adapter = getAdapter(hostId)
  const detected = detectHost(adapter)
  const targetDir = adapter.targetDir()
  return [
    check(`host:${hostId}`, detected ? "ok" : "info", detected ? `${adapter.name} detected` : `${adapter.name} not detected`),
    check(`host:${hostId}:target`, existsSync(targetDir) ? "ok" : "info", `${targetDir} ${existsSync(targetDir) ? "exists" : "does not exist"}`),
  ]
}

const runDoctor = ({ host } = {}) => {
  const checks = [
    ...checkTools(),
    checkRegistry(),
    checkUnverified(),
    checkHooks(),
    checkCodexDrift(),
    ...checkManifest(host),
    checkHostIdentity(),
    ...(host ? checkHost(host) : []),
  ].filter(Boolean)
  const summary = { ok: 0, info: 0, warn: 0, fail: 0 }
  for (const item of checks) summary[item.status] += 1
  return { ok: summary.fail === 0, version: repoVersion(), host: host || null, summary, checks }
}

module.exports = { runDoctor, readManifest, repoVersion, hostInstallState, detectHost, ADAPTERS }
