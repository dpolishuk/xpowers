const { commandExists, existsSync, homedir, join } = require("./_shared")

// Codex is installed only by scripts/install.sh (detect_codex/install_codex).
// scripts/install.ts has no codex host, so this descriptor is not part of the
// Bun installer's HOSTS table (see installers below). Home resolution mirrors
// detect_codex: ~/.codex first, then an existing ~/.agents (user-level skills
// live in ~/.agents/skills, see CODEX.md), else ~/.codex.
const codexHome = () => {
  if (existsSync(join(homedir(), ".codex"))) return join(homedir(), ".codex")
  if (existsSync(join(homedir(), ".agents"))) return join(homedir(), ".agents")
  return join(homedir(), ".codex")
}

module.exports = {
  id: "codex",
  name: "Codex CLI",
  installers: ["install.sh"],
  delivery: "copy",
  bootstrap: "none",
  detect: () => existsSync(join(homedir(), ".codex")) || existsSync(join(homedir(), ".agents")) || commandExists("codex"),
  targetDir: codexHome,
  sources: {},
  availableFeatures: [],
}
