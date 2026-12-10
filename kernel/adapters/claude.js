const { existsSync, homedir, join } = require("./_shared")

module.exports = {
  id: "claude",
  name: "Claude Code",
  installers: ["install.sh", "install.ts"],
  delivery: "in-place",
  bootstrap: "session-hook",
  detect: () => existsSync(join(homedir(), ".claude")),
  targetDir: () => join(homedir(), ".claude"),
  sources: {
    skills: { from: "skills", exclude: ["common-patterns"] },
    agents: { from: "agents", exclude: ["CLAUDE.md"] },
    commands: { from: "commands" },
    hooks: { from: "hooks" },
  },
  availableFeatures: ["memsearch", "statusline", "graphify", "claude-mem"],
}
