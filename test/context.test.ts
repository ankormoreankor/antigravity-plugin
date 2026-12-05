import { describe, expect, it } from "bun:test"
import { isThinTask, messagesOf, planFrom, prepareTask, withPlan, type SessionMessage } from "../context"

const plan = (text: string): SessionMessage => ({
  type: "assistant",
  agent: "plan",
  content: [{ type: "text", text }],
})

const build = (text: string): SessionMessage => ({
  type: "assistant",
  agent: "build",
  content: [{ type: "text", text }],
})

describe("isThinTask", () => {
  it("takes a bare instruction", () => {
    expect(isThinTask("implement")).toBe(true)
    expect(isThinTask("implement the plan")).toBe(true)
    expect(isThinTask("finish the job")).toBe(true)
    expect(isThinTask("do it")).toBe(true)
    expect(isThinTask("fix it")).toBe(true)
    expect(isThinTask("continue")).toBe(true)
    expect(isThinTask("  go ahead  ")).toBe(true)
  })

  it("takes an empty task", () => {
    expect(isThinTask("")).toBe(true)
    expect(isThinTask("   ")).toBe(true)
  })

  it("leaves a task that names its target alone", () => {
    expect(isThinTask("implement the mobile layout")).toBe(false)
    expect(isThinTask("finish the tests")).toBe(false)
    expect(isThinTask("Fix the null check in TreeGrid.tsx")).toBe(false)
    expect(isThinTask("review the diff")).toBe(false)
  })

  it("leaves a question alone", () => {
    expect(isThinTask("why?")).toBe(false)
    expect(isThinTask("what changed?")).toBe(false)
  })
})

describe("planFrom", () => {
  it("takes the last plan of the session", () => {
    expect(planFrom([plan("the first plan"), plan("the second plan")])).toBe("the second plan")
  })

  it("skips the messages of the build agent", () => {
    expect(planFrom([plan("the plan"), build("a summary of the work")])).toBe("the plan")
  })

  it("takes the text parts and leaves the rest", () => {
    const message: SessionMessage = {
      type: "assistant",
      agent: "plan",
      content: [
        { type: "reasoning", text: "thinking it over" },
        { type: "text", text: "the plan" },
      ],
    }
    expect(planFrom([message])).toBe("the plan")
  })

  it("has nothing to take when the session has no plan", () => {
    expect(planFrom([build("a summary")])).toBeUndefined()
    expect(planFrom([])).toBeUndefined()
  })

  it("passes a closing remark for the plan before it", () => {
    const long = "a".repeat(300)
    expect(planFrom([plan(long), plan("Ready to implement.")])).toBe(long)
  })
})

describe("withPlan", () => {
  it("puts the plan in front of the task", () => {
    const result = withPlan("implement", "the plan")
    expect(result).toContain("the plan")
    expect(result.endsWith("Task: implement")).toBe(true)
  })
})

describe("prepareTask", () => {
  it("passes a task that stands on its own", () => {
    const prepared = prepareTask("Fix the null check in TreeGrid.tsx", [plan("a")])
    expect(prepared).toEqual({ task: "Fix the null check in TreeGrid.tsx", attached: false })
  })

  it("completes a thin task with the plan", () => {
    const prepared = prepareTask("implement", [plan("the plan")])
    expect(prepared.attached).toBe(true)
    expect(prepared.task).toContain("the plan")
    expect(prepared.task.endsWith("Task: implement")).toBe(true)
  })

  it("refuses a thin task without a plan", () => {
    expect(() => prepareTask("implement", [])).toThrow(/too thin to delegate/)
  })
})

describe("messagesOf", () => {
  it("takes a bare list", () => {
    const messages = [plan("the plan")]
    expect(messagesOf(messages)).toBe(messages)
  })

  it("takes the list of a response", () => {
    expect(messagesOf({ data: [plan("the plan")] })).toHaveLength(1)
  })

  it("has nothing when the response carries no list", () => {
    expect(messagesOf({})).toEqual([])
  })
})
