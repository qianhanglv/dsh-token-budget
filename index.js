/**
 * Per-turn token budget for one DSH Session.
 *
 * The user picks a limit in the composer; this Host half keeps the accounting,
 * tells the model the rules before its first request, and enforces the ladder:
 * 80% reminder (the model may ask for more), 100% "spent", 120% wrap-up, and a
 * hard stop before the request that would cross 125%.
 *
 * Everything durable is derived from the Session log, so a reload, a resume,
 * or a fork reproduces the same numbers:
 *   - usage: `assistant/message` -> `usage`, summed per Turn (all four buckets);
 *   - the selected limit: `command/run` of `/token-budget`;
 *   - granted extensions: the JSON result of this plugin's own tool call.
 *
 * The Composer control and the Settings page live in the Client half.
 */

import z from '@deepseek-ai/schemastery'

export const name = 'token-budget'

export const inject = ['tools', 'systemPrompt', 'userQuestions', 'sessionProjections', 'commands']

/** Tool the model calls to open the extension dialog. */
const TOOL_NAME = 'request_token_budget'

/** Slash command the Client control executes; its `command/run` event is the durable selection. */
const COMMAND_NAME = 'token-budget'

/** Message-source kind for injected context, so Chat renders it as a context row. */
const SOURCE = 'token-budget'

/** Projection key shared by the Host fold and the Client `useProjection` read. */
const PROJECTION_KEY = 'tokenBudget'

/** Thresholds, in percent of the current quota. */
const WARN_PCT = 80
const WRAP_PCT = 120
const STOP_PCT = 125

/** Whole-turn default when the row does not set one. */
const DEFAULT_TIMEOUT_SECONDS = 30

/** Selection values accepted by the dialog's timeout fallback. */
const FALLBACK_ACTIONS = ['suggest', 'half', 'full', 'triple', 'unlimited', 'reject']

/** Built-in ladder, used until the settings page saves one. */
const BUILTIN_TIERS = '1M, 5M, 10M, 30M, 50M, 100M, 300M'

export const Config = z.object({
  /** Comma/space separated ladder, e.g. `1M, 5M, 10M, 30M`; any size suffix `k`/`m` is accepted. */
  tiers: z.string().default('').volatile(),
  /** How long the extension card waits before the configured fallback wins. */
  timeoutSeconds: z.number().default(DEFAULT_TIMEOUT_SECONDS).volatile(),
  /** `suggest`, `half`, `full`, `triple`, `unlimited`, or `reject`, applied when the card times out. */
  autoAction: z.string().default('reject').volatile(),
  /** Tier a Session starts with when it has never selected one (`off`/empty means no limit). */
  defaultTier: z.string().default('').volatile(),
  /** `exclude` counts only this Session; `include` also counts live descendant Sessions of this Turn. */
  subagents: z.string().default('exclude').volatile(),
  /** JSON array of `{ id, text }` budget notices the Client renders above the composer. */
  notices: z.string().default('').volatile(),
})

/** The row's config as last applied; volatile fields are live references. */
let liveConfig = {}

/**
 * Read one string setting from either a plain value or a volatile reference.
 * @param key - field name.
 * @param fallback - value used when the field is absent or unusable.
 * @returns the current string.
 */
function str(key, fallback) {
  const field = liveConfig?.[key]
  if (typeof field === 'string') return field
  if (field !== null && typeof field === 'object' && typeof field.get === 'function') {
    const current = field.get()
    if (typeof current === 'string') return current
  }
  return fallback
}

/**
 * Read one numeric setting.
 * @param key - field name.
 * @param fallback - value used when the field is absent or unusable.
 * @returns the current finite number.
 */
function num(key, fallback) {
  const field = liveConfig?.[key]
  const read = typeof field === 'number'
    ? field
    : (field !== null && typeof field === 'object' && typeof field.get === 'function' ? field.get() : undefined)
  return typeof read === 'number' && Number.isFinite(read) ? read : fallback
}

/** @returns a fresh message id. */
function messageId() {
  return globalThis.crypto.randomUUID()
}

/**
 * Render a token count the way the ladder reads in the UI and the prompt.
 * @param value - a token count.
 * @returns e.g. `950`, `12.5K`, `1.5M`.
 */
function fmt(value) {
  const n = Math.max(0, Math.round(value))
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}K`
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, '')}M`
}

/**
 * Parse one ladder entry or command argument into a token count.
 * `off`, `0`, `∞`, and `unlimited` mean "no limit".
 * @param text - raw entry such as `1M`, `500k`, `off`.
 * @returns the token count, `0` for unlimited, or `null` when unreadable.
 */
function parseAmount(text) {
  const raw = String(text ?? '').trim().toLowerCase().replace(/[_,\s]/g, '')
  if (raw.length === 0) return null
  if (['off', '0', '∞', 'unlimited', 'none'].includes(raw)) return 0
  const match = /^([0-9]*\.?[0-9]+)([kmw])?$/.exec(raw)
  if (match === null) return null
  const base = Number(match[1])
  if (!Number.isFinite(base) || base < 0) return null
  const suffix = match[2]
  const factor = suffix === 'k' ? 1_000 : suffix === 'm' ? 1_000_000 : suffix === 'w' ? 10_000 : 1
  const value = Math.round(base * factor)
  return value === 0 ? 0 : value
}

/**
 * Resolve the ladder the Composer offers.
 * @returns parsed entries in display order, always non-empty.
 */
function resolveTiers() {
  const raw = str('tiers', '').trim()
  const source = raw.length === 0 ? BUILTIN_TIERS : raw
  const parsed = source
    .split(/[,，;；\s]+/)
    .map(parseAmount)
    .filter(value => value !== null)
  return parsed.length > 0 ? parsed : BUILTIN_TIERS.split(/,\s*/).map(parseAmount)
}

/**
 * The configured starting quota for a Session that never selected a tier.
 * @returns the token count, or `0` for no limit.
 */
function defaultTierValue() {
  const parsed = parseAmount(str('defaultTier', ''))
  return parsed === null ? 0 : parsed
}

/**
 * Initial state for a Session: the configured default tier, nothing spent.
 * A `command/run` in the log overrides it during the fold, so a manual choice
 * always wins over the default.
 * @returns fresh projection state.
 */
function initialStateWithDefault() {
  return { ...initialState(), limit: defaultTierValue() }
}

/**
 * Current quota for one projection state.
 * @param state - folded per-Session budget state.
 * @returns the effective quota in tokens; `0` means unlimited.
 */
function quotaOf(state) {
  if (state === null || state === undefined) return 0
  if (state.unlimited === true) return 0
  if (!(state.limit > 0)) return 0
  return state.limit + (state.extra > 0 ? state.extra : 0)
}

/** Initial projection state: no limit, nothing spent. */
function initialState() {
  return {
    turn: 0,
    used: 0,
    sessionUsed: 0,
    limit: 0,
    extra: 0,
    unlimited: false,
    live: false,
    calls: [],
  }
}

/**
 * Add one assistant step's usage to the current Turn and the Session total.
 * @param state - current state.
 * @param turn - the step's Turn number.
 * @param usage - provider usage for that step.
 * @returns the next state.
 */
function addUsage(state, turn, usage) {
  const buckets = (usage.inputTokens ?? 0)
    + (usage.outputTokens ?? 0)
    + (usage.cacheReadTokens ?? 0)
    + (usage.cacheWriteTokens ?? 0)
  const counted = buckets > 0 ? buckets : (usage.totalTokens ?? 0)
  if (counted <= 0) return state
  const epoch = Number.isSafeInteger(turn) && turn !== state.turn
    ? { ...state, turn, used: 0, extra: 0, unlimited: false, calls: [] }
    : state
  return {
    ...epoch,
    used: epoch.used + counted,
    sessionUsed: epoch.sessionUsed + counted,
  }
}

export async function apply(ctx, config) {
  liveConfig = config

  /** Live projection handle; set once registration resolves. */
  let handle = null
  const ready = ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: 2,
    stateSchema: { parse: value => value },
    init: initialStateWithDefault,
    apply: (state, event) => {
      switch (event.type) {
        case 'turn/start': {
          const turn = event.data.turn
          if (turn === state.turn && state.live) return state
          return { ...state, turn, used: 0, extra: 0, unlimited: false, live: true, calls: [] }
        }
        case 'turn/end': {
          // One turn is one bill: a finished turn leaves no usage behind, so the
          // control reads the coming turn from zero instead of showing the last one.
          if (!state.live && state.used === 0 && state.extra === 0 && !state.unlimited) return state
          return { ...state, used: 0, extra: 0, unlimited: false, live: false, calls: [] }
        }
        case 'assistant/message': {
          const usage = event.data.usage
          if (usage === undefined) return state
          return addUsage(state, event.data.turn, usage)
        }
        case 'command/run': {
          if (event.data.name !== COMMAND_NAME) return state
          const amount = parseAmount(event.data.args ?? '')
          if (amount === null) return state
          return { ...state, limit: amount, extra: 0, unlimited: amount === 0 }
        }
        case 'tool/call': {
          if (event.data.name !== TOOL_NAME) return state
          const callId = String(event.data.callId)
          return { ...state, calls: [...state.calls.filter(id => id !== callId), callId].slice(-8) }
        }
        case 'tool/result': {
          const callId = String(event.data.message.toolCallId)
          if (!state.calls.includes(callId)) return state
          const block = event.data.message.content.find(entry => entry.type === 'text')
          if (block === undefined) return state
          let parsed
          try {
            parsed = JSON.parse(block.text)
          } catch {
            return state
          }
          if (parsed === null || typeof parsed !== 'object' || parsed.status !== 'granted') return state
          if (parsed.unlimited === true) return { ...state, unlimited: true, extra: 0 }
          const added = Number(parsed.added)
          if (!Number.isFinite(added) || added <= 0) return state
          return { ...state, unlimited: false, extra: state.extra + Math.round(added) }
        }
        default:
          return state
      }
    },
    wire: {
      viewSchema: { parse: value => value },
      view: (state) => {
        const unlimited = state.unlimited === true || state.limit <= 0
        const quota = unlimited ? 0 : state.limit + (state.extra > 0 ? state.extra : 0)
        const percent = quota > 0 ? Math.round((state.used / quota) * 100) : 0
        return {
          turn: state.turn,
          used: state.used,
          limit: state.limit,
          extra: state.extra,
          quota,
          unlimited,
          percent,
          live: state.live === true,
          tiers: resolveTiers(),
        }
      },
    },
  }).then((registered) => {
    handle = registered
    return registered
  })

  /**
   * Append one notice about a budget event the user should see.
   * @param text - the sentence to show, already timestamped.
   * @param sessionId - the Session the notice belongs to.
   * @param turn - the Turn it happened in; the Client groups notices by it.
   */
  function recordNotice(text, sessionId, turn) {
    const entry = ctx.fiber?.entry
    const editor = ctx.get('configEditor')
    if (entry === undefined || editor === undefined) return
    const write = editor.edit(entry, (current) => {
      let existing = []
      try {
        const parsed = JSON.parse(typeof current.notices === 'string' && current.notices.length > 0 ? current.notices : '[]')
        if (Array.isArray(parsed)) existing = parsed.filter(item => item !== null && typeof item === 'object')
      } catch {
        existing = []
      }
      const next = [...existing, {
        id: String(Date.now()),
        text,
        session: String(sessionId ?? ''),
        turn: Number(turn) || 0,
      }]
      return { ...current, notices: JSON.stringify(next.slice(-24)) }
    })
    Promise.resolve(write).catch(() => {})
  }

  /** @returns `HH:MM:SS` local time for a notice line. */
  function clock() {
    const now = new Date()
    const pad = value => String(value).padStart(2, '0')
    return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  }

  /**
   * Build one user-role context message that Chat renders as a context row.
   * @param text - the model-facing reminder.
   * @returns a plain user message ready for `PreStepDecision.enter.messages`.
   */
  function contextMessage(text) {
    return {
      id: messageId(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: SOURCE, form: 'snapshot', sections: [{ name: SOURCE, text }] },
    }
  }

  /** Per-Session, per-Turn in-memory ladder flags; losing them on reload only re-sends a reminder. */
  const flags = new Map()

  /**
   * Read or create this Turn's ladder flags.
   * @param sessionId - session identity.
   * @param turn - the Turn being entered.
   * @returns the mutable flag record.
   */
  function flagsFor(sessionId, turn) {
    const key = `${sessionId}:${turn}`
    let found = flags.get(key)
    if (found === undefined) {
      found = { quota: 0, warned: false, full: false, wrapped: false, childBase: undefined }
      flags.set(key, found)
      if (flags.size > 64) {
        const oldest = flags.keys().next()
        if (!oldest.done) flags.delete(oldest.value)
      }
    }
    return found
  }

  /**
   * Sum live descendant Sessions' usage for this Turn when the setting asks for it.
   * The first read of a Turn becomes the baseline, so earlier Turns never count twice.
   * @param agent - the calling agent.
   * @param turnFlags - this Turn's flags, which hold the baseline.
   * @returns tokens to add to the current Turn's usage.
   */
  async function subagentSpent(agent, turnFlags) {
    if (str('subagents', 'exclude') !== 'include') return 0
    if (handle === null) return 0
    const subagents = ctx.get('subagents')
    const agents = ctx.get('agents')
    if (subagents === undefined || agents === undefined) return 0
    let total = 0
    try {
      const listed = await subagents.listDescendants(agent.session.id)
      for (const entry of listed ?? []) {
        const id = entry?.sessionId ?? entry?.id ?? entry?.childSessionId
        if (id === undefined) continue
        const child = agents.get(id)
        if (child === undefined || child === null) continue
        total += handle.stateOf(child.session).sessionUsed
      }
    } catch {
      return 0
    }
    if (turnFlags.childBase === undefined) {
      turnFlags.childBase = total
      return 0
    }
    return Math.max(0, total - turnFlags.childBase)
  }

  /**
   * Render the standing rules for the Agent's current quota.
   * @param agent - the Agent whose Session is being prompted.
   * @returns the rule section, or `''` when nothing is limited.
   */
  function rulesText(agent) {
    if (handle === null) return ''
    const state = handle.stateOf(agent.session)
    const quota = quotaOf(state)
    if (quota <= 0) return ''
    return [
      '## Token budget for this turn',
      `This turn has a hard budget of ${fmt(quota)} tokens (${quota.toLocaleString('en-US')} exactly). Accounting counts every token of every model request: uncached input, output, cache reads, and cache writes all add up. Because each step re-sends the whole conversation, a step costs about the whole context again — step count itself is the main cost.`,
      `- At ${WARN_PCT}% you receive one status reminder. From then on you may call \`${TOOL_NAME}\` to ask the user for more budget. The user decides; you may also simply continue without asking when the remaining quota is enough.`,
      `- At 100% you receive a "quota spent" reminder. Nothing is blocked yet.`,
      `- At ${WRAP_PCT}% you receive a wrap-up warning: stop starting new work and produce the final answer.`,
      `- At ${STOP_PCT}% the turn is stopped before the next model request. Your output ends there and no further request is made.`,
      'Plan conservatively. Estimate the remaining steps, the context each step must re-send, and any large file you are about to write. If the plan might land between 120% and 126%, ask for more budget early instead of discovering it too late. A request that lands at the stop line costs the user the whole turn with no warning.',
      'The budget resets every turn; the selected tier stays until you or the user change it.',
    ].join('\n')
  }

  /** Section order: right before the plan policy, so budget rules read before tool docs. */
  const SECTION_ORDER = (() => {
    try {
      return ctx.systemPrompt.getSectionOrder('PLAN_POLICY') - 10
    } catch {
      return 490
    }
  })()

  /** Agent → disposer for its Agent-scoped section, kept so plugin unload cleans up. */
  const sections = new Map()

  /**
   * Give one live Agent the budget rule section, once.
   * @param agent - a live Agent from the registry or from `agent/created`.
   */
  function attachAgent(agent) {
    if (agent === null || agent === undefined) return
    if (sections.has(agent)) return
    const dispose = agent.ctx.effect(() => agent.ctx.systemPrompt.section({
      name: 'policy:token-budget',
      order: SECTION_ORDER,
      text: () => rulesText(agent),
    }))
    sections.set(agent, dispose)
  }

  ctx.effect(() => ctx.on('agent/created', ({ agent }) => { attachAgent(agent) }))

  ctx.effect(() => () => {
    for (const dispose of sections.values()) {
      try {
        dispose()
      } catch {
        // The Agent scope may already be disposed.
      }
    }
    sections.clear()
  })

  ctx.effect(() => ctx.on('agent/pre-step', async ({ agent, turn, signal }, next) => {
    const current = await ready
    if (signal.aborted) return next()
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision

    const state = current.stateOf(agent.session)
    const quota = quotaOf(state)
    if (quota <= 0) return decision

    const turnFlags = flagsFor(agent.session.id, turn)
    // A changed quota starts its own ladder: a tier picked — or an extension
    // granted — mid-turn must be judged against the new limit, not against the
    // thresholds already spent on the old one.
    if (turnFlags.quota !== quota) {
      turnFlags.quota = quota
      turnFlags.warned = false
      turnFlags.full = false
      turnFlags.wrapped = false
    }
    const thisTurn = state.turn === turn ? state.used : 0
    const used = thisTurn + await subagentSpent(agent, turnFlags)
    const percent = (used / quota) * 100

    if (percent >= STOP_PCT) {
      recordNotice(`${clock()} 本轮用量 ${Math.round(percent)}%（${fmt(used)} / ${fmt(quota)}），已到 ${STOP_PCT}% 硬线，在发起下一次请求前停止。本轮计费结束；再发任意一条消息即可开始新的一轮，并重新计数。`, agent.session.id, turn)
      return { kind: 'reject' }
    }

    let text = null
    if (percent >= WRAP_PCT && !turnFlags.wrapped) {
      turnFlags.wrapped = true
      text = [
        '<system-reminder>',
        `Token budget: ${Math.round(percent)}% used (${fmt(used)} of ${fmt(quota)}). Only ${fmt(Math.max(0, quota * (STOP_PCT / 100) - used))} tokens remain before the hard stop at ${STOP_PCT}%.`,
        `Stop starting new work now: finish the current artifact, then answer with the best final result you have. Do not call tools that are not strictly required to deliver the answer.`,
        '</system-reminder>',
      ].join('\n')
      recordNotice(`${clock()} 本轮用量 ${Math.round(percent)}%，已提醒 AI 收尾（硬线 ${STOP_PCT}%）。`, agent.session.id, turn)
    } else if (percent >= WARN_PCT && !turnFlags.warned) {
      // The invitation is the point of the 80% rung, so it outranks the "spent"
      // notice: arriving at or above 100% (a lowered quota, a big step) still
      // gets the invitation, folded into one message.
      turnFlags.warned = true
      const spent = percent >= 100
      if (spent) turnFlags.full = true
      const lines = [
        '<system-reminder>',
        `Token budget: ${Math.round(percent)}% used (${fmt(used)} of ${fmt(quota)}).`,
        spent
          ? `The quota is spent but the turn is not blocked: wrap-up is forced at ${WRAP_PCT}% and the hard stop is at ${STOP_PCT}%.`
          : `If the remaining ${fmt(Math.max(0, quota - used))} is not enough for the rest of the task, call \`${TOOL_NAME}\` now and tell the user what you still need.`,
        spent
          ? `If you still need more budget, call \`${TOOL_NAME}\` now and say what is missing; otherwise answer with the best result you have. This invitation is sent once per budget.`
          : `If it is enough, continue without asking — this reminder is sent once per budget.`,
        `Wrap-up is forced at ${WRAP_PCT}% and the turn stops before the request that would cross ${STOP_PCT}%.`,
        '</system-reminder>',
      ]
      text = lines.join('\n')
    } else if (percent >= 100 && !turnFlags.full) {
      turnFlags.full = true
      text = [
        '<system-reminder>',
        `Token budget: 100% used (${fmt(used)} of ${fmt(quota)}). The quota is spent but only ${WRAP_PCT}% triggers mandatory wrap-up and ${STOP_PCT}% hard-stops the turn. Prefer a short, complete answer over more exploration.`,
        '</system-reminder>',
      ].join('\n')
    }

    if (text === null) return decision
    return { ...decision, messages: [...decision.messages, contextMessage(text)] }
  }))

  ctx.tools.register({
    name: TOOL_NAME,
    description: `Ask the user for more token budget in a turn that has a limit (offered automatically when the turn reaches ${WARN_PCT}%). Shows one card with fixed options: your own suggested amount, +50%, +100%, +300% of the turn's initial quota, unlimited for this turn, or reject. If the user does not answer in time the configured fallback wins. The card is the only way to raise the limit; the turn hard-stops before the request that would cross ${STOP_PCT}% of the current quota. Call it at most once per turn unless a previous grant was exhausted.`,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        suggested: {
          type: 'number',
          description: 'Tokens to ADD to the current quota in your own recommendation. Defaults to the current quota.',
        },
        reason: {
          type: 'string',
          description: 'One short sentence for the user: what is still missing and why the extra budget is needed.',
        },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    isConcurrencySafe: () => false,
    execute: async (args, exec) => {
      const current = await ready
      const agent = exec.agent
      if (agent === undefined) {
        return { status: 'unavailable', reason: 'no live agent owns this call', used: 0, quota: 0 }
      }
      const state = current.stateOf(agent.session)
      const quota = quotaOf(state)
      if (quota <= 0) {
        return { status: 'unlimited', message: 'This turn has no token limit, so no extension is needed.', used: state.used }
      }

      const base = state.limit
      const used = state.used
      const suggestedRaw = Number(args?.suggested)
      const suggested = Number.isFinite(suggestedRaw) && suggestedRaw > 0
        ? Math.round(suggestedRaw)
        : base
      const reason = typeof args?.reason === 'string' ? args.reason.trim().slice(0, 300) : ''
      const half = Math.max(1, Math.round(base * 0.5))
      const triple = Math.max(1, Math.round(base * 3))

      const labels = {
        suggest: `接受 AI 建议：追加 ${fmt(suggested)}`,
        half: `追加初始额度的 50%：+${fmt(half)}`,
        full: `追加初始额度的 100%：+${fmt(base)}`,
        triple: `追加初始额度的 300%：+${fmt(triple)}`,
        unlimited: '本轮不再限制额度',
        reject: '驳回追加，继续按当前额度执行',
      }
      const options = [
        { label: labels.suggest, description: `追加后本轮总额 ${fmt(quota + suggested)}` },
        { label: labels.half, description: `追加后本轮总额 ${fmt(quota + half)}` },
        { label: labels.full, description: `追加后本轮总额 ${fmt(quota + base)}` },
        { label: labels.triple, description: `追加后本轮总额 ${fmt(quota + triple)}` },
        { label: labels.unlimited, description: `否则 ${STOP_PCT}% 时仍会硬性停止` },
        { label: labels.reject, description: `${STOP_PCT}% 时硬性停止本轮` },
      ]

      const timeoutSeconds = Math.max(1, Math.round(num('timeoutSeconds', DEFAULT_TIMEOUT_SECONDS)))
      const request = {
        questions: [{
          id: 'token-budget-extension',
          header: '申请追加 token 预算',
          question: `本轮已用 ${Math.round((used / quota) * 100)}%（${fmt(used)} / ${fmt(quota)}）。是否追加预算？`,
          detail: [
            reason.length > 0 ? reason : null,
            `计费口径：输入 + 输出 + 缓存命中全部相加`,
            `${timeoutSeconds} 秒未选择将自动执行：${autoActionLabel(labels)}`,
            '可跳过；驳回后仍可继续，但会在硬线处停止',
          ].filter(line => line !== null).join(' · '),
          options,
          multiSelect: false,
        }],
        agent,
        signal: exec.signal,
      }

      let answer = null
      let timedOut = false
      try {
        const timed = await ctx.userQuestions.askTimed(request, exec.callId, timeoutSeconds * 1000)
        if (timed.pending === true) timedOut = true
        else answer = timed.answers[0]
      } catch (error) {
        return {
          status: 'unavailable',
          reason: `the confirmation card is unavailable: ${error instanceof Error ? error.message : String(error)}`,
          used,
          quota,
        }
      }

      const auto = timedOut ? pickAutoAction() : null
      const selected = answer === undefined || answer === null ? undefined : (answer.selected?.[0] ?? answer.custom)
      const customAmount = !timedOut && typeof answer?.custom === 'string' ? parseAmount(answer.custom) : null
      const action = timedOut
        ? auto
        : customAmount !== null && customAmount > 0
          ? 'custom'
          : (selected === labels.suggest ? 'suggest'
            : selected === labels.half ? 'half'
              : selected === labels.full ? 'full'
                : selected === labels.triple ? 'triple'
                  : selected === labels.unlimited ? 'unlimited'
                    : 'reject')

      if (timedOut) {
        recordNotice(`${clock()} 申请追加预算 ${timeoutSeconds} 秒未回应，按默认设置执行「${autoActionLabel(labels)}」。`, agent.session.id, state.turn)
      }

      const added = action === 'suggest' ? suggested
        : action === 'custom' ? customAmount
          : action === 'half' ? half
            : action === 'full' ? base
              : action === 'triple' ? triple
                : 0

      if (action === 'unlimited') {
        recordNotice(`${clock()} 用户同意本轮不再限制额度（已用 ${fmt(used)}）。`, agent.session.id, state.turn)
        return {
          status: 'granted',
          unlimited: true,
          quotaBefore: quota,
          quotaAfter: 0,
          used,
          timedOut,
          message: 'The user lifted the limit for this turn. There is no budget to watch until the next turn.',
        }
      }

      if (added <= 0) {
        recordNotice(`${clock()} 用户驳回追加预算（已用 ${fmt(used)} / ${fmt(quota)}）。`, agent.session.id, state.turn)
        return {
          status: 'rejected',
          used,
          quota,
          remaining: Math.max(0, quota - used),
          timedOut,
          message: `The user declined. Continue with the current quota; the turn stops before ${STOP_PCT}%.`,
        }
      }

      const quotaAfter = quota + added
      recordNotice(`${clock()} 追加预算 +${fmt(added)}（${fmt(quota)} → ${fmt(quotaAfter)}，已用 ${fmt(used)}）。`, agent.session.id, state.turn)
      return {
        status: 'granted',
        unlimited: false,
        added,
        quotaBefore: quota,
        quotaAfter,
        used,
        timedOut,
        message: `Budget raised to ${fmt(quotaAfter)} for this turn. You are at ${Math.round((used / quotaAfter) * 100)}% of it.`,
      }
    },
  })

  /**
   * Human label of the configured timeout fallback.
   * @param labels - the card's option labels.
   * @returns the label to show in the card detail.
   */
  function autoActionLabel(labels) {
    const action = pickAutoAction()
    return labels[action] ?? labels.reject
  }

  /** @returns the configured fallback action, always one of {@link FALLBACK_ACTIONS}. */
  function pickAutoAction() {
    const raw = str('autoAction', 'reject')
    return FALLBACK_ACTIONS.includes(raw) ? raw : 'reject'
  }

  ctx.commands.register({
    name: COMMAND_NAME,
    description: `本次输出（一轮）的 token 预算：/token-budget 1M 设定，/token-budget off 取消，留空查看当前值。`,
    handler: ({ agent, rawInput }) => {
      const arg = String(rawInput ?? '').trim()
      if (arg.length === 0) {
        const state = handle === null ? null : handle.stateOf(agent.session)
        const quota = quotaOf(state)
        if (quota <= 0) return { kind: 'success', text: `本轮 token 预算：不限制（累计已用 ${fmt(state === null ? 0 : state.used)}）` }
        return {
          kind: 'success',
          text: `本轮 token 预算：${fmt(quota)}（已用 ${fmt(state.used)}，${Math.round((state.used / quota) * 100)}%）`,
        }
      }
      const amount = parseAmount(arg)
      if (amount === null) {
        return { kind: 'error', text: `无法识别「${arg}」；可用写法：1M、500k、1000000、off` }
      }
      if (amount === 0) return { kind: 'success', text: '本轮 token 预算已取消：不限制。' }
      return { kind: 'success', text: `本轮 token 预算已设为 ${fmt(amount)}；每轮结束时重新计数，选择保留。` }
    },
  })

  await ready

  // Agents that were already live when this plugin mounted never emit
  // `agent/created` again, so attach their rule section here.
  const registry = ctx.get('agents')
  if (registry !== undefined) {
    for (const agent of registry.list()) attachAgent(agent)
  }
}
