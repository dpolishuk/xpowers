// Capability registry loader, contract validation and binding text.
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const yaml = require("js-yaml")

const CAPABILITIES_PATH = join(__dirname, "capabilities.yaml")
const BINDING_KINDS = ["native", "cli", "prose", "unsupported", "unknown"]
const CAPABILITY_KINDS = ["native", "exec"]

const loadRegistry = (path = CAPABILITIES_PATH) => yaml.load(readFileSync(path, "utf8"))

// Returns a list of contract violations (empty when the registry is valid).
const validateRegistry = (registry, hostIds) => {
  const errors = []
  if (!registry || typeof registry !== "object") return ["registry is not an object"]
  const declaredHosts = Array.isArray(registry.hosts) ? registry.hosts : []
  const expected = hostIds || declaredHosts
  for (const id of expected) {
    if (!declaredHosts.includes(id)) errors.push(`hosts: missing adapter "${id}"`)
  }
  for (const id of declaredHosts) {
    if (!expected.includes(id)) errors.push(`hosts: "${id}" has no adapter`)
  }
  const capabilities = registry.capabilities || {}
  if (Object.keys(capabilities).length === 0) errors.push("capabilities: empty")
  for (const [name, cap] of Object.entries(capabilities)) {
    if (!CAPABILITY_KINDS.includes(cap?.kind)) errors.push(`${name}: kind must be one of ${CAPABILITY_KINDS.join(", ")}`)
    if (!cap?.summary) errors.push(`${name}: missing summary`)
    const bindings = cap?.bindings || {}
    for (const host of expected) {
      const binding = bindings[host]
      if (!binding) {
        errors.push(`${name}: no binding for host "${host}"`)
        continue
      }
      if (!BINDING_KINDS.includes(binding.kind)) {
        errors.push(`${name}.${host}: unknown binding kind "${binding.kind}"`)
        continue
      }
      if (binding.kind === "native" && !binding.tool) errors.push(`${name}.${host}: native binding needs tool`)
      if (binding.kind === "cli" && !binding.command) errors.push(`${name}.${host}: cli binding needs command`)
      if (binding.kind === "prose" && !binding.instructions) errors.push(`${name}.${host}: prose binding needs instructions`)
      if (binding.kind === "unsupported" && !binding.note) errors.push(`${name}.${host}: unsupported binding needs note`)
      if (binding.kind === "unknown" && binding.unverified !== true) errors.push(`${name}.${host}: unknown binding must be unverified: true`)
    }
    for (const host of Object.keys(bindings)) {
      if (!expected.includes(host)) errors.push(`${name}: binding for unknown host "${host}"`)
    }
  }
  return errors
}

const getBinding = (registry, capability, host) => registry.capabilities?.[capability]?.bindings?.[host]

// One-line, human-readable binding text, the way a skill would receive it.
const bindingText = (capability, binding) => {
  if (!binding) return `${capability}: no binding`
  const suffix = binding.unverified ? " [unverified]" : ""
  switch (binding.kind) {
    case "native":
      return `${capability} -> use ${binding.usage || binding.tool}${suffix}`
    case "cli":
      return `${capability} -> run \`${binding.command}\`${suffix}`
    case "prose":
      return `${capability} -> ${binding.instructions}${suffix}`
    case "unsupported":
      return `${capability} -> unsupported${binding.advisory ? " (advisory)" : ""}: ${binding.note}${binding.fallback_skill ? ` Fallback skill: ${binding.fallback_skill}.` : ""}${suffix}`
    case "unknown":
      return `${capability} -> unknown (to verify against the harness)`
    default:
      return `${capability}: invalid binding kind ${binding.kind}`
  }
}

module.exports = { CAPABILITIES_PATH, BINDING_KINDS, loadRegistry, validateRegistry, getBinding, bindingText }
