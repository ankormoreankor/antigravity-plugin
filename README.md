# opus-plugin

An OpenCode plugin that delegates a task to Claude Opus 4.6 through the local Antigravity CLI.

## What it does

Two triggers, both reaching the same tool:

- `/opus <task>` runs the task.
- A message starting with `Opus:` runs the task. The prompt hook rewrites the prefix into a tool call before the prompt is admitted, so the model does not have to remember a rule.

The tool is `ask_opus`. Opus works on the project the session is in, not on the directory this plugin is installed from.

The mode comes from the session's agent: Plan mode gets `--mode plan` and Opus only plans, Build mode gets `--mode accept-edits` and Opus acts.

## Install

Registered as a path in the global OpenCode config, so it loads in every project:

```jsonc
// ~/.config/opencode/opencode.jsonc
{
  "plugins": ["/Users/ankormoreankor/work/opus-plugin"]
}
```

The `/opus` command is a global command file:

```
~/.config/opencode/commands/opus.md
```

## Layout

| File | Role |
| --- | --- |
| `index.ts` | The plugin: the `ask_opus` tool and the `Opus:` prompt hook |
| `opus.sh` | The `agy` call: mode mapping, status handling, recursion guards |
| `package.json` | Name and exports, so the folder loads as a local plugin package |

`opus.sh` reads its task from stdin, so nothing has to survive shell quoting.

## Requirements

- `agy` on PATH. It is the Antigravity CLI: `~/.local/bin/agy`.
- `jq`.
- The Antigravity account must have a Claude Opus model available. `agy models` lists them.

## Notes

A plugin cannot be installed as a dependency of a project. The loader takes a path, a published npm or Git package, or a file under `.opencode/plugins/`. It never reads a project's `node_modules` for plugins, and a bare package name in the config triggers an npm install from the registry rather than a local lookup.

Plugins use the host's `effect` and `@opencode/plugin` modules. Shipping your own copies is rejected, so this package declares no dependencies.

Build mode runs Opus with Antigravity's own tools, which do not read the project's `opencode.jsonc`. Permission rules do not apply there.

One delegation runs at a time per project. A second call while one is in flight is refused, and a nested delegation is refused too.

## Development

The server reloads the plugin when `index.ts` changes. Editing `opus.sh` needs a restart, because the script is spawned fresh each time and the plugin process holds no reference to it:

```sh
opencode service restart
```
