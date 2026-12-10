const { commandExists, existsSync, homedir, join, xdgConfig } = require("./_shared")

// scripts/install.sh (detect_kimi_code) also counts an existing KIMI_CODE_HOME
// directory, but scripts/install.ts does not. `detect` stays as install.ts had it
// so the Bun installer's behavior is unchanged; `cliDetect` is what the xpowers
// CLI uses to match install.sh.
const kimiCodeHomeExists = () => Boolean(process.env.KIMI_CODE_HOME) && existsSync(process.env.KIMI_CODE_HOME)

module.exports = {
  id: "kimi_code",
  name: "Kimi Code CLI",
  installers: ["install.sh", "install.ts"],
  delivery: "copy",
  bootstrap: "session-hook",
  detect: () => existsSync(join(homedir(), ".kimi-code")) || existsSync(join(xdgConfig(), "kimi-code")) || commandExists("kimi"),
  cliDetect: () => existsSync(join(homedir(), ".kimi-code")) || kimiCodeHomeExists() || existsSync(join(xdgConfig(), "kimi-code")) || commandExists("kimi"),
  targetDir: () => process.env.KIMI_CODE_HOME || join(homedir(), ".kimi-code"),
  sources: {},
  availableFeatures: [],
}
