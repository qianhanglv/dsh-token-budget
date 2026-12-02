# Token Budget for DSH

> A per-turn token ceiling for DeepSeek Harness: visible while you work, negotiable by the model, hard-stopped at 125%.

[简体中文](README-zhcn.md) · English

![The composer control and its tier menu](docs/preview.svg)

## Why

An agent turn has no fixed price. It runs as a sequence of steps, and every step re-sends the whole conversation, so one turn costs roughly `steps × context size`. The footer of a session tells you what a turn cost *after* it is over; nothing tells you, or the model, what it is spending while it works.

This plugin puts a ceiling in the composer, shows the running total next to it, tells the model the rules before its first request, and ends the turn before it spends past what was agreed.

## What it does

- **Composer control.** A pill to the right of the workspace-permission control shows `30M · 64%`, coloured from 80% and red from 120%. Between turns it shows only the tier, because a finished turn leaves no usage behind.
- **Tiers.** The default ladder is `1M / 5M / 10M / 30M / 50M / 100M / 300M`, plus "no limit"; both the ladder and the starting tier for new Sessions are editable.
- **The ladder itself:**

  | Threshold | What happens |
  |---|---|
  | 80% | one reminder, sent to the model once per budget; from then on it may call `request_token_budget` |
  | 100% | a "quota spent" reminder, nothing is blocked yet |
  | 120% | a wrap-up warning: stop starting new work, deliver the answer |
  | 125% | the turn is ended before the next model request |

- **Extension card.** `request_token_budget` opens one card with fixed options: the model's own suggestion, +50%, +100%, and +300% of the initial quota, unlimited for this turn, or decline. If nobody answers in time the configured fallback runs; if the user picks "Take time" the countdown pauses and the card waits.
- **A changed tier restarts its ladder.** Switching tiers mid-turn, granting an extension, or lowering the quota re-evaluates against the new limit, so a tier set at or below what the turn already used invites the model to ask right away instead of waiting for usage to grow.
- **Guard rails in the menu.** Selecting a tier that would stop the running turn asks once before switching, and the menu marks such tiers in red.
- **Notices.** Budget events that would otherwise be invisible (a hard stop, an auto-answered card, a granted extension) appear above the composer, grouped by turn, with older turns folded into a history line.
- **Per-Session.** The selected tier lives in the Session log, so it survives reload, resume, and fork; usage is counted per turn and never carries into the next one.

## Accounting

A model step reports four disjoint buckets, and all four are summed:

| Bucket | Counted |
|---|---|
| uncached input | yes |
| output | yes |
| cache reads | yes |
| cache writes | yes |

Because every step re-sends the conversation, cache reads dominate a normal turn — often over 90% of the raw total. Whether they are counted changes what `1M` means by an order of magnitude; this plugin counts them, matching the token figure the session footer shows. Money is not modelled: there is no price table and no currency conversion.

## Install

**From the plugin index.** Turn on the experimental **Custom plugin indexes** bundle (Plugins → Experimental plugins), then add this index source under **Plugins → Discover → Index sources**:

```
https://qianhanglv.github.io/dsh-token-budget/market/index.json
```

**From npm.** **Plugins → Add plugin → Install a third-party plugin**, then enter:

```
@qianhanglv/dsh-token-budget@1.0.1
```

**From a local checkout.** Clone this directory somewhere permanent, run `pnpm install` inside it, then choose that directory in **Plugins → Add plugin** and enable the bundle.

The index served to DSH lives in [`market/index.json`](market/index.json); GitHub Pages publishes this directory as-is.

The bundle's `cordis.patch.yml` inserts one Host row (`token-budget`); the Client half registers the composer control and leaves the page alone otherwise.

Built against DeepSeek Harness 0.2.x. The Host half needs the `tools`, `systemPrompt`, `userQuestions`, `sessionProjections`, and `commands` services; without them the row stays inactive instead of failing.

## Settings

| Field | Meaning | Default |
|---|---|---|
| Tiers | the ladder shown in the menu; `1M`, `500k`, and `1000000` all parse | `1M, 5M, 10M, 30M, 50M, 100M, 300M` |
| Default tier | the ceiling a Session starts with when it never picked one | no limit |
| Extension timeout | seconds before the fallback action runs | 30 |
| Fallback action | what a timed-out card does: the model's suggestion, +50%, +100%, +300%, unlimited, or decline | decline |
| Subagent usage | `exclude` counts only this Session; `include` also counts live descendant Sessions of this turn | exclude |

## Known limits

- **A quota change re-arms the ladder.** Lowering a tier, or granting an extension, re-evaluates the 80/100/120% rungs against the new quota, so the invitation can arrive again within the same turn. If the change leaves usage at or above 125% of the new quota, the turn stops instead of inviting — no extension could rescue it.
- **Checks land on step boundaries.** Usage is only known after a model reply finishes, so a single step can jump from 95% to 127%; the 100% and 120% reminders are not guaranteed to appear before a stop.
- **Tools issued in the crossing step still run.** The stop happens before the *next* request, not in the middle of a step that was already approved.
- **A hard stop has no error row.** The turn simply ends; the notice above the composer explains why and says that any new message starts a fresh turn.
- **The extension card is the only way to raise a limit**, and the built-in card offers buttons rather than a dropdown; amounts typed into its text field are parsed too.
- **Subagents are not counted by default.** Their Sessions are separate logs, and counting them makes the budget less predictable.
- **A tier picked mid-turn applies immediately.** Choose a tier at or below what the turn has already used and the turn stops at the next step — the menu asks before doing that.

## License

MIT
