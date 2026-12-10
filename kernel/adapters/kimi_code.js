const { commandExists, existsSync, homedir, join, xdgConfig } = require("./_shared")

module.exports = {
  id: "kimi_code",
  name: "Kimi Code CLI",
  installers: ["install.sh", "install.ts"],
  delivery: "copy",
  bootstrap: "context-file",
  detect: () => existsSync(join(homedir(), ".kimi-code")) || existsSync(join(xdgConfig(), "kimi-code")) || commandExists("kimi"),
  targetDir: () => process.env.KIMI_CODE_HOME || join(homedir(), ".kimi-code"),
  sources: {},
  availableFeatures: [],
}
