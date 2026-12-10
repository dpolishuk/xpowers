const { REPO_ROOT, commandExists, join } = require("./_shared")

module.exports = {
  id: "gemini",
  name: "Gemini CLI",
  installers: ["install.sh", "install.ts"],
  delivery: "in-place",
  bootstrap: "context-file",
  detect: () => commandExists("gemini"),
  targetDir: () => join(REPO_ROOT, ".gemini-extension"),
  sources: {},
  availableFeatures: ["graphify", "claude-mem"],
}
