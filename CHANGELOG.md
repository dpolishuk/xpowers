# Changelog

All notable changes to XPowers are documented in this file.

## [Unreleased]

### Added
- **`handling-large-inputs` skill**: convert PDFs/logs/large files to text on disk and read targeted slices with grep/sed/head/tail; send long command output to a log file and inspect the exit code and tail. Shipped to Claude Code, OpenCode (`xpowers-handling-large-inputs`), Kimi Code, Kimi/Codex (`.kimi/skills`, generated `codex-skill-*` wrapper), Gemini and Pi; registered in `hooks/skill-rules.json`. Motivated by Freehand (arXiv 2612.02442), where keeping bulky inputs out of the conversation drove most of the cost reduction.
- **Context meter** (`hooks/post-tool-use/05-context-meter.js`, Claude Code): after every tool call the agent sees one line with turn, context tokens and %, cumulative tokens, cost and elapsed time; past 50% (configurable) it adds a hint to move bulky output to files and `/compact` at the next task boundary. Uses Claude Code's own context % and cost from the status line when available, otherwise the session transcript. Never blocks a tool; disable with `XPOWERS_METER=0`.
- **OpenCode context gauge meter**: the gauge plugin appends the same one-line meter to each tool result, using OpenCode's recorded per-step tokens and cost (`toolFooter`, `footerCompactAt` in `context-gauge-config.json`).

## [2.15.0] - 2026-12-09

### Added
- **ZCode host support** in both installers (`scripts/install.sh --zcode`, `bun scripts/install.ts --hosts zcode`): installs skills to `~/.zcode/skills` and slash commands to `~/.zcode/commands` with manifest-tracked uninstall. Agents and hooks are not installed (ZCode loads them from plugins only). (#63)
- **Antigravity CLI (`agy`) host support** in both installers, using the native plugin registry for install, status, and uninstall, with portable time limits on CLI operations. (#59)
- **Agent model tiers for Claude Code**: all 16 agents now pin an explicit tier — `inherit` (4), `sonnet` (8), `haiku` (4) — so mechanical subagent work no longer uses the parent session's premium model. Includes a tier guard test and synced model-configuration docs. (#65)
- **Acceptance gate for `tm`** (opt-in `.xpowers/acceptance.json`, `br` backend): `tm acceptance run|check TASK` records and checks verification evidence; guarded `tm close` refuses missing, failed, incomplete, or stale evidence. (#70)
- Acceptance gate now fingerprints internal directory symlinks, and XPowers enables its own acceptance policy (Node tests, wrapper sync, lint). (#71)
- **Optional Codex routing** (`scripts/setup-codex-routing.sh`): Astra coordinates and accepts work, Terra implements and independently verifies ordinary changes, Sol handles risky or escalated implementation with a separate reviewer. Includes preview, guarded backup/restore, and relocation-aware restore. (#69)
- **Optional Claude Code coordinator routing** (`scripts/setup-claude-routing.sh`, `scripts/claude-routing/`): project-local routing profile with presets `opus`, `fable-review`, and `fable-coordinator`, `/routing-on`, `/routing-off`, `/routing-smoke-test`, and `PreToolUse` guards that restrict coordinator writes and read-only shell/Git queries. (#68)

### Changed
- XPowers repository task backend switched from `bd` to Beads Rust (`br`, `tm.backend: br` in `.beads/config.yaml`); README, AGENTS.md, and QUICKSTART updated. (03c4663)

### Fixed
- Read-only reviewer agents (`security-scanner`, `review-quality`, `review-simplification`, `review-documentation`) now have a **Tool contract**: shell-only steps are adapted or reported as `VERDICT: INCONCLUSIVE` instead of ending as an empty "completed" run. (#66)
- Tool-restricted agents: `tools:` frontmatter converted to the documented list form and malformed `disallowedTools:` maps removed, fixing agents that finished instantly with garbled output and zero tool calls. (#72)
- OpenCode plugins hardened against real SDK hook payloads and session events: correct argument field in post-tool hooks, no double-counting in the context gauge, consistent Slow Mode previews, Git Guard confirms commits via exit metadata and HEAD and limits session auto-commits to session paths, Task Monitor cleans up timers on disposal. (#54)

### Security
- Patched vulnerable `js-yaml` (4.3.2) and `brace-expansion` (5.0.12) dependencies. (#67)
- `npm audit fix` for `cross-spawn` (critical, command injection on Windows) and `minimatch` (moderate); `npm audit` reports 0 vulnerabilities. (#73)

## [2.14.2] - 2026-06-18

### Added
- **Kimi Code CLI support** (`kimi.plugin.json`, `.kimi-code/skills/`, `.kimi-code/AGENTS.md`, `.kimi-code/INSTALL.md`) with 22 adapted skills, guard hooks, and installer integration.

### Fixed
- Removed invalid `model: inherit` from all OpenCode agent files; OpenCode now omits the `model` field to inherit natively.
- Updated `readAgentFrontmatterModel` so the first existing project-local agent file is authoritative and no longer falls through to global `~/.config/opencode/agents` files when `model` is missing.
- Updated OpenCode-facing documentation to stop recommending `model: inherit` and warn that it causes `ProviderModelNotFoundError`.
- Kimi Code installer: bash 3.2 compatibility, user-skill preservation, and legacy XDG/uninstall path handling.

## [2.13.1] - 2026-05-05

### Added
- Third-party installer support for Beads Rust (`br`), Beads Viewer (`bv`), Graphify, and Claude-Mem across supported hosts.
- **`tm` flag translation**: `tm create` now automatically maps `--design` and `--design-file` to `--description` when using the `br` backend, ensuring compatibility with standard XPowers skills (hyper-miy).
- **Safety hooks** with mandatory fail-closed behavior on parse errors (hyper-c8d).
- **Hook integration tests** covering stdin/stdout JSON contracts for all blocking hooks (hyper-c8d).
- **CI quality gates** expanded to include `sync-codex-skills.js --check`, Gemini extension tests, security audit, and weekly scheduled runs (hyper-d8f).
- **Architecture documentation** (`docs/ARCHITECTURE.md`) explaining the five host platforms and shared resource model (hyper-d8f).
- **Testing guide** (`docs/TESTING.md`) covering Node.js built-in runner, Bun tests, Gemini extension tests, and hook testing methodology (hyper-d8f).
- **Standard project files**: MIT license, changelog, code owners, issue templates, and pull request template (hyper-d8f).

### Fixed
- Third-party uninstall now tracks installed tool ownership, cleans up manifest-only installs, and uses `claude-mem uninstall --all`.
- Pi delegation preserves conflict overrides and keeps default third-party installs behind explicit `--yes` behavior.
- Installer manifest parsing falls back across available runtimes when a preferred runtime fails.

### Security
- Beads Rust and Beads Viewer bootstrap installers are pinned to immutable upstream refs and use `pipefail` for `curl | bash` pipelines.
- Pre-tool-use hooks block direct reads of `.beads/issues.jsonl` and edits to `.git/hooks/pre-commit`.
- Post-tool-use hooks block truncation markers in `bd` output and Bash modifications to pre-commit hooks.
- Dangerous Bash and env-write hooks block destructive commands and sensitive file writes.

## [2.13.0] - 2024-03

### Added
- Linear backend preview for `tm` task management (hyper-7s5).
- OpenCode routing settings command and plugin (hyper-gau).
- Pi extension support with installer and agent routing (hyper-lum).

### Changed
- `tm` is now the canonical user-facing task-management interface.
- Documentation updated to reflect `tm`-first backend guidance.

## [2.0.0] - 2024-02

### Added
- Multi-host support for Claude Code, OpenCode, Gemini CLI, Kimi CLI, and Codex CLI.
- Skills system with YAML-frontmattered `SKILL.md` files.
- Agents system with 16 specialized subagent prompts.
- Hooks system for automatic, context-aware assistance.
- Codex wrapper sync tool (`scripts/sync-codex-skills.js`).
