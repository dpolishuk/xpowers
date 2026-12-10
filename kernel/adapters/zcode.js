const { existsSync, homedir, join } = require("./_shared")

module.exports = {
  id: "zcode",
  name: "ZCode",
  installers: ["install.sh", "install.ts"],
  delivery: "copy",
  bootstrap: "none",
  detect: () => existsSync(join(homedir(), ".zcode")),
  targetDir: () => join(homedir(), ".zcode"),
  // Native agents/hooks are plugin-only. Expose agent prompts as wrapper
  // skills through the same transactional copy path as ordinary skills.
  sources: {
    skills: { from: "skills" },
    agentWrappers: { from: ".agents/skills", pattern: "codex-agent-*", target: "skills" },
    commands: { from: "commands" },
  },
  availableFeatures: [],
}
