# antigravity-plugin

An OpenCode plugin that delegates a task to any model the Antigravity account exposes, through the local Antigravity CLI.

## What it does

Three ways to reach the same delegation, one per model family:

- `/opus <task>`, `/sonnet <task>`, `/neon <task>`, `/carbon <task>`, `/hydrogen <task>`, `/orchestrator <task>` run the task.
- A message starting with `Opus:`, `Sonnet:`, `Neon:`, `Carbon:`, `Hydrogen:` or `Orchestrator:` runs the task. The prompt hook rewrites the prefix into a tool call before the prompt is admitted, so the model does not have to remember a rule.
- The model itself can call `ask_opus`, `ask_sonnet`, `ask_neon`, `ask_carbon`, `ask_hydrogen`, `ask_orchestrator`, or `ask_model` with any model id.

The tools are `ask_opus`, `ask_sonnet`, `ask_neon`, `ask_carbon`, `ask_hydrogen`, `ask_orchestrator` and `ask_model`. The model works on the project the session is in, not on the directory this plugin was installed from.

The mode comes from the session's agent: Plan mode gets `--mode plan` and the model only plans, Build mode gets `--mode accept-edits` and the model acts.

## Context

The delegated model cannot see the conversation, so the task has to carry everything it needs. A task that does not, like `implement`, is completed with the plan of the session: the plugin reads the last message of the plan agent and puts it in front of the task. A thin task in a session without a plan is refused, because the model would only guess what to do.

The progress line says `with plan` when the plan came along. A task that already names its files and its goal is passed on as it is.

## Effort

Antigravity names its models after the model and the thinking effort, so `gemini-4-neon-low` is Gemini 4 Neon at low effort and `claude-opus-5-5-high` is Claude Opus 5.5 at high effort. A delegation without an effort runs at the effort Antigravity picks for that model.

Effort can be named in three places, all reaching the same resolution:

```
Neon low: review the chart wiring        # in a message
/neon low review the chart wiring        # as a command
```

The third path is the `effort` argument on the tools, which the model fills in when you ask for a particular effort in plain language.

When the family lists ids with an effort in their name, the matching id is used on its own, because agy refuses an id that names an effort together with an effort flag. When it does not, the plain id carries an `--effort` flag and agy checks whether the model takes it. An effort a model does not have stops the call with the levels it does have.

## Models

The plugin reads the account's model list and keeps it in the plugin storage, refreshing it every half hour. A family takes the newest id it matches, so a new Antigravity version is picked up on its own. A family whose ids all name an effort runs at the highest one it has, which is where Antigravity puts the plain name as well: the Neon family defaults to `gemini-4-neon-xhigh`.

| Family | Matches | Configured fallback |
| --- | --- | --- |
| opus | `claude-opus*` | `claude-opus-5-5-high` |
| sonnet | `claude-sonnet*` | `claude-sonnet-5-5-high` |
| neon | `gemini-4-neon*` | `gemini-4-neon-high` |
| carbon | `gemini-4-carbon*` | `gemini-4-carbon-high` |
| hydrogen | `gemini-4-hydrogen*` | `gemini-4-hydrogen-high` |
| orchestrator | `gemini-pro-orchestrator` (exact) | `gemini-pro-orchestrator` |

The fallback id is used when the model list cannot be read.

The account no longer lists GPT-OSS, so there is no `/gpt` command and no `ask_gpt` tool. Any id the account exposes is still reachable through `ask_model`.

## Orchestrator

`gemini-pro-orchestrator` is Antigravity's plan-and-execute model. By default a planner writes the plan and Gemini 4 Hydrogen executes it. The planner is chosen by the id: `gemini-pro-orchestrator-neon`, the plain `gemini-pro-orchestrator` (Carbon), or `gemini-pro-orchestrator-argon`. Both roles default to high effort.

Use it for work that spans several files or steps and benefits from a written plan before edits: broad refactors, feature work across a module, an investigation that turns into a sequence of changes. Skip it for a quick question, a single-file edit, or a task whose plan you already have; `/hydrogen` or `/carbon` gets there faster and spends less quota.

From `agy`:

```sh
agy -p "Add rate limiting to the API" --model gemini-pro-orchestrator --mode plan
agy -p "Add rate limiting to the API" --model gemini-pro-orchestrator --mode accept-edits
```

From the plugin, use `/orchestrator <task>`, the `Orchestrator: <task>` prefix, or `ask_model` with one of the planner ids.

## Install

Registered as a path in the global OpenCode config, so it loads in every project:

```jsonc
// ~/.config/opencode/opencode.jsonc
{
  "plugins": ["/absolute/path/to/antigravity-plugin"]
}
```

The slash commands come with the plugin, so there is nothing else to install.

The plugin takes one option, `timeout`, in minutes. It bounds a delegation, so a run that hangs is stopped instead of waiting forever:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/antigravity-plugin",
      "options": { "timeout": 30 }
    }
  ]
}
```

Without it a delegation runs for 30 minutes.

## Layout

| File | Role |
| --- | --- |
| `index.ts` | The plugin: the tools, the prefix hook and the commands |
| `models.ts` | The model families and the rules that turn a family into a model id |
| `context.ts` | The rules that tell a thin task from a task that stands on its own |
| `agy.sh` | The `agy` call: model, mode, effort, timeout, and the model list |
| `test/models.test.ts` | The resolution rules, under `bun test` |
| `test/context.test.ts` | The task rules, under `bun test` |

`agy.sh` reads its task from stdin, so nothing has to survive shell quoting.

## Requirements

- `agy` on PATH. It is the Antigravity CLI: `~/.local/bin/agy`.
- `jq`.
- An Antigravity account with the models you want to reach. `agy models` lists them.

## Notes

A plugin cannot be installed as a dependency of a project. The loader takes a path, a published npm or Git package, or a file under `.opencode/plugins/`. It never reads a project's `node_modules` for plugins, and a bare package name in the config triggers an npm install from the registry rather than a local lookup.

Plugins use the host's `effect` and `@opencode/plugin` modules. Shipping your own copies is rejected, so this package declares no dependencies.

Build mode runs the model with Antigravity's own tools, which do not read the project's `opencode.jsonc`. Permission rules do not apply there.

One delegation runs at a time per project. A second call while one is in flight is refused, and a nested delegation is refused too.

A delegation is bounded by the timeout. `agy` stops the turn itself and answers with what it has, and a run that ignores that is stopped by the plugin. Either way the whole process group is killed, so `agy` does not outlive the call and keeps writing to the project. The script removes the lock when it goes.

## Development

The server reloads the plugin when `index.ts` changes. `agy.sh` is spawned fresh on every call, so an edit to it takes effect on the next delegation:

```sh
bun test
```

The rules in `models.ts` and `context.ts` are covered by tests.
