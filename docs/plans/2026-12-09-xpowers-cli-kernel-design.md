# XPowers CLI Kernel Design

Date: 2026-12-09
Status: Proposal (design only, no implementation in this PR)
Baseline: `main` at `e20664b` (v2.15.0)

## Summary

XPowers ships one set of skills, agents, commands and hooks to nine harnesses.
Today every harness gets its own adapter written in a different place and a
different language: a Bash installer, a Bun/TS installer, a Node wrapper
generator, hand-ported skill copies, a TOML hook writer, TypeScript plugins and
Python/JS MCP servers. Skills themselves are written in Claude Code vocabulary
(`Skill tool`, `TodoWrite`, `AskUserQuestion`, `Task()`, `ScheduleWakeup`,
`~/.claude/...`) and other harnesses are patched with `<codex_compat>` /
`<kimi_compat>` blocks that translate those words.

This document proposes an `xpowers` CLI that acts as a **kernel**: one core
that owns the canonical content and a **capability interface**, plus one
**harness adapter (driver)** per host. Skills stop naming harness tools and
instead name **capabilities** (`ask`, `todo`, `dispatch`, `task`, ...). The
kernel injects the right binding for each harness. It does this through
install-time rendering for hosts that copy files and through session or context
injection for hosts that read the repo in place. Capabilities the CLI can
execute itself, such as `tm`, guards and skill lookup, run at runtime as
`xpowers <command>`.

## 1. Problem: per-harness duplication today

### 1.1 Harnesses actually supported

Found in `scripts/install.sh` (`AGENT_ORDER=(claude opencode kimi_code kimi codex gemini antigravity pi zcode)`)
and `scripts/install.ts` (`HOSTS`):

| Host id | Harness | Repo dir | How XPowers gets in today |
|---|---|---|---|
| `claude` | Claude Code | `.claude-plugin/` | Plugin manifest. Reads `skills/`, `agents/`, `commands/` in place. Hooks via `hooks/hooks.json` with `${CLAUDE_PLUGIN_ROOT}`. |
| `opencode` | OpenCode | `.opencode/`, `packages/opencode-plugin/` | 25 curated `xpowers-*` skill copies (plus `beads-triage`) in `.opencode/skills/`. 13 TS plugins in `.opencode/plugins/`, including `xpowers-safety.ts`, a TS re-implementation of the Python guards. Agent and command wrappers. |
| `kimi` | Kimi CLI (legacy) | `.kimi/` | `xpowers.yaml` and YAML agents. `.kimi/skills/` also hosts the generated `codex-*` wrappers. |
| `kimi_code` | Kimi Code CLI | `.kimi-code/` | 21 hand-ported skill copies with a `<kimi_compat>` block (added in #60, no generator). Hooks are written into `~/.kimi-code/config.toml` by `scripts/install-kimi-code-hooks.sh`. |
| `codex` | Codex CLI | `.codex/`, `.agents/skills -> ../.kimi/skills` | `scripts/sync-codex-skills.js` (657 lines) generates `codex-skill-*`, `codex-agent-*` and `codex-command-*` wrappers with `<codex_compat>`. CI runs it with `--check`. Only in `install.sh`; `install.ts` has no `codex` host. |
| `gemini` | Gemini CLI | `.gemini-extension/` | Symlink `skills -> ../skills`, plus `GEMINI.md`. MCP servers `skills-server.js`, `agents-server.js`, `bd-server.js` and `tm-server.js` expose skills and tasks as tools. |
| `antigravity` | Antigravity CLI (`agy`) | reuses `.gemini-extension/` | `agy plugin import .gemini-extension`. State lives in `~/.xpowers/hosts/antigravity`. |
| `pi` | Pi Agent | `.pi/` | TS extension `.pi/extensions/xpowers/`, built with Bun. `hooks-pipeline.ts` replays `hooks/hooks.json`, mapping Pi tool names to Claude names. The installer appends a delimited section to `AGENTS.md`. |
| `zcode` | ZCode | none, installer only | Transactional copy of `skills/`, `commands/` and the `codex-agent-*` wrappers into `~/.zcode`. |

Not a host: `.factory/settings.json` (Factory/Droid) only enables a plugin.
Neither installer knows about it (see open questions).

### 1.2 Where the duplication lives

1. **Two installers, nine adapters each.** `scripts/install.sh` (2885 lines)
   has `install_*`, `validate_*`, `uninstall_*` and `status_*` functions per
   host. `scripts/install.ts` (1612 lines) has a `HOSTS: HostConfig[]` table
   with `detect`, `targetDir`, `sources` and `postInstall`. Their host lists
   already differ: Codex is only in Bash. Each new host (#59 Antigravity, #60
   Kimi Code, #63 ZCode) touched both.
2. **Three skill translation strategies.**
   - Codex: generated wrappers with an injected `<codex_compat>` block
     (`CODEX_COMPAT_INJECTED` in `scripts/sync-codex-skills.js`).
   - Kimi Code: a hand-maintained copy with `<kimi_compat>` and inline edits
     such as `TodoWrite → SetTodoList` and `xpowers:writing-plans → /skill:writing-plans`.
     `diff skills/executing-plans/SKILL.md .kimi-code/skills/executing-plans/SKILL.md`
     shows 127 diff lines, and those edits drift silently.
   - OpenCode: renamed `xpowers-*` copies in `.opencode/skills/`.
   - Gemini, Antigravity, ZCode and Claude: raw canonical text, with no translation at all.
3. **Harness vocabulary inside canonical skills.** Mentions counted with `rg`
   across `skills/*/SKILL.md`:
   - `execute-ralph-cc`: 58
   - `using-hyper`: 22, all `Skill tool` / `TodoWrite`
   - `dispatching-parallel-agents`: 22
   - `executing-plans`: 11
   - `brainstorming`: 8 (`AskUserQuestion`)
   - `building-hooks` and `skills-auto-activation` hard-code `~/.claude/...` paths.
   - Task tracking text still says `bd` in 16 skills, even though the repo is tm-first (`docs/README.md`).
4. **Four hook runtimes for one policy.**
   - Claude: `hooks/hooks.json`.
   - Kimi Code: a TOML copy of a subset, written by `install-kimi-code-hooks.sh`.
   - Pi: `hooks-pipeline.ts` replays `hooks.json` with a tool-name map.
   - OpenCode: `xpowers-safety.ts` re-implements the policy in TypeScript, and
     the rules differ. For example, it blocks any `rm -rf` substring while
     `block-dangerous-bash.py` has its own rules.
5. **Three task-tool surfaces for one tracker.** `scripts/tm` (CLI with `bd|br|tk|linear`
   backends via `scripts/tm-backends.sh`), Gemini `tm-server.js`/`bd-server.js`
   (MCP), Pi `tm-tools.ts` / `tm-cli-wrapper.ts` (extension tools).
6. **Session bootstrap only on hosts with hooks.** `hooks/session-start.sh`
   injects `using-hyper` as `additionalContext` for Claude. Gemini relies on
   `GEMINI.md`, Pi and Kimi on `AGENTS.md`, and Codex and ZCode get nothing.

### 1.3 Existing kernel-like pieces to build on

These are not new ideas. The repo already has them in isolated places:

- `tm` is already a kernel for one capability: a stable CLI with backend drivers
  (`bd`, `br`, `tk`, `linear`) selected per project. This design applies the
  same pattern to harnesses.
- `install.ts` `HostConfig` is already a declarative adapter descriptor.
- `sync-codex-skills.js` is already a renderer with `--check` drift detection
  in CI, and `tests/codex-skill-sync.test.js` covers it.
- Pi `hooks-pipeline.ts` already normalizes a foreign hook event into the
  Claude hook payload (`tool_name`) and runs the canonical hook scripts.
- Gemini `skills-server.js` already performs runtime skill lookup.
- PR #29 "Stateless Orchestrator Architecture" and PR #24 "Pi shared
  orchestration core" moved orchestration logic out of host code. No branch or
  PR introduces an `xpowers` binary. `package.json` `bin` only has `tm`.

## 2. Goals and non-goals

Goals
- One `xpowers` CLI plus library that owns host detection, install, uninstall,
  status, rendering, hook dispatch and capability bindings for every host.
- Canonical skills that contain no harness tool names, paths or hook APIs. They
  use capability names, and the kernel binds those names per host.
- Adding a host means adding one adapter file, a capability table and fixtures.
  It should not mean touching two installers, a generator and N skill copies.
- One guard policy, executed identically on every host that can run hooks.
- Existing installs (manifest `~/.xpowers/manifest.json`, `.xpowers-manifest`,
  plugin marketplace installs) keep working through every migration step.

Non-goals
- Replacing harness-native tools. The kernel cannot call `AskUserQuestion` or
  `Task` on the model's behalf. For those capabilities it only supplies the
  binding text, the fallback and verification hints.
- Changing `tm` semantics or its backends. `tm` stays the task interface, and
  the kernel only routes to it.
- Rewriting skill content or workflows. Only harness vocabulary moves.
- Supporting harnesses that are not listed above in the first iteration.

## 3. Kernel model

### 3.1 Two kinds of capability

The key split, because a CLI cannot reach inside an agent's tool loop:

- **Executable capabilities.** The kernel does the work when called as
  `xpowers <cmd>` through the host's shell tool or from a hook. Examples:
  `task` (tm), `skill` (lookup), `guard` (hook policy), `context` (meter),
  `memory`, `doctor`.
- **Native capabilities.** Only the model can perform them, using a
  harness tool. Examples: `ask` (structured question), `todo` (checklist),
  `dispatch` (subagent), `load-skill`, `schedule` (wake-up loop). The kernel
  provides a **binding** for each: which native tool to use on this host, or
  a prose fallback, plus how verification should look.

### 3.2 Capability registry (proposal)

A single data file, `kernel/capabilities.yaml`, lists every capability. Each
adapter declares a binding per capability.

| Capability | Kind | claude | opencode | kimi (legacy) | kimi_code | codex | gemini / antigravity | pi | zcode |
|---|---|---|---|---|---|---|---|---|---|
| `load-skill` | native | `Skill` tool, `xpowers:<name>` | skill tool `skills_xpowers_<name>` | `/skill:<name>` | `/skill:<name>` | read `SKILL.md` from disk | MCP `skills-server` tool | extension skill loader | native skills |
| `ask` | native | `AskUserQuestion` | question runtime (`opencode-question-runtime.ts`) | to verify | prose blocks | prose `Question:/Options:/Priority:` | prose | Pi brainstorm TUI tool | prose |
| `todo` | native | `TodoWrite` | todo tool | `SetTodoList` | `SetTodoList` | checklist in reply | checklist in reply | to verify | to verify |
| `dispatch` | native | `Task()` / agents | OpenCode agents | `Task` (subagents in `xpowers.yaml`) | `Agent` (`run_in_background`) | `spawn_agent` (+ `multi_tool_use.parallel`) | unsupported (MCP `agents-server` only returns agent prompt text; prose fallback: fetch the agent prompt and follow it in the current session; see below) | `subagent` tool (pi-subagents) | unsupported (no native agents without a ZCode plugin; see below) |
| `schedule` | native | `ScheduleWakeup` (execute-ralph-cc) | unsupported → `execute-ralph` | to verify | unsupported | unsupported | unsupported | Ralph dashboard loop | unsupported |
| `task` | exec | `tm` | `tm` | `tm` | `tm` | `tm` | MCP `tm-server` or `tm` | `tm-tools.ts` or `tm` | `tm` |
| `guard` | exec | hooks.json | plugin → kernel | to verify | config.toml hooks | none (advisory) | none (advisory) | hooks-pipeline | none (advisory) |
| `bootstrap` | exec | SessionStart hook | plugin | to verify | `AGENTS.md` | rendered preamble | `GEMINI.md` | `AGENTS.md` section | rendered preamble |
| `context` | exec | statusline/hook (PR #74) | `xpowers-context-gauge.ts` | to verify | unsupported | unsupported | unsupported | to verify | unsupported |
| `memory` | exec | memsearch hooks | `cass-memory.ts` | to verify | unsupported | unsupported | claude-mem | memsearch | unsupported |

Cells marked "to verify" must be confirmed against the harness before
implementation. The table is the contract that tests enforce (section 8).

Legacy Kimi (`kimi`) is its own `HostId` with its own installer config: it
copies `.kimi/skills` and `.kimi/agents` and adds `xpowers.yaml` and
`xpowers-system.md` (`scripts/install.ts` `HOSTS`). Its column is filled only
from repo evidence: `/skill:<name>` (`.kimi/INSTALL.md`), `SetTodoList` and
`Task` (`.kimi/xpowers.yaml` tools, `.kimi/xpowers-system.md`), and `tm`
(`.kimi/xpowers-system.md` is tm-first). It does not reuse `kimi_code`
bindings. One caveat: the plain skills in `.kimi/skills` carry a
`<codex_compat>` block and Codex inline edits. For example,
`.kimi/skills/using-hyper/SKILL.md` tells the reader to read `SKILL.md` from
disk, not to use `/skill:`. So legacy Kimi currently receives Codex-oriented
text, and its renderer has to resolve that (see section 7).

ZCode `dispatch`: both installers copy the `codex-agent-*` wrappers into
`~/.zcode/skills`. These wrappers are skills that contain an agent's prompt
text, and loading one does not launch a subagent. README.md says native agents
and hooks "require a ZCode plugin and are not installed here". The binding is
therefore `unsupported`. Whether a wrapper can serve as a prose fallback
(following the agent prompt in the current session) is to verify.

Gemini / Antigravity `dispatch`: `.gemini-extension/mcp/agents-server.js` is an
agent lookup, not a way to launch subagents. Its `agent_*` tools take no
arguments (`inputSchema` has empty `properties` and `required`), and
`handleToolsCall()` returns the agent file text (`agent.content`) without
starting an agent or running a task. Antigravity imports the same
`.gemini-extension/`, so it is affected too. Treating this as native dispatch
would make orchestration skills load an agent prompt into the current session
instead of delegating the work, which loses the context isolation that
workflows such as `execute-ralph` rely on. The binding is therefore
`unsupported` until a real dispatch mechanism is verified. The prose fallback
is to fetch the agent prompt and follow it in the current session. This matches
the implementation in PR #77 (`kernel/capabilities.yaml`).

### 3.3 Adapter interface (proposal, TypeScript)

```ts
type HostId = "claude" | "opencode" | "kimi" | "kimi_code" | "codex"
            | "gemini" | "antigravity" | "pi" | "zcode"

type Binding =
  | { kind: "native"; tool: string; usage: string; verify?: string }
  | { kind: "cli"; command: string }            // e.g. "tm ready"
  | { kind: "prose"; instructions: string; verify?: string }
  | { kind: "unsupported"; fallback?: Capability; note: string }

interface HarnessAdapter {
  id: HostId
  displayName: string
  detect(): { installed: boolean; home?: string; version?: string }
  paths(scope: "user" | "project"): { home: string; skills: string; agents?: string;
                                      commands?: string; hookConfig?: string }
  bindings: Record<Capability, Binding>
  delivery: "in-place" | "copy" | "plugin-import"   // how content reaches the host
  bootstrap: "session-hook" | "context-file" | "preamble" | "none"
  render(item: SkillDoc | AgentDoc | CommandDoc, ctx: RenderCtx): RenderedFile[]
  hooks?: {
    install(events: HookEvent[], plan: InstallPlan): void
    normalize(raw: unknown): NormalizedHookEvent     // host payload → kernel event
    respond(result: GuardResult): { stdout: string; exitCode: number }
  }
  postInstall?(plan: InstallPlan): Promise<void>     // e.g. Pi bun build, agy import
  uninstall(manifest: ManifestEntry): Promise<void>
}
```

The fields map one-to-one onto what exists today: `detect`, `targetDir` and
`postInstall` come from `install.ts` `HostConfig`; `render` from
`createWrapperContent` in `sync-codex-skills.js`; `hooks.normalize` from
`hooks-pipeline.ts`; `respond` from the `hookSpecificOutput` JSON that
`session-start.sh` builds.

### 3.4 Architecture

```mermaid
flowchart TB
  subgraph Canonical["Canonical content (repo root)"]
    S["skills/*/SKILL.md<br/>(capability vocabulary)"]
    A["agents/*.md"]
    C["commands/*.md"]
    H["hooks/ guard scripts<br/>hooks.json event table"]
    CAP["kernel/capabilities.yaml"]
  end

  subgraph Kernel["xpowers kernel (CLI + library)"]
    REG["Capability registry<br/>+ binding resolver"]
    REN["Renderer<br/>(sync / --check)"]
    INS["Installer + manifest<br/>~/.xpowers/manifest.json"]
    HD["Hook dispatcher<br/>normalize → guard → respond"]
    EXE["Executable caps<br/>task→tm · skill · context · memory · doctor"]
  end

  subgraph Adapters["Harness adapters (drivers)"]
    AC[claude]
    AO[opencode]
    AK[kimi / kimi_code]
    AX[codex]
    AG[gemini / antigravity]
    AP[pi]
    AZ[zcode]
  end

  TM["tm → bd | br | tk | linear"]

  S & A & C --> REN
  CAP --> REG
  REG --> REN
  H --> HD
  REN --> Adapters
  INS --> Adapters
  Adapters -- "hook events" --> HD
  Adapters -- "shell: xpowers …" --> EXE
  EXE --> TM

  AC --> CC[(Claude Code)]
  AO --> OC[(OpenCode)]
  AK --> KC[(Kimi CLI / Kimi Code)]
  AX --> CX[(Codex)]
  AG --> GM[(Gemini CLI / agy)]
  AP --> PI[(Pi)]
  AZ --> ZC[(ZCode)]
```

## 4. CLI command surface (proposal)

Everything also accepts `--json`, and anything that writes accepts `--dry-run`.

```bash
# Discovery
xpowers hosts                       # adapters, detected?, installed version, scope
xpowers caps --host kimi_code       # capability → binding table for one host
xpowers bind ask --host codex       # print the binding text a skill will receive
xpowers doctor                      # PATH (tm, br, node, bun), drift, stale manifests, hook wiring

# Lifecycle (wraps install.ts first, then replaces it)
xpowers install --hosts claude,opencode --features tm-cli,memsearch
xpowers status
xpowers uninstall --hosts zcode

# Rendering (subsumes scripts/sync-codex-skills.js)
xpowers sync                        # render all copy/plugin-import hosts
xpowers sync --host codex --check   # CI drift check, same contract as today

# Runtime: executable capabilities, called by skills, hooks or plugins
xpowers skill list                  # name + description, host-agnostic
xpowers skill show brainstorming    # canonical text with this host's preamble
xpowers task ready                  # thin passthrough to tm (tm stays a bin)
xpowers hook pre-tool-use --host kimi_code < payload.json
xpowers context                     # PR #74 meter as a capability (optional)
```

Example of a skill step before and after:

```markdown
<!-- today: skills/executing-plans/SKILL.md -->
| **Track Substeps** | TodoWrite for each implementation step | ...

<!-- proposed canonical -->
| **Track Substeps** | Track each implementation step with the **todo** capability | ...
```

Rendered for Kimi Code, the step reads "...with `SetTodoList`". Rendered for
Codex, it reads "...as a checklist section in your reply", and the Codex
preamble carries the verify hint. Claude keeps reading the canonical file, and
its bootstrap tells it that **todo** means `TodoWrite`.

## 5. Injecting the kernel into skills: approaches

### A. Install-time render (templating)

`xpowers sync` reads canonical skills, resolves capability tokens per host and
writes host copies (generalizes `sync-codex-skills.js` and replaces hand-ported
`.kimi-code/skills`).

- Pros:
  - Zero runtime cost and no dependency on PATH or a bash tool.
  - Deterministic and diffable, so `--check` in CI catches drift.
  - Works for hosts with no hooks at all (Codex, ZCode).
- Cons:
  - N copies to ship.
  - Users must re-run sync or install after an update.
  - Does not help hosts that read the repo in place: Claude plugin, Gemini
    symlink, Antigravity import.

### B. Runtime lookup (`xpowers <cap>` from inside skills)

Skills say "run `xpowers bind todo`" or "run `xpowers skill show X`", and the CLI
resolves the host at runtime.

- Pros:
  - One copy of everything.
  - Always current.
  - Natural for executable capabilities (`tm` already works this way).
- Cons:
  - An extra tool call and extra tokens for every native capability.
  - Needs a shell tool and `xpowers` on PATH inside the agent.
  - Runtime host detection is fragile. Env vars per host are unverified, and
    subagents may inherit a different environment.
  - It is pointless for native capabilities, because the model still has to
    call the native tool afterwards.

### C. Session/context injection (bootstrap)

At session start the kernel emits a short **capability glossary** for the
current host ("todo → `SetTodoList`; ask → ...") and skills use neutral words.
This generalizes `hooks/session-start.sh`, which already injects `using-hyper`
for Claude.

- Pros:
  - One copy of the skills.
  - A single short injection per session.
  - No per-skill rendering.
- Cons:
  - Only some hosts have a session hook (Claude, OpenCode plugin, Pi extension).
    Others need a context file (`GEMINI.md`, `AGENTS.md`), and Codex and ZCode
    have neither.
  - The glossary can be lost after compaction. Claude's matcher already
    re-runs on `compact`, but other hosts may not.
  - Subagents may not receive it.

### Recommendation: hybrid, "bind by delivery mode, execute via CLI"

1. Canonical skills use **capability vocabulary**: bold capability names in
   prose, optionally with an HTML comment marker (`<!-- xp:cap todo -->`) for
   the renderer. They must read naturally when opened raw on GitHub or by
   Claude.
2. Each adapter declares `delivery`:
   - **copy** hosts (Codex, Kimi Code, Kimi, ZCode, OpenCode) get approach A.
     `xpowers sync` renders inline bindings and a generated
     `<xpowers_host>` preamble, which replaces `<codex_compat>` and `<kimi_compat>`.
   - **in-place / plugin-import** hosts (Claude plugin, Gemini, Antigravity) get
     approach C. The glossary goes into the SessionStart output (Claude) or a
     generated section of `GEMINI.md`. Pi gets C through its `AGENTS.md`
     section and extension.
3. **Executable capabilities** always use approach B (`xpowers task|skill|hook|context`).
   `tm` keeps working unchanged.

This keeps the cost at zero tokens wherever possible, reuses the generator, CI
check and SessionStart mechanisms the repo already trusts, and needs only one
policy file (`capabilities.yaml`) to stay correct.

## 6. Capability detection and fallbacks

- **Install time.** Each adapter's `detect()` is the current logic, moved and
  not rewritten: `~/.claude`, `~/.kimi-code` or `commandExists("kimi")`,
  `commandExists("agy")`, `commandExists("pi")`, `~/.zcode`, and so on.
- **Runtime host identity** is not guessed. The rendered or injected text
  passes it explicitly: `xpowers --host codex ...`, or `XPOWERS_HOST` set by the
  hook, plugin or extension that invokes the kernel. Env sniffing is only a
  fallback, and it is flagged by `xpowers doctor`.
- **Fallback chain per binding.** The order is `native` → `cli` → `prose` →
  `unsupported` with a named fallback capability. For example, `schedule` on
  a non-Claude host falls back to the `execute-ralph` loop instead of
  `execute-ralph-cc`. Skills that hard-require a capability declare it in
  frontmatter (`requires: [schedule]`, proposal), and `xpowers sync` either
  skips the skill for that host or rewrites the step to the fallback. This
  formalizes the existing "Claude-specific hooks and slash commands are not
  available; skip those steps" line.
- **Guards on hosts without hooks** (Codex, Gemini, ZCode) are reported as
  `advisory` by `xpowers caps` and `doctor`, so users know the safety net is
  not enforced there.

## 7. Migration path (each step shippable, nothing breaks)

1. **Read-only kernel.**
   - Add `bin/xpowers` (new `bin` entry next to `tm`) with `hosts`, `caps`, `bind`
     and `doctor`.
   - Extract adapter descriptors from `install.ts` `HOSTS` into `kernel/adapters/*`
     without changing behavior. `install.ts` imports them.
2. **Renderer parity.**
   - `xpowers sync --host codex` must reproduce today's `.kimi/skills/codex-*`
     byte for byte.
   - `scripts/sync-codex-skills.js` becomes a shim, and the CI command stays
     the same.
3. **Kimi Code generated.**
   - Add the `kimi_code` renderer. Review one diff that turns the hand port
     into generated output.
   - `.kimi-code/skills` becomes a generated artifact with `--check`.
4. **Capability vocabulary in canonical skills,** one PR per skill cluster:
   - **Prerequisite: binding delivery for every host.** A skill is converted
     only after each host that receives it has a renderer (copy hosts) or a
     glossary (in-place hosts) that binds the capability names. Steps 2–3 cover
     only Codex and Kimi Code. Before `using-hyper` is converted, the rest must
     be in place:
     - ZCode: both installers copy canonical `skills/` directly
       (`scripts/install.ts`, `scripts/install.sh` `install_zcode`). It needs a
       ZCode renderer with a generated `<xpowers_host>` preamble.
     - Legacy Kimi: copies `.kimi/skills`, which today mixes plain skills that
       carry `<codex_compat>` blocks with the Codex wrappers. It needs its own
       renderer output, separate from the Codex one.
     - OpenCode: ships the `.opencode/skills/xpowers-*` copies, which are
       maintained by hand. It needs a renderer before those copies follow the
       converted canonical skills.
     - In-place hosts (Claude, Gemini, Antigravity, Pi): need the capability
       glossary in the SessionStart output, `GEMINI.md` or the Pi `AGENTS.md`
       section.
   - `using-hyper` first, because it is the bootstrap.
   - Then `brainstorming`, `executing-plans`, `dispatching-parallel-agents` and
     `execute-ralph*`.
   - Claude output must stay semantically identical, so the Claude glossary
     maps every capability back to today's tool names.
5. **Hook dispatcher.**
   - `xpowers hook <event>` normalizes payloads and runs `hooks/` scripts.
   - Kimi Code `config.toml` entries, Pi `hooks-pipeline.ts` and OpenCode
     `xpowers-safety.ts` call it through the in-process library for
     OpenCode and Pi, to avoid spawning a process per tool call.
   - Parity tests prove that the OpenCode verdicts now match the Python guards.
6. **Installer convergence.**
   - `install.sh` remains the `curl | bash` bootstrap and delegates to
     `xpowers install` once Node or Bun is available.
   - Bash host functions are deleted only after the parity tests pass.
   - The manifest schema gets an additive `kernelVersion` field, and old
     manifests still uninstall.

Rollback at any step is reverting that PR, because generated outputs and
manifests stay compatible. From step 3 on, that covers only the repository.
Users may already have rendered skills copied into their home directories (for
example `~/.kimi-code/skills`, or `~/.zcode/skills` once ZCode has a renderer).
After a revert, re-run the installer from the reverted checkout for each
affected host (`scripts/install.sh --hosts <host>` or
`bun scripts/install.ts --hosts <host>`; `install.ts` is not executable), or
use `xpowers install` once it replaces them. For most hosts the installers
overwrite the files they own, as recorded in the manifest
(`~/.xpowers/manifest.json`, or `.xpowers-manifest` for ZCode), so the
installed copies go back to the reverted version.

There is one exception: the Kimi Code skills-only fallback, used when the Kimi
plugin cannot be installed or registered. Both installers copy each owned
skill directory over the existing one without removing it first
(`scripts/install.sh` `copy_item`, `scripts/install.ts` `copyDir`). With
`install.sh` (the default copy mode), `cp -R` puts the reverted copy inside the
existing directory (`~/.kimi-code/skills/<skill>/<skill>/`) and leaves the
newer `SKILL.md` in place. With `install.ts`, Node's `cp` merges the
directories: same-named files are overwritten, but files that exist only in
the newer install stay. For this fallback, remove the XPowers-owned skill
directories listed in the manifest before re-running the installer, unless the
installer is changed to replace owned directories first.

## 8. Testing strategy

Extends the existing `node --test tests/*.test.js` and `bun test` suites:

- **Capability matrix contract.** Every capability in `capabilities.yaml` has
  a binding (possibly `unsupported` with a fallback) for every adapter.
  `xpowers caps --json` is snapshot-tested.
- **Vocabulary lint.** Canonical `skills/*/SKILL.md` must not contain
  `TodoWrite`, `AskUserQuestion`, `Task(`, `SetTodoList`, `spawn_agent`,
  `ScheduleWakeup` or `~/.claude`. The exceptions are quoted host-specific
  examples, which must be inside a marked block. This works in the style of
  `tests/tm-first-command-guardrails.test.js`.
- **Golden renders.**
  - Per-adapter fixtures for 2-3 representative skills.
  - `xpowers sync --check` runs in CI for every copy host. This generalizes
    `tests/codex-skill-sync.test.js` and `codex-sync-hardening.test.js`.
- **Hook normalization fixtures.** A recorded payload per host goes through
  `normalize` → guard → `respond`, and the verdict must equal the Claude
  verdict for the same command. This reuses the cases from
  `tests/hooks-safety.test.js` and `tests/pi-hooks-pipeline.test.ts`.
- **Installer parity.** The baseline is the installed result, not a dry-run
  plan. Neither existing installer can emit a file-level plan: `install.sh`
  has no `--json` option and rejects it as unknown, and `install.ts --dry-run`
  returns only host IDs (`{ ok, dryRun, action, hosts }`). For each host, the
  test runs the existing installer that supports that host and
  `xpowers install` into separate temporary `HOME` directories with third-party
  features skipped. `install.ts` has no `codex` host, so the Codex baseline
  comes from `install.sh`. Where both installers support a host, each one is a
  baseline. The test then compares the resulting file trees (paths, file
  types including symlinks, and contents) and the manifest entries. It compares
  only the per-host `files` lists in the manifest. It leaves out `installedAt`,
  which is a timestamp written on every run, and `targetDir`, an absolute path
  that differs between the temporary `HOME` directories. This extends
  `tests/install-script.test.js`, `zcode-host.test.js`,
  `antigravity-installer.test.js` and `kimi-code-plugin.test.js`.
- **Optional live smoke.** A manual or nightly script runs one skill step per
  installed harness, for example "ask the **todo** capability to list 2 items",
  and greps the transcript for the bound tool.

## 9. Interaction with open work

- **PR #74** (`feat/large-inputs-skill`, unmerged) adds
  `hooks/post-tool-use/05-context-meter.js`, `scripts/xpowers-statusline.sh`
  and extends the OpenCode `xpowers-context-gauge.ts` plugin. It is a natural first consumer of the `context`
  capability and of `xpowers hook`. Its meter is still Claude- and
  OpenCode-only, which the capability table makes explicit. This design does
  not depend on #74.
- **`tm`** stays a standalone bin. `xpowers task` is a passthrough, so nothing
  that calls `tm` today changes.

## 10. Open questions for review

1. **Runtime.** Should the kernel be Node (hooks, `sync-codex-skills.js` and
   tests already use it) or Bun/TS (`install.ts` and Pi already need Bun)? The
   proposal is TS source compiled to a Node-runnable `bin/xpowers`, so hooks do
   not need Bun.
2. **Capability notation.** Should skills use bold prose names only, or prose
   plus `<!-- xp:cap … -->` markers, or a stricter tag? This trades raw
   readability against renderer precision.
3. **Claude as reference dialect.** Should Claude keep reading canonical files
   in place and get bindings via SessionStart (recommended), or get rendered
   copies like everyone else, which would make the plugin reference a
   generated dir?
4. **`tm` vs `xpowers task`.** Should `xpowers task` stay a passthrough, or
   should `tm` eventually become an alias of `xpowers task`?
5. **Hosts.**
   - Should legacy Kimi CLI (`.kimi/`) remain a first-class adapter, or move
     to a compatibility mode?
   - Should Factory/Droid (`.factory/`) get an adapter?
6. **Guards on hook-less hosts.** Is "advisory" acceptable for Codex, Gemini
   and ZCode, or should the kernel offer a wrapper (for example a `tm`-style
   shell shim) where possible?
7. **Per-host bindings marked "to verify".** Examples are OpenCode and Pi
   `todo`, and runtime env vars. Someone with each harness installed needs to
   confirm them.
8. **Rollout order.** Is renderer parity (steps 2–3) the right first
   implementation PR, or should the hook dispatcher come first, because it
   removes the OpenCode policy divergence sooner?
