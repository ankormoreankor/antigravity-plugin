import { spawn } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Plugin } from "@opencode/plugin"

type Mode = "plan" | "build"

// This plugin lives outside the projects it serves, so it finds its own
// script rather than looking for it in the project directory.
const script = join(dirname(fileURLToPath(import.meta.url)), "opus.sh")

// Runs opus.sh, which owns the agy flags, the mode mapping and the error
// handling. The task goes over stdin so nothing is quoted twice.
function ask(task: string, mode: Mode, cwd: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(script, ["--mode", mode], { cwd, signal })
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
      else reject(new Error(stderr.trim() || `opus.sh exited with ${code}`))
    })

    child.stdin.end(task)
  })
}

export default Plugin.define({
  id: "opus",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "ask_opus",
        description:
          "Delegate a task to Claude Opus 4.6 through the Antigravity CLI. In Plan mode Opus only plans; otherwise it acts.",
        input: {
          type: "object",
          properties: {
            task: {
              type: "string",
              description: "The task or question for Opus, in full. Opus cannot see this conversation.",
            },
          },
          required: ["task"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const { task } = input as { task: string }
          const mode: Mode = String(context.agent) === "plan" ? "plan" : "build"

          // Opus works on the project the session is in, so the script runs
          // there and not in the directory this plugin was installed from.
          const session = await ctx.session.get({ sessionID: context.sessionID })
          const cwd = session.location.directory

          await context.progress({ status: mode === "plan" ? "opus: planning" : "opus: working" })
          return { content: await ask(task, mode, cwd, context.signal) }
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
      const match = /^opus:\s*/i.exec(text)
      if (!match) return

      const task = text.slice(match[0].length).trim()
      if (!task) return

      event.prompt.text =
        `Call the ask_opus tool with this exact task, then return its output unchanged.\n\n${task}`
    })
  },
})
