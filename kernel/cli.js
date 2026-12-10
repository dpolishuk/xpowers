// `xpowers` CLI kernel, migration step 1: read-only commands.
const { existsSync } = require("node:fs")
const { ADAPTERS, HOST_IDS, getAdapter } = require("./adapters")
const { loadRegistry, getBinding, bindingText } = require("./capabilities")
const { runDoctor, readManifest, repoVersion } = require("./doctor")

const USAGE = `Usage: xpowers <command> [options]

Read-only commands:
  hosts                 List harness adapters, detection and install state
  caps                  Capability -> binding matrix (or one host with --host)
  bind <capability>     Binding text a skill receives on a host
  doctor                Check PATH tools, capability contract, hooks, drift, manifests

Options:
  --host <id>           Restrict to one host (${HOST_IDS.join(", ")})
                        bind also reads XPOWERS_HOST when --host is absent
  --json                Machine-readable output
  -h, --help            Show this help
  -v, --version         Show the XPowers version
`

class UsageError extends Error {}

const parseArgs = (argv) => {
  const args = { json: false, host: null, help: false, version: false, positional: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--json") args.json = true
    else if (arg === "-h" || arg === "--help") args.help = true
    else if (arg === "-v" || arg === "--version") args.version = true
    else if (arg === "--host") {
      const value = argv[i + 1]
      if (!value || value.startsWith("-")) throw new UsageError("--host needs a host id")
      args.host = value
      i += 1
    } else if (arg.startsWith("--host=")) args.host = arg.slice("--host=".length)
    else if (arg.startsWith("-")) throw new UsageError(`unknown option ${arg}`)
    else args.positional.push(arg)
  }
  if (args.host !== null && !HOST_IDS.includes(args.host)) {
    throw new UsageError(`unknown host "${args.host}" (known: ${HOST_IDS.join(", ")})`)
  }
  return args
}

const pad = (value, width) => String(value).padEnd(width)

const table = (rows) => {
  const widths = rows[0].map((_, col) => Math.max(...rows.map((row) => String(row[col]).length)))
  return rows.map((row) => row.map((cell, col) => (col === row.length - 1 ? cell : pad(cell, widths[col]))).join("  ").trimEnd()).join("\n")
}

const hostsCommand = (args) => {
  const { manifest } = readManifest()
  const adapters = args.host ? [getAdapter(args.host)] : ADAPTERS
  const hosts = adapters.map((adapter) => {
    const targetDir = adapter.targetDir()
    const entry = manifest?.hosts?.[adapter.id]
    return {
      id: adapter.id,
      name: adapter.name,
      detected: Boolean(adapter.detect()),
      installed: Boolean(entry),
      installedVersion: entry ? manifest.version || null : null,
      targetDir,
      targetExists: existsSync(targetDir),
      delivery: adapter.delivery,
      bootstrap: adapter.bootstrap,
      installers: adapter.installers,
      features: adapter.availableFeatures,
    }
  })
  if (args.json) return { ok: true, version: repoVersion(), hosts }
  const rows = [["HOST", "NAME", "DETECTED", "INSTALLED", "DELIVERY", "TARGET"]]
  for (const host of hosts) {
    rows.push([
      host.id, host.name, host.detected ? "yes" : "no",
      host.installed ? host.installedVersion || "yes" : "no",
      host.delivery, host.targetDir,
    ])
  }
  return table(rows)
}

const shortBinding = (binding) => {
  if (!binding) return "-"
  const mark = binding.unverified ? "?" : ""
  switch (binding.kind) {
    case "native": return `${binding.tool}${mark}`
    case "cli": return `$ ${binding.command}${mark}`
    case "prose": return `prose${mark}`
    case "unsupported": return `${binding.advisory ? "advisory" : "unsupported"}${mark}`
    case "unknown": return "to verify"
    default: return binding.kind
  }
}

const capsCommand = (args) => {
  const registry = loadRegistry()
  const hosts = args.host ? [args.host] : registry.hosts
  const capabilities = {}
  for (const [name, cap] of Object.entries(registry.capabilities)) {
    const bindings = {}
    for (const host of hosts) bindings[host] = cap.bindings[host]
    capabilities[name] = { kind: cap.kind, summary: cap.summary, bindings }
  }
  if (args.json) return { ok: true, registryVersion: registry.version, hosts, capabilities }
  if (args.host) {
    const rows = [["CAPABILITY", "KIND", "BINDING"]]
    for (const [name, cap] of Object.entries(capabilities)) {
      rows.push([name, cap.bindings[args.host].kind, bindingText(name, cap.bindings[args.host]).replace(/^\S+ -> /, "")])
    }
    return `${getAdapter(args.host).name} (${args.host})\n${table(rows)}`
  }
  const rows = [["CAPABILITY", ...hosts]]
  for (const [name, cap] of Object.entries(capabilities)) rows.push([name, ...hosts.map((host) => shortBinding(cap.bindings[host]))])
  return `${table(rows)}\n\n? = unverified binding. Use --host <id> for full binding text.`
}

const bindCommand = (args) => {
  const capability = args.positional[1]
  const registry = loadRegistry()
  if (!capability) throw new UsageError(`bind needs a capability (${Object.keys(registry.capabilities).join(", ")})`)
  if (!registry.capabilities[capability]) {
    throw new UsageError(`unknown capability "${capability}" (known: ${Object.keys(registry.capabilities).join(", ")})`)
  }
  let host = args.host
  let hostSource = host ? "flag" : null
  if (!host && process.env.XPOWERS_HOST) {
    if (!HOST_IDS.includes(process.env.XPOWERS_HOST)) throw new UsageError(`XPOWERS_HOST="${process.env.XPOWERS_HOST}" is not a known host`)
    host = process.env.XPOWERS_HOST
    hostSource = "env"
  }
  const hosts = host ? [host] : registry.hosts
  const bindings = hosts.map((id) => {
    const binding = getBinding(registry, capability, id)
    return { host: id, binding, text: bindingText(capability, binding) }
  })
  if (args.json) return { ok: true, capability, hostSource, bindings }
  if (host) return bindings[0].text
  return table([["HOST", "BINDING"], ...bindings.map((b) => [b.host, b.text.replace(/^\S+ -> /, "")])])
}

const doctorCommand = (args) => {
  const report = runDoctor({ host: args.host })
  if (args.json) return { exitCode: report.ok ? 0 : 1, payload: report }
  const icon = { ok: "ok  ", info: "info", warn: "WARN", fail: "FAIL" }
  const lines = [`xpowers doctor (v${report.version}${report.host ? `, host ${report.host}` : ""})`]
  for (const item of report.checks) {
    lines.push(`[${icon[item.status]}] ${item.message}`)
    for (const detail of item.details || []) lines.push(`         ${detail}`)
  }
  const { summary } = report
  lines.push(`\n${summary.ok} ok, ${summary.info} info, ${summary.warn} warning(s), ${summary.fail} failure(s)`)
  return { exitCode: report.ok ? 0 : 1, payload: lines.join("\n") }
}

const COMMANDS = { hosts: hostsCommand, caps: capsCommand, bind: bindCommand, doctor: doctorCommand }

const main = (argv, io = { stdout: process.stdout, stderr: process.stderr }) => {
  let args
  try {
    args = parseArgs(argv)
  } catch (error) {
    io.stderr.write(`xpowers: ${error.message}\n\n${USAGE}`)
    return 2
  }
  if (args.version) {
    io.stdout.write(args.json ? `${JSON.stringify({ ok: true, version: repoVersion() })}\n` : `${repoVersion()}\n`)
    return 0
  }
  const name = args.positional[0]
  if (args.help || !name) {
    io.stdout.write(USAGE)
    return args.help ? 0 : 2
  }
  const command = COMMANDS[name]
  if (!command) {
    io.stderr.write(`xpowers: unknown command "${name}"\n\n${USAGE}`)
    return 2
  }
  try {
    let result = command(args)
    let exitCode = 0
    if (result && typeof result === "object" && "exitCode" in result) {
      exitCode = result.exitCode
      result = result.payload
    }
    io.stdout.write(typeof result === "string" ? `${result}\n` : `${JSON.stringify(result, null, 2)}\n`)
    return exitCode
  } catch (error) {
    if (args.json) io.stdout.write(`${JSON.stringify({ ok: false, error: error.message })}\n`)
    else io.stderr.write(`xpowers: ${error.message}\n`)
    return error instanceof UsageError ? 2 : 1
  }
}

module.exports = { main, parseArgs, USAGE }
