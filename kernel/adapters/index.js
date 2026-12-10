// Harness adapter descriptors (migration step 1 of the CLI kernel design).
//
// Each descriptor holds the declarative part of a host: id, display name,
// detection, target directory, copy sources and optional features. Installer
// side effects (postInstall/postUninstall) stay in scripts/install.ts for now.
const ADAPTERS = [
  require("./claude"),
  require("./opencode"),
  require("./kimi"),
  require("./kimi_code"),
  require("./codex"),
  require("./gemini"),
  require("./antigravity"),
  require("./pi"),
  require("./zcode"),
]

const HOST_IDS = ADAPTERS.map((adapter) => adapter.id)

const getAdapter = (id) => ADAPTERS.find((adapter) => adapter.id === id)

// Adapters a given installer ("install.sh" | "install.ts") knows about, in order.
const adaptersForInstaller = (installer) => ADAPTERS.filter((adapter) => adapter.installers.includes(installer))

module.exports = { ADAPTERS, HOST_IDS, getAdapter, adaptersForInstaller }
