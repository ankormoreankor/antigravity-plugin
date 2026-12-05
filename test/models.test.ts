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
  { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
  { id: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
  { id: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
  { id: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
  { id: "gemini-4-carbon-medium", name: "Gemini 4 Carbon (Medium)" },
  { id: "gemini-4-carbon-high", name: "Gemini 4 Carbon (High)" },
  { id: "gemini-4-carbon-low", name: "Gemini 4 Carbon (Low)" },
  { id: "gemini-4-hydrogen-high", name: "Gemini 4 Hydrogen (High)" },
  { id: "gemini-4-hydrogen-xhigh", name: "Gemini 4 Hydrogen (XHigh)" },
  { id: "gemini-4-hydrogen-medium", name: "Gemini 4 Hydrogen (Medium)" },
  { id: "gemini-4-hydrogen-low", name: "Gemini 4 Hydrogen (Low)" },
  { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
  { id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
  { id: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)" },
  { id: "claude-opus-5-5-low", name: "Claude Opus 5.5 (Low)" },
  { id: "claude-opus-5-5-medium", name: "Claude Opus 5.5 (Medium)" },
  { id: "claude-opus-5-5-high", name: "Claude Opus 5.5 (High)" },
  { id: "claude-sonnet-5-5-low", name: "Claude Sonnet 5.5 (Low)" },
  { id: "claude-sonnet-5-5-medium", name: "Claude Sonnet 5.5 (Medium)" },
  { id: "claude-sonnet-5-5-high", name: "Claude Sonnet 5.5 (High)" },
]

const family = (key: string) => {
  const found = FAMILIES.find((entry) => entry.key === key)
  if (!found) throw new Error(`no family ${key}`)
  return found
}

describe("effortOf", () => {
  it("reads the effort off the last segment", () => {
    expect(effortOf("gemini-4-neon-high")).toBe("high")
    expect(effortOf("gemini-4-carbon-low")).toBe("low")
    expect(effortOf("claude-opus-5-5-medium")).toBe("medium")
  })

  it("leaves a name that is not an effort alone", () => {
    expect(effortOf("gemini-pro-orchestrator")).toBeUndefined()
    expect(effortOf("gemini-pro-orchestrator-neon")).toBeUndefined()
    expect(effortOf("gemini-4-neon")).toBeUndefined()
  })
})

describe("resolveFamily", () => {
  it("runs a family whose ids all name an effort at the highest one", () => {
    const resolved = resolveFamily(family("neon"), LIVE)
    expect(resolved?.id).toBe("gemini-4-neon-xhigh")
    expect(resolved?.base).toBeUndefined()
    expect(resolved?.available).toEqual(["low", "medium", "high", "xhigh"])
  })

  it("offers only the efforts the family lists", () => {
    const resolved = resolveFamily(family("carbon"), LIVE)
    expect(resolved?.id).toBe("gemini-4-carbon-high")
    expect(resolved?.available).toEqual(["low", "medium", "high"])
  })

  it("prefers the id without an effort suffix", () => {
    const models = [...LIVE, { id: "gemini-4-neon", name: "Gemini 4 Neon" }]
    const resolved = resolveFamily(family("neon"), models)
    expect(resolved?.id).toBe("gemini-4-neon")
    expect(resolved?.base).toBe("gemini-4-neon")
  })

  it("resolves the Claude families at their highest effort", () => {
    expect(resolveFamily(family("opus"), LIVE)?.id).toBe("claude-opus-5-5-high")
    expect(resolveFamily(family("sonnet"), LIVE)?.id).toBe("claude-sonnet-5-5-high")
  })

  it("takes the plain orchestrator, not a planner variant", () => {
    const resolved = resolveFamily(family("orchestrator"), LIVE)
    expect(resolved?.id).toBe("gemini-pro-orchestrator")
    expect(resolved?.base).toBe("gemini-pro-orchestrator")
  })

  it("takes the newest version the account lists", () => {
    const models = [...LIVE, { id: "claude-opus-5-6-high", name: "Claude Opus 5.6 (High)" }]
    expect(resolveFamily(family("opus"), models)?.id).toBe("claude-opus-5-6-high")
  })

  it("uses the configured id when the list cannot be read", () => {
    const resolved = resolveFamily(family("neon"), [])
    expect(resolved?.id).toBe("gemini-4-neon-high")
    expect(resolved?.offline).toBe(true)
  })

  it("reports a family the account does not have", () => {
    expect(resolveFamily(family("opus"), [{ id: "gemini-4-neon-high", name: "Gemini 4 Neon" }])).toBeUndefined()
  })
})

describe("resolveEffort", () => {
  it("uses the variant id on its own", () => {
    const resolved = resolveFamily(family("neon"), LIVE)!
    const choice = resolveEffort(resolved, "low", "Gemini 4 Neon")
    expect(choice).toEqual({ id: "gemini-4-neon-low" })
  })

  it("refuses an effort the family does not have", () => {
    const resolved = resolveFamily(family("carbon"), LIVE)!
    const choice = resolveEffort(resolved, "xhigh", "Gemini 4 Carbon")
    expect(choice).toEqual({ error: 'Gemini 4 Carbon has no "xhigh" effort (available: low, medium, high)' })
  })

  it("passes the effort to agy when the ids do not name one", () => {
    const resolved = resolveFamily(family("orchestrator"), LIVE)!
    const choice = resolveEffort(resolved, "high", "Orchestrator")
    expect(choice).toEqual({ id: "gemini-pro-orchestrator", flag: "high" })
  })
})

describe("parseModels", () => {
  it("reads the id and the name", () => {
    expect(parseModels("gemini-4-neon-low\tGemini 4 Neon (Low)\n")).toEqual([
      { id: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
    ])
  })

  it("skips the lines that are not models", () => {
    expect(parseModels("Fetching available models...\ngemini-4-neon\tGemini 4 Neon\n")).toEqual([
      { id: "gemini-4-neon", name: "Gemini 4 Neon" },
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
    expect(matchPrefix("Neon low: review this")).toMatchObject({
      family: { key: "neon" },
      effort: "low",
      task: "review this",
    })
  })

  it("reads a family without an effort", () => {
    expect(matchPrefix("Opus: review this")).toMatchObject({ family: { key: "opus" }, effort: undefined })
    expect(matchPrefix("Orchestrator: review this")).toMatchObject({ family: { key: "orchestrator" } })
  })

  it("leaves a prompt that does not name a family alone", () => {
    expect(matchPrefix("Note: check the wiring")).toBeUndefined()
    expect(matchPrefix("Gemini: review this")).toBeUndefined()
    expect(matchPrefix("https://example.com")).toBeUndefined()
    expect(matchPrefix("just a sentence")).toBeUndefined()
  })
})

describe("efforts", () => {
  it("keeps the list agy accepts", () => {
    expect([...EFFORTS]).toEqual(["low", "medium", "high", "xhigh", "max"])
  })
})
