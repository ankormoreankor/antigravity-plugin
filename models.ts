// The model catalogue and the rules that turn a family into a model id.
//
// Antigravity names its models after the model and the thinking effort, so
// "gemini-4-neon-low" is Gemini 4 Neon at low effort and "claude-opus-5-5-high"
// is Claude Opus 5.5 at high effort. The rules here split those two parts apart
// so a family can be asked for a specific effort.

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const
export type Effort = (typeof EFFORTS)[number]

export type ModelInfo = {
  id: string
  name: string
}

export type Family = {
  /** Tool and command suffix: ask_gemini, /gemini. */
  key: string
  /** Human name, used in descriptions and errors. */
  label: string
  /** Prefixes that select this family in a prompt. */
  aliases: string[]
  /** Which ids belong to this family. */
  pattern: RegExp
  /** Id to use when the live list cannot be read. */
  fallback: string
}

export const FAMILIES: Family[] = [
  {
    key: "opus",
    label: "Claude Opus",
    aliases: ["opus"],
    pattern: /^claude-opus/,
    fallback: "claude-opus-5-5-high",
  },
  {
    key: "sonnet",
    label: "Claude Sonnet",
    aliases: ["sonnet"],
    pattern: /^claude-sonnet/,
    fallback: "claude-sonnet-5-5-high",
  },
  {
    key: "neon",
    label: "Gemini 4 Neon",
    aliases: ["neon"],
    pattern: /^gemini-4-neon/,
    fallback: "gemini-4-neon-high",
  },
  {
    key: "carbon",
    label: "Gemini 4 Carbon",
    aliases: ["carbon"],
    pattern: /^gemini-4-carbon/,
    fallback: "gemini-4-carbon-high",
  },
  {
    key: "hydrogen",
    label: "Gemini 4 Hydrogen",
    aliases: ["hydrogen"],
    pattern: /^gemini-4-hydrogen/,
    fallback: "gemini-4-hydrogen-high",
  },
  {
    // The plain id is the Carbon planner and the one agy uses by default.
    // The -neon and -argon planners stay reachable through ask_model.
    key: "orchestrator",
    label: "Orchestrator",
    aliases: ["orchestrator"],
    pattern: /^gemini-pro-orchestrator$/,
    fallback: "gemini-pro-orchestrator",
  },
]

export type Resolved = {
  /** The id to hand to agy. */
  id: string
  /** The id without an effort suffix, when the family has one. */
  base?: string
  /** Effort suffix to id, for the ids that carry one. */
  variants: Partial<Record<Effort, string>>
  /** Efforts the family can run. */
  available: Effort[]
  /** True when the efforts are read off the model ids. */
  known: boolean
  /** True when the live list could not be read. */
  offline: boolean
}

export function isEffort(value: string): value is Effort {
  return (EFFORTS as readonly string[]).includes(value)
}

/** The effort an id carries in its last segment, if any. */
export function effortOf(id: string): Effort | undefined {
  const match = /-([a-z]+)$/.exec(id)
  if (!match) return undefined
  const value = match[1].toLowerCase()
  return isEffort(value) ? value : undefined
}

/** Numeric segments of an id, used to compare versions. */
function numbers(id: string): number[] {
  return (id.match(/\d+/g) ?? []).map((value) => Number(value))
}

/** Orders ids by version, newest first. */
function byVersion(a: string, b: string): number {
  const left = numbers(a)
  const right = numbers(b)
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i++) {
    const x = left[i] ?? -1
    const y = right[i] ?? -1
    if (x !== y) return x - y
  }
  return a.localeCompare(b)
}

function newest(ids: string[]): string | undefined {
  return ids.reduce<string | undefined>((best, id) => (best === undefined || byVersion(id, best) > 0 ? id : best), undefined)
}

/** The highest effort a family offers, which is the one it runs at by default. */
function highestEffort(variants: Partial<Record<Effort, string>>): string | undefined {
  for (let index = EFFORTS.length - 1; index >= 0; index--) {
    const id = variants[EFFORTS[index]]
    if (id) return id
  }
  return undefined
}

/**
 * Picks the id for a family out of the live model list.
 *
 * An id with no effort suffix wins over one with a suffix, so Gemini resolves
 * to the plain alias and Claude Opus to the thinking model. The effort levels
 * a family offers are read off the suffixed ids, and a family without any
 * suffixed id lets agy decide.
 */
export function resolveFamily(family: Family, models: ModelInfo[]): Resolved | undefined {
  if (models.length === 0) {
    // The live list could not be read. The configured id keeps the plugin
    // usable, and agy reports whether it is still on the account.
    return {
      id: family.fallback,
      base: family.fallback,
      variants: {},
      available: [...EFFORTS],
      known: false,
      offline: true,
    }
  }

  const candidates = models.filter((model) => family.pattern.test(model.id)).map((model) => model.id)
  if (candidates.length === 0) return undefined

  const variants: Partial<Record<Effort, string>> = {}
  for (const id of candidates) {
    const effort = effortOf(id)
    if (!effort) continue
    const current = variants[effort]
    if (!current || byVersion(id, current) > 0) variants[effort] = id
  }

  const base = newest(candidates.filter((id) => !effortOf(id)))
  // A family whose ids all name an effort runs at the highest one it has,
  // which is what the account does with the plain alias as well.
  const id = base ?? highestEffort(variants) ?? newest(candidates)
  if (!id) return undefined

  const available = EFFORTS.filter((effort) => variants[effort])
  return {
    id,
    base,
    variants,
    available: available.length > 0 ? available : [...EFFORTS],
    known: available.length > 0,
    offline: false,
  }
}

export type EffortChoice =
  | { id: string; flag?: Effort }
  | { error: string }

/**
 * Works out the id and the effort flag for a family at a given effort.
 *
 * agy rejects a suffixed id together with an effort flag, so a variant id is
 * used on its own. When the family has variants but not this one, the effort
 * does not exist and the call stops here. Otherwise the plain id carries the
 * flag and agy checks whether the model takes it.
 */
export function resolveEffort(resolved: Resolved, effort: Effort, label: string): EffortChoice {
  const variant = resolved.variants[effort]
  if (variant) return { id: variant }
  if (Object.keys(resolved.variants).length > 0) {
    return { error: `${label} has no "${effort}" effort (available: ${resolved.available.join(", ")})` }
  }
  if (resolved.base) return { id: resolved.base, flag: effort }
  return { error: `${label} has no "${effort}" effort` }
}

/** Reads the model list the script prints: one id and name per line. */
export function parseModels(output: string): ModelInfo[] {
  const models: ModelInfo[] = []
  for (const line of output.split("\n")) {
    const match = /^([^\t]+)\t(.*)$/.exec(line.trim())
    if (!match) continue
    models.push({ id: match[1].trim(), name: match[2].trim() })
  }
  return models
}

/** Splits a leading effort word off a task. */
export function splitEffort(text: string): { effort?: Effort; task: string } {
  const trimmed = text.trim()
  const match = /^([A-Za-z]+)\s+([\s\S]+)$/.exec(trimmed)
  if (match) {
    const value = match[1].toLowerCase()
    if (isEffort(value)) return { effort: value, task: match[2].trim() }
  }
  return { task: trimmed }
}

const ALIASES = FAMILIES.flatMap((family) => family.aliases.map((alias) => ({ alias, family }))).sort(
  (a, b) => b.alias.length - a.alias.length,
)

const PREFIX = new RegExp(`^(${ALIASES.map((entry) => entry.alias).join("|")})(?:\\s+(low|medium|high|xhigh|max))?\\s*:\\s*`, "i")

export type Prefix = { family: Family; effort?: Effort; task: string }

/**
 * Reads a family prefix off a prompt, such as "Gemini low: review this".
 * Only the known family names match, so a prompt that starts with another
 * word and a colon is left alone.
 */
export function matchPrefix(text: string): Prefix | undefined {
  const match = PREFIX.exec(text.trim())
  if (!match) return undefined
  const alias = match[1].toLowerCase()
  const entry = ALIASES.find((candidate) => candidate.alias === alias)
  if (!entry) return undefined
  const effort = match[2]?.toLowerCase()
  return {
    family: entry.family,
    effort: effort && isEffort(effort) ? effort : undefined,
    task: text.trim().slice(match[0].length).trim(),
  }
}
