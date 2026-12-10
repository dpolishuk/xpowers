# `xpowers` CLI (read-only kernel)

`bin/xpowers` is step 1 of the [CLI kernel design](https://github.com/dpolishuk/xpowers/blob/docs/xpowers-cli-kernel-design/docs/plans/2026-12-09-xpowers-cli-kernel-design.md):
a read-only CLI over the shared harness adapters (`kernel/adapters/*`) and the
capability registry (`kernel/capabilities.yaml`). It never writes files. It runs on
Node 18+ (plain CommonJS, no build step, no Bun needed).

```bash
./bin/xpowers hosts                     # adapters, detected?, install manifest state, target dir
./bin/xpowers caps                      # capability x host matrix (? = unverified binding)
./bin/xpowers caps --host kimi_code     # capability -> binding text for one host
./bin/xpowers bind todo --host codex    # the binding a skill receives on that host
./bin/xpowers doctor                    # PATH tools, capability contract, hooks wiring, Codex drift, manifests
```

Every command accepts `--json` and `--host <id>`. Host ids: `claude`, `opencode`,
`kimi`, `kimi_code`, `codex`, `gemini`, `antigravity`, `pi`, `zcode`. `bind` also
reads `XPOWERS_HOST` when `--host` is not given; without either it lists every host.
`npm install -g` / `npm link` exposes it as `xpowers` next to `tm`.

Exit codes: `0` success, `1` `doctor` found a failure, `2` usage error (unknown
command, host, capability or option).

Example:

```text
$ ./bin/xpowers bind todo --host kimi_code
todo -> use SetTodoList
$ ./bin/xpowers bind dispatch --host gemini
dispatch -> unsupported: No subagent launch. The MCP agents-server (...) exposes agent_* tools that take no arguments and return the agent prompt text (agent.content); they do not start a subagent. Prose fallback: fetch the agent prompt and follow it in the current session.
```

## Capability registry

`kernel/capabilities.yaml` binds each capability (`load-skill`, `ask`, `todo`,
`dispatch`, `schedule`, `task`, `guard`, `bootstrap`, `context`, `memory`) for every
host. Binding kinds: `native`, `cli`, `prose`, `unsupported` (with a `note`, and
`advisory: true` for guards on hosts without hooks) and `unknown`. Cells the design
marks "to verify" are `kind: unknown` with `unverified: true`; proposed bindings that
still need confirmation carry `unverified: true` too. Confirm them with the harness
before changing them.

`tests/xpowers-kernel.test.js` enforces the contract (every capability has a binding
for every adapter) and snapshots `xpowers caps --json` in
`tests/fixtures/xpowers-caps.json`. After an intended registry change, refresh it with
`UPDATE_SNAPSHOTS=1 node --test tests/xpowers-kernel.test.js`.

## Adapters

`xpowers hosts` reports a host as installed from its entry in `~/.xpowers/manifest.json`
(written by `scripts/install.ts`) or, failing that, from the `.xpowers-version` /
`.xpowers-manifest` markers `scripts/install.sh` leaves in the host's target directory
(`installSource` says which). Codex resolves its home like `install.sh`: `~/.codex`,
else an existing `~/.agents`, else `~/.codex`. Kimi Code detection also counts an
existing `KIMI_CODE_HOME`; that only widens what the CLI reports, `scripts/install.ts`
detection is unchanged.

`kernel/adapters/<host>.js` holds each host's descriptor: id, name, `detect()`,
`targetDir()`, copy `sources`, `availableFeatures`, `delivery`, `bootstrap` and which
installers support it. `scripts/install.ts` builds its `HOSTS` table from these
descriptors (`adaptersForInstaller("install.ts")`, so Codex stays `install.sh`-only);
its `postInstall`/`postUninstall` steps stay in `install.ts`.

Not in this step: `sync`/renderers, the hook dispatcher, capability vocabulary in
skills and `xpowers install` (design migration steps 2-6).
