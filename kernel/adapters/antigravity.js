const { spawnSync } = require("node:child_process")
const { REPO_ROOT, commandExists, homedir, join } = require("./_shared")

// Same probe as scripts/install.ts runAntigravity(["--version"], 2000).
const agyResponds = () => {
  const result = spawnSync(process.execPath, [
    join(REPO_ROOT, "scripts", "run-with-timeout.js"),
    process.env.XPOWERS_AGY_TIMEOUT_MS || String(2000), "agy", "--version",
  ], { encoding: "utf8" })
  return result.status === 0
}

module.exports = {
  id: "antigravity",
  name: "Antigravity CLI",
  installers: ["install.sh", "install.ts"],
  delivery: "plugin-import",
  bootstrap: "context-file",
  detect: () => {
    if (!commandExists("agy")) return false
    try {
      return agyResponds()
    } catch {
      return false
    }
  },
  targetDir: () => join(homedir(), ".xpowers", "hosts", "antigravity"),
  sources: {},
  availableFeatures: ["graphify"],
}
