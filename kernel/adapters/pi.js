const { commandExists, homedir, join } = require("./_shared")

module.exports = {
  id: "pi",
  name: "Pi Agent",
  installers: ["install.sh", "install.ts"],
  delivery: "in-place",
  bootstrap: "context-file",
  detect: () => commandExists("pi"),
  targetDir: () => join(homedir(), ".pi", "agent"),
  sources: {
    "extensions/xpowers": { from: ".pi/extensions/xpowers", exclude: ["routing.json"] },
  },
  availableFeatures: ["memsearch", "graphify"],
}
