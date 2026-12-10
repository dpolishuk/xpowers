const { commandExists, existsSync, homedir, join } = require("./_shared")

// Codex is installed only by scripts/install.sh (detect_codex/install_codex).
// scripts/install.ts has no codex host, so this descriptor is not part of the
// Bun installer's HOSTS table (see installers below).
module.exports = {
  id: "codex",
  name: "Codex CLI",
  installers: ["install.sh"],
  delivery: "copy",
  bootstrap: "none",
  detect: () => existsSync(join(homedir(), ".codex")) || commandExists("codex"),
  targetDir: () => join(homedir(), ".codex"),
  sources: {},
  availableFeatures: [],
}
