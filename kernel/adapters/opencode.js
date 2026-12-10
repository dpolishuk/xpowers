const { existsSync, join, xdgConfig } = require("./_shared")

module.exports = {
  id: "opencode",
  name: "OpenCode",
  installers: ["install.sh", "install.ts"],
  delivery: "copy",
  bootstrap: "session-hook",
  detect: () => existsSync(join(xdgConfig(), "opencode")),
  targetDir: () => join(xdgConfig(), "opencode"),
  sources: {
    skills: { from: ".opencode/skills", pattern: "xpowers-*|beads-*" },
    agents: { from: ".opencode/agents" },
    commands: { from: ".opencode/commands" },
    plugins: { from: ".opencode/plugins" },
    scripts: { from: ".opencode/scripts" },
  },
  availableFeatures: ["memsearch", "supermemory", "routing-wizard", "graphify", "claude-mem"],
}
