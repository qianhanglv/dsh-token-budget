/**
 * Browser half of dsh-token-budget.
 *
 * Adds three surfaces:
 *   - the per-Session limit control in `conversation.input.left`, right after the
 *     workspace/permission control, with a live percentage from the Host projection;
 *   - the notices strip in `conversation.composer.dock` for events the user would
 *     otherwise not see (hard stop, auto-answered extension, granted budget);
 *   - the configuration page on the bundle's page in the Plugins view.
 *
 * The control never keeps its own copy of the budget: the selected tier is a
 * `/token-budget` command (durable in the Session log) and the numbers come from
 * the `tokenBudget` Session projection.
 */

window.__ModuleLoader__.load({
  id: '@qianhanglv/dsh-token-budget',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    /** Locale namespace registered by this module. */
    const NS = 'tokenBudget'

    /** Settings namespace: the Host row id declared by the bundle patch. */
    const ENTRY_ID = 'token-budget'

    /** Keyed by the bundle's package name on its Plugins page. */
    const BUNDLE = '@qianhanglv/dsh-token-budget'

    /** Matches BUILTIN_TIERS in index.js. */
    const BUILTIN_TIERS = '1M, 5M, 10M, 30M, 50M, 100M, 300M'

    /** Matches FALLBACK_ACTIONS in index.js. */
    const FALLBACK_ACTIONS = ['suggest', 'half', 'full', 'triple', 'unlimited', 'reject']

    const zh = {
      'control.unlimited': '不限制',
      'control.title': '本轮 token 预算',
      'control.hint': '选择后对当前会话的每一轮生效；每轮重新计数。',
      'control.none': '不限制（默认）',
      'control.failed': '无法设置：',
      'control.spent': '已用完',
      'noticeTitle': '预算提醒',
      'noticeClear': '清除',
      'noticeCount': '共 {n} 条',
      'noticeHistory': '历史 {n} 条',
      'noticeHistoryHide': '收起历史',
      'confirm.kill': '本轮已用 {used}，切到 {label} 会在下一步立即停止本轮。',
      'confirm.ok': '仍然切换',
      'confirm.cancel': '取消',
      'settings.title': '档位',
      'settings.hint': '用逗号或空格分隔，可写 1M、500k、1000000。下拉框始终额外提供“不限制”。',
      'settings.defaultTier': '新会话默认档位',
      'settings.defaultTierHint': '没有手动选过档位的会话按这里开始；手动选择永远优先。',
      'settings.defaultNone': '不限制（默认）',
      'menu.used': '本轮已用',
      'menu.stopNow': '会立即停止',
      'menu.over': '已超',
      'settings.timeout': '申请追加的超时',
      'settings.timeoutSuffix': '秒',
      'settings.timeoutHint': '超时后按下面的默认动作执行，不再等待。',
      'settings.auto': '超时默认动作',
      'settings.subagents': '子代理消耗',
      'settings.subagentsHint': '计入=把本轮派生的子代理会话消耗也算进预算（更接近真实花费，但更不可预测）。',
      'settings.subagentsExclude': '不计入（默认）',
      'settings.subagentsInclude': '计入',
      'settings.ladder': '固定阈值',
      'settings.ladderText': '80% 提醒一次并可申请追加 · 100% 已用完提醒 · 120% 收尾警告 · 125% 硬性停止',
      'settings.save': '保存',
      'settings.saved': '已保存',
      'settings.unsaved': '有未保存的修改',
      'settings.invalid': '档位格式无法识别，请检查后重试。',
      'settings.loading': '正在读取当前设置…',
      'settings.unavailable': '无法读取该插件的配置：可能是设置服务未就绪，或当前配置文件不可写。',
      'settings.readOnly': '当前配置文件为只读，无法保存。',
      'settings.refused': 'Host 没有接受这个值。',
      'action.suggest': '接受 AI 建议的额度',
      'action.half': '追加初始额度的 50%',
      'action.full': '追加初始额度的 100%',
      'action.triple': '追加初始额度的 300%',
      'action.unlimited': '本轮不再限制',
      'action.reject': '驳回追加',
    }

    const en = {
      'control.unlimited': 'No limit',
      'control.title': 'Token budget for this turn',
      'control.hint': 'Applies to every turn of this Session; usage resets each turn.',
      'control.none': 'No limit (default)',
      'control.failed': 'Could not set: ',
      'control.spent': 'spent',
      'noticeTitle': 'Budget notices',
      'noticeClear': 'Clear',
      'noticeCount': '{n} total',
      'noticeHistory': 'History ({n})',
      'noticeHistoryHide': 'Hide history',
      'confirm.kill': 'This turn already used {used}; switching to {label} stops it at the next step.',
      'confirm.ok': 'Switch anyway',
      'confirm.cancel': 'Cancel',
      'settings.title': 'Tiers',
      'settings.hint': 'Comma or space separated; 1M, 500k, and 1000000 all work. The dropdown always offers "no limit" as well.',
      'settings.defaultTier': 'Default tier for new Sessions',
      'settings.defaultTierHint': 'Sessions that never picked a tier start here; a manual choice always wins.',
      'settings.defaultNone': 'No limit (default)',
      'menu.used': 'Used this turn',
      'menu.stopNow': 'stops immediately',
      'menu.over': 'over',
      'settings.timeout': 'Extension card timeout',
      'settings.timeoutSuffix': 's',
      'settings.timeoutHint': 'When it expires the default action below runs.',
      'settings.auto': 'Default action',
      'settings.subagents': 'Subagent usage',
      'settings.subagentsHint': 'Counted = live descendant Sessions of this turn also count (closer to the real bill, less predictable).',
      'settings.subagentsExclude': 'Not counted (default)',
      'settings.subagentsInclude': 'Counted',
      'settings.ladder': 'Fixed ladder',
      'settings.ladderText': '80% one reminder and the extension option · 100% spent reminder · 120% wrap-up warning · 125% hard stop',
      'settings.save': 'Save',
      'settings.saved': 'Saved',
      'settings.unsaved': 'Unsaved changes',
      'settings.invalid': 'That tier list cannot be read; check it and try again.',
      'settings.loading': 'Reading the current value…',
      'settings.unavailable': 'Cannot read this plugin configuration: the settings service is unavailable or the profile is read-only.',
      'settings.readOnly': 'This profile stores settings read-only.',
      'settings.refused': 'The Host did not accept that value.',
      'action.suggest': 'Accept the AI suggestion',
      'action.half': 'Add 50% of the initial quota',
      'action.full': 'Add 100% of the initial quota',
      'action.triple': 'Add 300% of the initial quota',
      'action.unlimited': 'No limit for this turn',
      'action.reject': 'Decline',
    }

    const GAP = 12
    const LABEL_WIDTH = 118
    const stack = { display: 'flex', flexDirection: 'column', gap: 16, padding: '12px 0' }
    const field = { display: 'flex', flexDirection: 'column', gap: 6 }
    const row = { display: 'flex', alignItems: 'center', gap: GAP }
    const label = {
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 13,
      width: LABEL_WIDTH,
      flex: `0 0 ${LABEL_WIDTH}px`,
    }
    const hint = { color: 'var(--dsw-alias-label-caption)', fontSize: 12, margin: 0 }
    const note = { ...hint, marginLeft: LABEL_WIDTH + GAP }
    const control = {
      font: 'inherit',
      color: 'var(--dsw-alias-label-primary)',
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 6,
      padding: '4px 8px',
      boxSizing: 'border-box',
    }
    const button = {
      font: 'inherit',
      fontSize: 12,
      color: 'var(--dsw-alias-label-primary)',
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 6,
      padding: '4px 10px',
      cursor: 'pointer',
    }
    const errorText = { ...hint, color: 'var(--dsw-alias-state-error-primary)' }

    /** Compact trigger inside the composer tool row. */
    const trigger = {
      font: 'inherit',
      fontSize: 12,
      lineHeight: '20px',
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      height: 26,
      padding: '0 8px',
      borderRadius: 6,
      border: '1px solid transparent',
      background: 'transparent',
      color: 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    }

    /** Floating tier menu; fixed because the docked composer clips absolute children. */
    const menu = {
      position: 'fixed',
      zIndex: 60,
      minWidth: 220,
      maxHeight: 380,
      overflowY: 'auto',
      padding: 6,
      borderRadius: 10,
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l2)',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)',
      display: 'flex',
      flexDirection: 'column',
      gap: 2,
    }
    const menuItem = {
      font: 'inherit',
      fontSize: 12,
      textAlign: 'left',
      padding: '6px 8px',
      borderRadius: 6,
      border: 'none',
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      cursor: 'pointer',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    }
    const strip = {
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      width: '100%',
      maxWidth: 'var(--dsh-composer-card-max-width)',
      padding: '8px 12px',
      margin: '0 auto 6px',
      boxSizing: 'border-box',
      background: 'var(--dsw-alias-bg-layer-1)',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 10,
    }
    const stripHead = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }
    const noticeBody = { display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto', maxHeight: 132 }
    const stripTitle = { ...hint, fontWeight: 600, margin: 0 }
    const stripLine = { ...hint, margin: 0, fontSize: 12, lineHeight: 1.4 }

    /**
     * Format a token count for a control label.
     * @param value - token count.
     * @returns `950`, `12.5K`, `1.5M`.
     */
    function fmt(value) {
      const n = Math.max(0, Math.round(Number(value) || 0))
      if (n < 1000) return String(n)
      if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}K`
      return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, '')}M`
    }

    /**
     * Parse a ladder entry the way the Host does.
     * @param text - raw entry.
     * @returns the token count, `0` for unlimited, or `null`.
     */
    function parseAmount(text) {
      const raw = String(text ?? '').trim().toLowerCase().replace(/[_,\s]/g, '')
      if (raw.length === 0) return null
      if (['off', '0', '∞', 'unlimited', 'none'].includes(raw)) return 0
      const match = /^([0-9]*\.?[0-9]+)([kmw])?$/.exec(raw)
      if (match === null) return null
      const factor = match[2] === 'k' ? 1_000 : match[2] === 'm' ? 1_000_000 : match[2] === 'w' ? 10_000 : 1
      return Math.round(Number(match[1]) * factor)
    }

    /**
     * Render one stored tier into the value the command accepts.
     * @param value - token count.
     * @returns a command argument such as `1000000`.
     */
    function commandArg(value) {
      return value <= 0 ? 'off' : String(value)
    }

    /**
     * Subscribe to a Host config form's accepted snapshot.
     * @param form - the ConfigForm for this row, or undefined.
     * @returns the current snapshot, or undefined.
     */
    function useSnapshot(form) {
      const subscribe = React.useCallback(
        listener => (form === undefined ? () => {} : form.subscribe(listener)),
        [form],
      )
      const read = React.useCallback(
        () => (form === undefined ? undefined : form.getSnapshot()),
        [form],
      )
      return React.useSyncExternalStore(subscribe, read, read)
    }

    /**
     * Read the ladder the settings hold.
     * @param form - the ConfigForm, or undefined while unavailable.
     * @returns parsed tiers in display order.
     */
    function tiersOf(form) {
      const snapshot = form === undefined ? undefined : form.getSnapshot()
      const values = snapshot === undefined ? {} : snapshot.value ?? {}
      const raw = typeof values.tiers === 'string' && values.tiers.trim().length > 0 ? values.tiers : BUILTIN_TIERS
      const parsed = raw.split(/[,，;；\s]+/).map(parseAmount).filter(value => value !== null)
      return parsed.length > 0 ? parsed : BUILTIN_TIERS.split(/,\s*/).map(parseAmount)
    }

    /**
     * Whether a value is one of the offered tiers.
     * @param tiers - parsed ladder.
     * @param value - token count.
     * @returns whether the ladder offers it.
     */
    function tierLabel(tiers, value) {
      return `${fmt(value)}`
    }

    /**
     * Per-Session limit control plus its tier menu.
     * @param props - slot props (sessionId, useProjection, t) and this module's injected face.
     */
    function BudgetControl(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const projection = props.useProjection === undefined ? undefined : props.useProjection('tokenBudget')
      const view = projection ?? null
      const form = props.form
      const snapshot = useSnapshot(form)
      const values = snapshot === undefined ? {} : snapshot.value ?? {}
      const rawTiers = typeof values.tiers === 'string' && values.tiers.trim().length > 0 ? values.tiers : ''
      const tiers = React.useMemo(() => tiersOf(form), [rawTiers, form])

      const [open, setOpen] = React.useState(false)
      const [rect, setRect] = React.useState(null)
      const [failure, setFailure] = React.useState('')
      /** A selection that would stop the running turn needs a second click. */
      const [pending, setPending] = React.useState(null)
      const buttonRef = React.useRef(null)

      const unlimited = view === null ? true : view.unlimited === true
      const live = view === null ? false : view.live === true
      const percent = view === null ? 0 : Number(view.percent) || 0
      const used = view === null ? 0 : Number(view.used) || 0
      const quota = view === null ? 0 : Number(view.quota) || 0

      const tone = unlimited
        ? 'var(--dsw-alias-label-secondary)'
        : percent >= 120
          ? 'var(--dsw-alias-state-error-primary)'
          : percent >= 80
            ? 'var(--dsw-alias-state-warning-primary)'
            : 'var(--dsw-alias-label-secondary)'
      // Between turns there is nothing to report: the coming turn starts from
      // zero, so the control shows the quota alone.
      const labelText = unlimited
        ? t('control.unlimited')
        : live ? `${fmt(quota)} · ${percent}%` : fmt(quota)

      const close = () => {
        setOpen(false)
        setRect(null)
        setPending(null)
      }

      const pick = async (value) => {
        close()
        setFailure('')
        if (typeof props.select !== 'function') {
          setFailure('the Host command bridge is unavailable')
          return
        }
        const error = await props.select(commandArg(value))
        if (typeof error === 'string' && error.length > 0) setFailure(error)
      }

      const toggle = () => {
        if (open) {
          close()
          return
        }
        const node = buttonRef.current
        setRect(node === null ? null : node.getBoundingClientRect())
        setOpen(true)
      }

      React.useEffect(() => {
        if (!open) return undefined
        const onDown = event => {
          if (event.target instanceof Element
            && (event.target.closest('[data-token-budget-menu]') !== null
              || event.target.closest('[data-token-budget-trigger]') !== null)) return
          close()
        }
        const onKey = event => {
          if (event.key === 'Escape') close()
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDown)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])

      const items = []
      items.push({ key: 'off', value: 0, label: t('control.none'), active: unlimited })
      for (const value of tiers) {
        if (!(value > 0)) continue
        if (items.some(item => item.value === value)) continue
        const ratio = live ? used / value : 0
        const danger = live && ratio >= 1.25
        const caution = live && ratio >= 1
        const suffix = danger ? ` · ${t('menu.stopNow')}` : caution ? ` · ${t('menu.over')}` : ''
        items.push({
          key: `tier-${value}`,
          value,
          label: `${tierLabel(tiers, value)}${suffix}`,
          active: !unlimited && quota === value,
          danger,
          caution,
        })
      }

      const menuNode = open && rect !== null
        ? ReactDOM.createPortal(
          h('div', {
            style: { ...menu, left: Math.round(rect.left), bottom: Math.round(window.innerHeight - rect.top + 6) },
            role: 'listbox',
            'data-token-budget-menu': 'true',
            'aria-label': t('control.title'),
          },
            h('div', { style: { ...stripHead, padding: '4px 8px 6px' } },
              h('span', { style: stripTitle }, t('control.title')),
              live ? h('span', { style: { ...stripLine, fontSize: 11 } }, `${t('menu.used')} ${fmt(used)}`) : null),
            pending === null ? items.map(item => h('button', {
              key: item.key,
              type: 'button',
              role: 'option',
              'aria-selected': item.active,
              style: {
                ...menuItem,
                background: item.active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                color: item.danger
                  ? 'var(--dsw-alias-state-error-primary)'
                  : item.caution ? 'var(--dsw-alias-state-warning-primary)' : 'var(--dsw-alias-label-primary)',
              },
              onClick: () => {
                if (item.danger) {
                  setPending({ value: item.value, label: item.label })
                  return
                }
                void pick(item.value)
              },
            },
              h('span', {}, item.label),
              item.active ? h('span', { style: { color: 'var(--dsw-alias-label-caption)' } }, '✓') : null))
              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '4px 8px 6px' } },
                h('p', { style: { ...stripLine, color: 'var(--dsw-alias-state-error-primary)' } },
                  t('confirm.kill').replace('{used}', fmt(used)).replace('{label}', pending === null ? '' : pending.label)),
                h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
                  h('button', {
                    type: 'button',
                    style: button,
                    onClick: () => { setPending(null) },
                  }, t('confirm.cancel')),
                  h('button', {
                    type: 'button',
                    style: { ...button, color: 'var(--dsw-alias-state-error-primary)' },
                    onClick: () => {
                      const chosen = pending === null ? null : pending.value
                      setPending(null)
                      if (chosen !== null) void pick(chosen)
                    },
                  }, t('confirm.ok')))),
            h('div', { style: { ...stripLine, padding: '6px 8px 2px', borderTop: '1px solid var(--dsw-alias-border-l1)' } },
              t('control.hint'))),
          document.body,
        )
        : null

      return h('span', { style: { display: 'inline-flex', flexDirection: 'column' } },
        h('button', {
          ref: buttonRef,
          type: 'button',
          style: { ...trigger, color: tone },
          title: `${t('control.title')}：${unlimited
            ? t('control.unlimited')
            : live ? `${fmt(used)} / ${fmt(quota)}` : `${fmt(quota)}（本轮尚未开始）`}`,
          'aria-haspopup': 'listbox',
          'aria-expanded': open,
          'data-token-budget-trigger': 'true',
          onMouseDown: event => { event.preventDefault() },
          onClick: toggle,
        },
          h('span', { 'aria-hidden': true }, '◔'),
          h('span', {}, labelText)),
        menuNode,
        failure.length > 0 ? h('span', { style: { ...errorText, fontSize: 11 } }, `${t('control.failed')}${failure}`) : null)
    }

    /**
     * Parse the stored notice list.
     * @param raw - stored JSON string.
     * @returns notices, oldest first.
     */
    function parseNotices(raw) {
      if (typeof raw !== 'string' || raw.trim().length === 0) return []
      try {
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed
          .filter(item => item !== null && typeof item === 'object' && typeof item.text === 'string')
          .sort((left, right) => Number(left.id) - Number(right.id))
      } catch {
        return []
      }
    }

    /**
     * Strip above the composer listing budget events the user would otherwise miss.
     * @param props - slot props plus the Host config form.
     */
    function NoticeStrip(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const form = props.form
      const snapshot = useSnapshot(form)
      const sessionId = String(props.sessionId ?? '')
      const raw = snapshot === undefined ? '' : (snapshot.value ?? {}).notices
      // Notices written before this field existed carry no Session and stay
      // visible everywhere until cleared.
      const own = parseNotices(raw).filter(notice => notice.session === undefined || String(notice.session) === sessionId)
      const bodyRef = React.useRef(null)
      const [showHistory, setShowHistory] = React.useState(false)

      // "This turn" means the most recent turn present in this Session's notices,
      // so the line that matters stays on top and older turns fold away.
      const latestTurn = own.reduce((max, notice) => Math.max(max, Number(notice.turn) || 0), 0)
      const current = own.filter(notice => (Number(notice.turn) || 0) === latestTurn)
      const history = own.filter(notice => (Number(notice.turn) || 0) !== latestTurn).reverse()

      // A new notice lands at the bottom of the scroll area; keep it visible even
      // when older ones already overflow.
      React.useEffect(() => {
        const node = bodyRef.current
        if (node !== null) node.scrollTop = node.scrollHeight
      }, [own.length])

      if (own.length === 0) return null

      const clear = () => {
        if (form === undefined || typeof form.mutate !== 'function') return
        const kept = parseNotices(raw).filter(notice => notice.session !== undefined && String(notice.session) !== sessionId)
        Promise.resolve(form.mutate([{ op: 'set', path: ['notices'], value: kept.length === 0 ? '' : JSON.stringify(kept) }], snapshot.revision))
          .catch(() => {})
      }

      return h('div', { style: strip, role: 'status' },
        h('div', { style: stripHead },
          h('span', { style: stripTitle }, t('noticeTitle')),
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
            own.length > 1
              ? h('span', { style: { ...stripLine, fontSize: 11 } }, t('noticeCount').replace('{n}', String(own.length)))
              : null,
            h('button', {
              type: 'button',
              style: { ...button, padding: '0 6px', fontSize: 11, lineHeight: '18px' },
              onClick: clear,
            }, t('noticeClear')))),
        h('div', { ref: bodyRef, style: noticeBody },
          current.map(notice => h('p', { key: notice.id ?? notice.text, style: stripLine }, notice.text)),
          history.length > 0
            ? h('button', {
              type: 'button',
              style: {
                ...stripLine,
                padding: '2px 0',
                border: 'none',
                background: 'transparent',
                textAlign: 'left',
                cursor: 'pointer',
                color: 'var(--dsw-alias-label-caption)',
              },
              onClick: () => { setShowHistory(value => !value) },
            }, showHistory ? t('noticeHistoryHide') : t('noticeHistory').replace('{n}', String(history.length)))
            : null,
          showHistory
            ? history.map(notice => h('p', {
              key: notice.id ?? notice.text,
              style: { ...stripLine, opacity: 0.72 },
            }, notice.text))
            : null))
    }

    /**
     * Bundle configuration page: the ladder, the timed fallback, and subagent accounting.
     * @param props - slot props plus the Host config form.
     */
    function SettingsPage(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const form = props.form
      const snapshot = useSnapshot(form)
      const [draftTiers, setDraftTiers] = React.useState('')
      const [draftTimeout, setDraftTimeout] = React.useState('30')
      const [message, setMessage] = React.useState('')
      const [refused, setRefused] = React.useState(false)

      const values = snapshot === undefined ? {} : snapshot.value ?? {}
      const storedTiers = typeof values.tiers === 'string' && values.tiers.trim().length > 0 ? values.tiers : BUILTIN_TIERS
      const storedTimeout = typeof values.timeoutSeconds === 'number' ? String(values.timeoutSeconds) : '30'
      const storedDefault = typeof values.defaultTier === 'string' ? values.defaultTier : ''
      const defaultParsed = parseAmount(storedDefault) ?? 0
      const defaultChoices = tiersOf(form).filter(value => value > 0)
      if (defaultParsed > 0 && !defaultChoices.includes(defaultParsed)) defaultChoices.push(defaultParsed)
      const autoAction = FALLBACK_ACTIONS.includes(values.autoAction) ? values.autoAction : 'reject'
      const subagents = values.subagents === 'include' ? 'include' : 'exclude'

      React.useEffect(() => { setDraftTiers(storedTiers) }, [storedTiers])
      React.useEffect(() => { setDraftTimeout(storedTimeout) }, [storedTimeout])

      if (snapshot === undefined) return h('p', { style: hint }, t('settings.unavailable'))
      if (snapshot.status === 'loading') return h('p', { style: hint }, t('settings.loading'))
      if (snapshot.status === 'unavailable') return h('p', { style: hint }, t('settings.unavailable'))
      const readOnly = snapshot.writable !== true

      // The bundle page asks for a one-line summary in list views; the form only
      // belongs to the page view.
      if (props.view === 'summary') {
        const ladder = (typeof values.tiers === 'string' && values.tiers.trim().length > 0 ? values.tiers : BUILTIN_TIERS)
        return h('span', { style: hint }, `${ladder} · ${autoAction} · ${subagents}`)
      }

      const commit = (field_, next) => {
        setRefused(false)
        setMessage('')
        if (form === undefined || typeof form.mutate !== 'function') { setRefused(true); return }
        Promise.resolve(form.mutate([{ op: 'set', path: [field_], value: next }], snapshot.revision))
          .then(accepted => { if (accepted !== true) setRefused(true) }, () => setRefused(true))
      }

      const dirty = draftTiers !== storedTiers
      const save = () => {
        const parsed = draftTiers.split(/[,，;；\s]+/).map(parseAmount).filter(value => value !== null)
        if (parsed.length === 0) { setMessage(t('settings.invalid')); return }
        setMessage(t('settings.saved'))
        commit('tiers', draftTiers.trim())
      }

      return h('div', { style: stack },
        h('div', { style: field },
          h('div', { style: row },
            h('label', { style: label, htmlFor: 'token-budget-tiers' }, t('settings.title')),
            h('input', {
              id: 'token-budget-tiers',
              type: 'text',
              style: { ...control, width: 360, maxWidth: '100%' },
              value: draftTiers,
              disabled: readOnly,
              onChange: event => { setDraftTiers(event.currentTarget.value) },
              onKeyDown: event => { if (event.key === 'Enter') { event.preventDefault(); save() } },
            }),
            h('button', {
              type: 'button',
              style: { ...button, opacity: dirty && !readOnly ? 1 : 0.5 },
              disabled: readOnly || !dirty,
              onClick: save,
            }, t('settings.save')),
            h('span', { style: hint }, dirty ? t('settings.unsaved') : message)),
          h('p', { style: note }, t('settings.hint'))),

        h('div', { style: field },
          h('div', { style: row },
            h('label', { style: label, htmlFor: 'token-budget-default' }, t('settings.defaultTier')),
            h('select', {
              id: 'token-budget-default',
              style: { ...control, width: 200 },
              value: String(defaultParsed),
              disabled: readOnly,
              onChange: event => {
                const next = event.currentTarget.value
                commit('defaultTier', next === '0' ? '' : next)
              },
            },
              h('option', { value: '0' }, t('settings.defaultNone')),
              defaultChoices.map(value => h('option', { key: value, value: String(value) }, fmt(value))))),
          h('p', { style: note }, t('settings.defaultTierHint'))),

        h('div', { style: field },
          h('div', { style: row },
            h('label', { style: label, htmlFor: 'token-budget-timeout' }, t('settings.timeout')),
            h('input', {
              id: 'token-budget-timeout',
              type: 'number',
              min: 1,
              max: 3600,
              style: { ...control, width: 90 },
              value: draftTimeout,
              disabled: readOnly,
              onChange: event => { setDraftTimeout(event.currentTarget.value) },
              onBlur: () => {
                const parsed = Math.round(Number(draftTimeout))
                if (!Number.isFinite(parsed) || parsed < 1) { setDraftTimeout(storedTimeout); return }
                if (String(parsed) !== storedTimeout) commit('timeoutSeconds', parsed)
              },
            }),
            h('span', { style: hint }, t('settings.timeoutSuffix'))),
          h('p', { style: note }, t('settings.timeoutHint'))),

        h('div', { style: field },
          h('div', { style: row },
            h('label', { style: label, htmlFor: 'token-budget-auto' }, t('settings.auto')),
            h('select', {
              id: 'token-budget-auto',
              style: { ...control, width: 240 },
              value: autoAction,
              disabled: readOnly,
              onChange: event => { commit('autoAction', event.currentTarget.value) },
            }, FALLBACK_ACTIONS.map(action => h('option', { key: action, value: action }, t(`action.${action}`)))))),

        h('div', { style: field },
          h('div', { style: row },
            h('label', { style: label, htmlFor: 'token-budget-subagents' }, t('settings.subagents')),
            h('select', {
              id: 'token-budget-subagents',
              style: { ...control, width: 240 },
              value: subagents,
              disabled: readOnly,
              onChange: event => { commit('subagents', event.currentTarget.value) },
            },
              h('option', { value: 'exclude' }, t('settings.subagentsExclude')),
              h('option', { value: 'include' }, t('settings.subagentsInclude')))),
          h('p', { style: note }, t('settings.subagentsHint'))),

        h('div', { style: field },
          h('div', { style: row },
            h('span', { style: label }, t('settings.ladder')),
            h('span', { style: hint }, t('settings.ladderText')))),

        readOnly ? h('p', { style: note }, t('settings.readOnly')) : null,
        refused ? h('p', { style: { ...errorText, marginLeft: LABEL_WIDTH + GAP } }, t('settings.refused')) : null)
    }

    return {
      inject: ['slots', 'remote', 'remote.commands', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }))

        /** The Host row's ConfigForm, resolved once the settings service is available. */
        let form
        ctx.inject(['configForms'], (child) => {
          try {
            form = child.configForms.get(ENTRY_ID)
          } catch {
            form = undefined
          }

          child.effect(() => child.slots.inject('conversation.input.dock', () => child.slots.register({
            name: 'conversation.input.dock',
            id: 'token-budget-notice',
            order: 11,
            locale: NS,
          }, props => h(NoticeStrip, { ...props, form }))))

          child.effect(() => child.slots.inject('conversation.input.left', () => child.slots.register({
            name: 'conversation.input.left',
            id: 'token-budget',
            order: 10,
            locale: NS,
            inject: sessionId => ({
              form,
              select: async (value) => {
                // Failure strings stay English (error-surface policy: not localized).
                const result = await ctx.remote.commands.execute(sessionId, `/token-budget ${value}`, [])
                if (!result.ok) return `${result.error.message} (${result.error.code})`
                if (result.value === undefined) return `unknown command: /token-budget ${value}`
                if (result.value.result.kind === 'error') return result.value.result.text
                return null
              },
            }),
          }, BudgetControl)))
        })

        ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: BUNDLE,
          locale: NS,
        }, props => h(SettingsPage, { ...props, form }))))
      },
    }
  },
})
