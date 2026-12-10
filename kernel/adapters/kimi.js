const { existsSync, homedir, join, xdgConfig } = require("./_shared")

module.exports = {
  id: "kimi",
  name: "Kimi CLI",
  installers: ["install.sh", "install.ts"],
  delivery: "copy",
  bootstrap: "none",
  detect: () => existsSync(join(xdgConfig(), "agents")) || existsSync(join(homedir(), ".kimi")),
  targetDir: () => {
    // Prefer XDG agents path (modern); fall back to ~/.kimi only if it exists and XDG doesn't
    if (existsSync(join(xdgConfig(), "agents"))) return join(xdgConfig(), "agents")
    if (existsSync(join(homedir(), ".kimi"))) return join(homedir(), ".kimi")
    return join(xdgConfig(), "agents") // default to XDG on fresh machines
  },
  sources: {
    skills: { from: ".kimi/skills" },
    agents: { from: ".kimi/agents" },
  },
  availableFeatures: [],
}
