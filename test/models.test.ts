import { describe, expect, it } from "bun:test"
import {
  EFFORTS,
  FAMILIES,
  effortOf,
  matchPrefix,
  parseModels,
  resolveEffort,
  resolveFamily,
  splitEffort,
  type ModelInfo,
} from "../models"

const LIVE: ModelInfo[] = [
  { id: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" },
  { id: "gemini-3.8-flash-medium", name: "Gemini 3.8 Flash (Medium)" },
  { id: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" },
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6 (Thinking)" },
  { id: "claude-opus-4-6-thinking", name: "Claude Opus 4.6 (Thinking)" },
  { id: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
]

const family = (key: string) => {
  const found = FAMILIES.find((entry) => entry.key === key)
  if (!found) throw new Error(`no family ${key}`)
  return found
}

describe("effortOf", () => {
  it("reads the effort off the last segment", () => {
    expect(effortOf("gemini-3.8-flash-high")).toBe("high")
    expect(effortOf("gemini-3.8-flash-low")).toBe("low")
    expect(effortOf("gpt-oss-120b-medium")).toBe("medium")
  })

  it("leaves a name that is not an effort alone", () => {
    expect(effortOf("claude-opus-4-6-thinking")).toBeUndefined()
    expect(effortOf("gemini-3.8-flash")).toBeUndefined()
  })
})

describe("resolveFamily", () => {
  it("runs a family whose ids all name an effort at the highest one", () => {
    const resolved = resolveFamily(family("gemini"), LIVE)
    expect(resolved?.id).toBe("gemini-3.8-flash-high")
    expect(resolved?.base).toBeUndefined()
    expect(resolved?.available).toEqual(["low", "medium", "high"])
  })

  it("prefers the id without an effort suffix", () => {
    const models = [...LIVE, { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" }]
    const resolved = resolveFamily(family("gemini"), models)
    expect(resolved?.id).toBe("gemini-3.8-flash")
    expect(resolved?.base).toBe("gemini-3.8-flash")
  })

  it("keeps a thinking suffix, which is not an effort", () => {
    expect(resolveFamily(family("opus"), LIVE)?.id).toBe("claude-opus-4-6-thinking")
    expect(resolveFamily(family("sonnet"), LIVE)?.id).toBe("claude-sonnet-4-6")
  })

  it("falls back to the suffixed id when there is no plain one", () => {
    const resolved = resolveFamily(family("gpt"), LIVE)
    expect(resolved?.id).toBe("gpt-oss-120b-medium")
    expect(resolved?.base).toBeUndefined()
    expect(resolved?.available).toEqual(["medium"])
  })

  it("takes the newest version the account lists", () => {
    const models = [...LIVE, { id: "claude-opus-5-thinking", name: "Claude Opus 5" }]
    expect(resolveFamily(family("opus"), models)?.id).toBe("claude-opus-5-thinking")
  })

  it("uses the configured id when the list cannot be read", () => {
    const resolved = resolveFamily(family("gemini"), [])
    expect(resolved?.id).toBe("gemini-3.8-flash")
    expect(resolved?.offline).toBe(true)
  })

  it("reports a family the account does not have", () => {
    expect(resolveFamily(family("opus"), [{ id: "gemini-3.8-flash", name: "Gemini" }])).toBeUndefined()
  })
})

describe("resolveEffort", () => {
  it("uses the variant id on its own", () => {
    const resolved = resolveFamily(family("gemini"), LIVE)!
    const choice = resolveEffort(resolved, "low", "Gemini")
    expect(choice).toEqual({ id: "gemini-3.8-flash-low" })
  })

  it("refuses an effort the family does not have", () => {
    const resolved = resolveFamily(family("gemini"), LIVE)!
    const choice = resolveEffort(resolved, "xhigh", "Gemini")
    expect(choice).toEqual({ error: 'Gemini has no "xhigh" effort (available: low, medium, high)' })
  })

  it("passes the effort to agy when the ids do not name one", () => {
    const resolved = resolveFamily(family("opus"), LIVE)!
    const choice = resolveEffort(resolved, "high", "Claude Opus")
    expect(choice).toEqual({ id: "claude-opus-4-6-thinking", flag: "high" })
  })
})

describe("parseModels", () => {
  it("reads the id and the name", () => {
    expect(parseModels("gemini-3.8-flash-low\tGemini 3.8 Flash (Low)\n")).toEqual([
      { id: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" },
    ])
  })

  it("skips the lines that are not models", () => {
    expect(parseModels("Fetching available models...\ngemini-3.8-flash\tGemini\n")).toEqual([
      { id: "gemini-3.8-flash", name: "Gemini" },
    ])
  })
})

describe("splitEffort", () => {
  it("takes the effort off the front", () => {
    expect(splitEffort("low review the chart wiring")).toEqual({ effort: "low", task: "review the chart wiring" })
  })

  it("leaves a task that starts with another word alone", () => {
    expect(splitEffort("review the chart wiring")).toEqual({ task: "review the chart wiring" })
  })
})

describe("matchPrefix", () => {
  it("reads a family and an effort", () => {
    expect(matchPrefix("Gemini low: review this")).toMatchObject({
      family: { key: "gemini" },
      effort: "low",
      task: "review this",
    })
  })

  it("reads a family without an effort", () => {
    expect(matchPrefix("Opus: review this")).toMatchObject({ family: { key: "opus" }, effort: undefined })
  })

  it("takes the longer name first", () => {
    expect(matchPrefix("GPT-OSS: review this")).toMatchObject({ family: { key: "gpt" } })
  })

  it("leaves a prompt that does not name a family alone", () => {
    expect(matchPrefix("Note: check the wiring")).toBeUndefined()
    expect(matchPrefix("https://example.com")).toBeUndefined()
    expect(matchPrefix("just a sentence")).toBeUndefined()
  })
})

describe("efforts", () => {
  it("keeps the list agy accepts", () => {
    expect([...EFFORTS]).toEqual(["low", "medium", "high", "xhigh", "max"])
  })
})
