// Shared helpers for adapter descriptors.
//
// These mirror the helpers in scripts/install.ts so detection and target
// directories behave exactly as before. Plain CommonJS on purpose: the Bun
// installer imports these modules, and the `xpowers` CLI runs them on Node.
const { existsSync } = require("node:fs")
const { spawnSync } = require("node:child_process")
const { homedir } = require("node:os")
const { join, resolve } = require("node:path")

const REPO_ROOT = resolve(__dirname, "..", "..")

const xdgConfig = () => process.env.XDG_CONFIG_HOME || join(homedir(), ".config")

const commandExists = (cmd) => {
  try {
    const result = spawnSync("bash", ["-c", `command -v ${cmd}`], { stdio: ["ignore", "pipe", "pipe"] })
    return result.status === 0
  } catch {
    return false
  }
}

module.exports = { REPO_ROOT, xdgConfig, commandExists, existsSync, homedir, join }
