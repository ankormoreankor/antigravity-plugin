import { spawn } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Plugin } from "@opencode/plugin"
import {
  EFFORTS,
  FAMILIES,
  effortOf,
  isEffort,
  matchPrefix,
  parseModels,
  resolveEffort,
  resolveFamily,
  splitEffort,
  type Effort,
  type Family,
  type ModelInfo,
} from "./models"

type Mode = "plan" | "build"

// This plugin lives outside the projects it serves, so it finds its own
// script rather than looking for it in the project directory.
const script = join(dirname(fileURLToPath(import.meta.url)), "agy.sh")

// Reading the model list costs a call to agy, which asks the account and
// takes a couple of seconds. The list is kept in the plugin storage and
// refreshed on a timer, so a session never waits for it twice in a row.
const CACHE_TTL = 60 * 60 * 1000
const REFRESH_INTERVAL = 30 * 60 * 1000
const LIST_TIMEOUT = 20_000

// The models the account exposes. Empty until the first read succeeds, in
// which case each family falls back to its configured id.
let models: ModelInfo[] = []

// Runs agy.sh, which owns the agy flags, the mode mapping and the error
// handling. The task goes over stdin so nothing is quoted twice.
function ask(
  model: string,
  effort: Effort | undefined,
  task: string,
  mode: Mode,
  cwd: string,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = ["--model", model, "--mode", mode]
    if (effort) args.push("--effort", effort)

    const child = spawn(script, args, { cwd, signal })
    let stdout = ""
    let stderr = ""

    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => (stdout += chunk))
    child.stderr.on("data", (chunk: string) => (stderr += chunk))

    // The script reads its task from stdin. Ignore a broken pipe: the exit
    // code and stderr carry the real failure.
    child.stdin.on("error", () => {})
    child.on("error", reject)
    child.on("close", (code) => {
      if (code === 0) resolve(stdout.trimEnd())
      else reject(new Error(stderr.trim() || `agy.sh exited with ${code}`))
    })

    child.stdin.end(task)
  })
}

// Reads the model list from the account. An unreadable list is not fatal:
// the families fall back to their configured ids.
function listModels(): Promise<ModelInfo[] | undefined> {
  return new Promise((resolve) => {
    const child = spawn(script, ["--list"])
    let stdout = ""

    const timer = setTimeout(() => child.kill("SIGKILL"), LIST_TIMEOUT)

    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => (stdout += chunk))
    child.stderr.on("data", () => {})
    child.stdin.on("error", () => {})
    child.stdin.end()

    child.on("error", () => {
      clearTimeout(timer)
      resolve(undefined)
    })
    child.on("close", () => {
      clearTimeout(timer)
      const parsed = parseModels(stdout)
      resolve(parsed.length > 0 ? parsed : undefined)
    })
  })
}

function sameModels(a: ModelInfo[], b: ModelInfo[]): boolean {
  return a.length === b.length && a.every((model, index) => model.id === b[index]?.id)
}

// The effort levels a family offers. A family whose ids carry an effort
// suffix lists exactly those; for the others agy decides.
function effortOptions(family: Family): string[] {
  const resolved = resolveFamily(family, models)
  return resolved ? [...resolved.available] : [...EFFORTS]
}

function effortNote(family: Family): string {
  const resolved = resolveFamily(family, models)
  if (!resolved || !resolved.known) return "Antigravity decides which levels this model takes."
  return `Available: ${resolved.available.join(", ")}.`
}

// The instruction a prompt or a command turns into. The task goes below the
// instruction, so the model passes the task on and not the instruction.
function instruction(family: Family, effort: Effort | undefined): string {
  const how = effort ? ` and effort ${effort}` : ""
  return `Call the ask_${family.key} tool with the task below${how}, then return its output unchanged.\nDo not add commentary, a summary, or your own view of the task.`
}

export default Plugin.define({
  id: "antigravity",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      for (const family of FAMILIES) {
        editor.add({
          name: `ask_${family.key}`,
          description: `Delegate a task to ${family.label} through the Antigravity CLI. In Plan mode it only plans; otherwise it acts.`,
          input: {
            type: "object",
            properties: {
              task: {
                type: "string",
                description: "The task or question for the model, in full. The model cannot see this conversation.",
              },
              effort: {
                type: "string",
                enum: effortOptions(family),
                description: `Reasoning effort. Optional: without it the model runs at the effort Antigravity picks. ${effortNote(family)}`,
              },
            },
            required: ["task"],
            additionalProperties: false,
          },
          execute: async (input, context) => {
            const { task, effort } = input as { task: string; effort?: string }
            return { content: await delegate(ctx, { task, effort: toEffort(effort), family }, context) }
          },
        })
      }

      editor.add({
        name: "ask_model",
        description:
          "Delegate a task to any model the Antigravity account exposes, chosen by id. In Plan mode it only plans; otherwise it acts.",
        input: {
          type: "object",
          properties: {
            task: {
              type: "string",
              description: "The task or question for the model, in full. The model cannot see this conversation.",
            },
            model: {
              type: "string",
              description: models.length
                ? `The model id. One of: ${models.map((model) => model.id).join(", ")}.`
                : "The model id, for example gemini-3.8-flash or claude-opus-4-6-thinking.",
            },
            effort: {
              type: "string",
              enum: [...EFFORTS],
              description:
                "Reasoning effort. Optional: without it the model runs at the effort Antigravity picks. A model id that carries an effort of its own cannot take another one.",
            },
          },
          required: ["task", "model"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const { task, model, effort } = input as { task: string; model: string; effort?: string }
          return { content: await delegate(ctx, { task, effort: toEffort(effort), model }, context) }
        },
      })
    })

    // "Opus: <task>" is a convention, not a command. The hook turns it into a
    // direct instruction before the prompt is admitted, so the model does not
    // have to remember a rule.
    await ctx.session.hook("prompt", (event) => {
      // `opencode run "Opus: ..."` reaches the hook with a matching pair of
      // quotes still around the message, so strip one pair first.
      const text = event.prompt.text.trim().replace(/^(["'`])([\s\S]*)\1$/, "$2").trim()
      const match = matchPrefix(text)
      if (!match) return

      const task = match.task
      if (!task) return

      event.prompt.text = `${instruction(match.family, match.effort)}\n\n${task}`
    })

    await ctx.command.transform((editor) => {
      for (const family of FAMILIES) {
        editor.add({
          name: family.key,
          description: `Delegate a task to ${family.label} through the Antigravity CLI`,
          execute: async ({ sessionID, prompt, delivery }) => {
            // The first word of the arguments may name an effort, as in
            // "/gemini low review the chart wiring".
            const { effort, task } = splitEffort(prompt.text)
            await ctx.session.prompt({
              ...prompt,
              sessionID,
              text: `${instruction(family, effort)}\nIf the task is empty, ask what to send instead of calling the tool.\n\n${task}`,
              delivery,
            })
          },
        })
      }
    })

    // The model list is read after the tools are registered, so a session
    // that starts right away still finds them. The descriptions follow the
    // list once it arrives.
    void loadModels(ctx)

    // The account gains and loses models. The list is refreshed on a timer
    // and the tool descriptions follow it.
    const timer = setInterval(() => void loadModels(ctx), REFRESH_INTERVAL)
    timer.unref?.()

    return () => clearInterval(timer)
  },
})

// Reads the model list, from the cache first and from the account when the
// cache has gone stale. The tool descriptions are rebuilt when the list
// changes.
async function loadModels(ctx: any): Promise<void> {
  const cached = (await ctx.storage.get("models")) as { models?: ModelInfo[]; at?: number } | undefined
  let list = cached?.models ?? []

  if (!list.length || Date.now() - (cached?.at ?? 0) > CACHE_TTL) {
    const fresh = await listModels()
    if (fresh) {
      list = fresh
      await ctx.storage.set("models", { models: list, at: Date.now() })
    }
  }

  if (sameModels(list, models)) return
  models = list
  await ctx.tool.reload()
}

function toEffort(value: string | undefined): Effort | undefined {
  if (!value) return undefined
  const effort = value.toLowerCase()
  return isEffort(effort) ? effort : undefined
}

type Delegation = {
  task: string
  effort?: Effort
  family?: Family
  model?: string
}

// What the tool executor hands over. The plugin package declares no
// dependencies, so the shape is written out here.
type ToolContext = {
  sessionID: string
  agent: string
  signal: AbortSignal
  progress(input: { status: string }): Promise<void>
}

// The part of the plugin context the delegation needs.
type PluginContext = {
  session: {
    get(input: { sessionID: string }): Promise<{ location: { directory: string } }>
  }
}

async function delegate(ctx: PluginContext, request: Delegation, context: ToolContext): Promise<string> {
  const mode: Mode = String(context.agent) === "plan" ? "plan" : "build"

  // The model works on the project the session is in, so the script runs
  // there and not in the directory this plugin was installed from.
  const session = await ctx.session.get({ sessionID: context.sessionID })
  const cwd = session.location.directory

  const target = pick(request)

  await context.progress({ status: `${target.label}: ${mode === "plan" ? "planning" : "working"}` })
  return ask(target.id, target.effort, request.task, mode, cwd, context.signal)
}

// Works out which model id to run, and with which effort.
function pick(request: Delegation): { id: string; effort?: Effort; label: string } {
  if (request.model) {
    const known = models.some((model) => model.id === request.model)
    if (models.length > 0 && !known) {
      throw new Error(
        `antigravity: ${request.model} is not on this account. Available: ${models.map((model) => model.id).join(", ")}`,
      )
    }

    // A model id can carry its own effort, and agy refuses an id that names
    // one together with an effort flag.
    const encoded = effortOf(request.model)
    if (encoded && request.effort) {
      if (encoded !== request.effort) {
        throw new Error(`antigravity: ${request.model} already sets ${encoded} effort`)
      }
      return { id: request.model, label: request.model }
    }
    return { id: request.model, effort: request.effort, label: request.model }
  }

  const family = request.family
  if (!family) throw new Error("antigravity: no model to delegate to")

  const resolved = resolveFamily(family, models)
  if (!resolved) throw new Error(`antigravity: no ${family.label} model is on this account`)

  if (!request.effort) return { id: resolved.id, label: family.key }

  const choice = resolveEffort(resolved, request.effort, family.label)
  if ("error" in choice) throw new Error(`antigravity: ${choice.error}`)
  return { id: choice.id, effort: choice.flag, label: family.key }
}
