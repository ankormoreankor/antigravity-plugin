// The context a delegated task gets when it is too thin to stand on its
// own.
//
// The model behind agy cannot see the OpenCode session. A task like
// "implement" means nothing to it, so the plugin completes such a task with
// the plan from the session. A task that already carries the details is
// passed on as it is.

/** A message of the session, in the shape the plugin needs. */
export type SessionMessage = {
  type: string
  agent?: string
  content?: { type: string; text?: string }[]
}

/**
 * The messages of a session, whichever shape the client hands them over in.
 * The list comes bare from the plugin context and wrapped in the response
 * from the API.
 */
export function messagesOf(result: SessionMessage[] | { data?: SessionMessage[] }): SessionMessage[] {
  if (Array.isArray(result)) return result
  return result.data ?? []
}

// Bare instructions, alone or with the one word that names what they act
// on. A task that names more than that carries its own context.
const BARE = /^(?:implement|do it|fix it|continue|proceed|go(?: ahead)?|apply|execute|finish|complete|yes|ok)(?:\s+(?:it|the plan|the job|this|that))?$/i

// How long a plan has to be to count as one and not as a remark.
const PLAN_LENGTH = 200

/**
 * True when the task is too thin to delegate on its own.
 *
 * A single word is thin, because there is nothing in it to act on. A bare
 * instruction is thin, because it names an action and not its target. A
 * question is not thin: it says what is wanted, if not much.
 */
export function isThinTask(task: string): boolean {
  const text = task.trim()
  if (!text) return true

  const words = text.split(/\s+/)
  if (words.length === 1 && !text.endsWith("?")) return true

  return BARE.test(text)
}

/**
 * The plan of the session, if the session has one.
 *
 * Only the plan agent writes plans, so its messages are the ones to read.
 * The last of them is the state the session ended the plan on. A last
 * message that is too short to be a plan is passed over for the one before
 * it, so a closing remark does not replace the plan.
 */
export function planFrom(messages: readonly SessionMessage[]): string | undefined {
  let last: string | undefined

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type !== "assistant" || message.agent !== "plan") continue

    const text = (message.content ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("\n")
      .trim()

    if (!text) continue
    if (text.length >= PLAN_LENGTH) return text
    if (!last) last = text
  }

  return last
}

/**
 * Puts the plan in front of the task.
 *
 * The plan is the specification, and the task stays at the end where the
 * model reads it first.
 */
export function withPlan(task: string, plan: string): string {
  return [
    "The user asked for this in a conversation you cannot see. The plan agreed there follows. Use it as the specification for the task at the end.",
    "",
    plan,
    "",
    "---",
    "",
    `Task: ${task.trim()}`,
  ].join("\n")
}

/** The task the model receives, and whether the plan came with it. */
export type Prepared = { task: string; attached: boolean }

/**
 * Completes a thin task with the plan of the session.
 *
 * A thin task with no plan is refused, because the model would only guess
 * what to do, and a guess in the project is worse than a refusal.
 */
export function prepareTask(task: string, messages: readonly SessionMessage[]): Prepared {
  if (!isThinTask(task)) return { task, attached: false }

  const plan = planFrom(messages)
  if (!plan) {
    throw new Error(
      `antigravity: "${task.trim()}" is too thin to delegate. The model cannot see this conversation and this session has no plan to add. Write a self-contained brief with the goal, the files, the constraints, and the acceptance criteria.`,
    )
  }

  return { task: withPlan(task, plan), attached: true }
}
