# antigravity-plugin

An OpenCode plugin that delegates a task to any model the Antigravity account exposes, through the local Antigravity CLI.

## What it does

Three ways to reach the same delegation, one per model family:

- `/opus <task>`, `/sonnet <task>`, `/gemini <task>`, `/gpt <task>` run the task.
- A message starting with `Opus:`, `Sonnet:`, `Gemini:` or `GPT:` runs the task. The prompt hook rewrites the prefix into a tool call before the prompt is admitted, so the model does not have to remember a rule.
- The model itself can call `ask_opus`, `ask_sonnet`, `ask_gemini`, `ask_gpt`, or `ask_model` with any model id.

The tools are `ask_opus`, `ask_sonnet`, `ask_gemini`, `ask_gpt` and `ask_model`. The model works on the project the session is in, not on the directory this plugin was installed from.

The mode comes from the session's agent: Plan mode gets `--mode plan` and the model only plans, Build mode gets `--mode accept-edits` and the model acts.

## Effort

Antigravity names its models after the model and the thinking effort, so `gemini-3.8-flash-low` is Gemini at low effort and `claude-opus-4-6-thinking` is Claude Opus with thinking on. A delegation without an effort runs at the effort Antigravity picks for that model.

Effort can be named in three places, all reaching the same resolution:

```
Gemini low: review the chart wiring     # in a message
/gemini low review the chart wiring     # as a command
```

The third path is the `effort` argument on the tools, which the model fills in when you ask for a particular effort in plain language.

When the family lists ids with an effort in their name, the matching id is used on its own, because agy refuses an id that names an effort together with an effort flag. When it does not, the plain id carries an `--effort` flag and agy checks whether the model takes it. An effort a model does not have stops the call with the levels it does have.

## Models

The plugin reads the account's model list and keeps it in the plugin storage, refreshing it every half hour. A family takes the newest id it matches, so a new Antigravity version is picked up on its own. A family whose ids all name an effort runs at the highest one it has, which is where Antigravity puts the plain alias as well: `gemini-3.8-flash` resolves to `gemini-3.8-flash-high`.

| Family | Matches | Configured fallback |
| --- | --- | --- |
| opus | `claude-opus*` | `claude-opus-4-6-thinking` |
| sonnet | `claude-sonnet*` | `claude-sonnet-4-6` |
| gemini | `gemini*` | `gemini-3.8-flash` |
| gpt | `gpt-oss*` | `gpt-oss-120b-medium` |

The fallback id is used when the model list cannot be read.

## Install

Registered as a path in the global OpenCode config, so it loads in every project:

```jsonc
// ~/.config/opencode/opencode.jsonc
{
  "plugins": ["/Users/ankormoreankor/work/antigravity-plugin"]
}
```

The slash commands come with the plugin, so there is nothing else to install.

## Layout

| File | Role |
| --- | --- |
| `index.ts` | The plugin: the tools, the prefix hook and the commands |
| `models.ts` | The model families and the rules that turn a family into a model id |
| `agy.sh` | The `agy` call: model, mode, effort, and the model list |
| `test/models.test.ts` | The resolution rules, under `bun test` |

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

## Development

The server reloads the plugin when `index.ts` changes. Editing `agy.sh` needs a restart, because the script is spawned fresh each time and the plugin process holds no reference to it:

```sh
opencode service restart
```

The rules in `models.ts` are covered by tests:

```sh
bun test
```
