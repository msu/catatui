# Feature: compaction while idle

CatChat CLI compacts the context when the student is away, so the next prompt does not wait for a compaction. The code is in `src/catchat/idle-compact.ts`. Only the CatChat CLI command loads it (`CATCHAT_CLI=1`), also in the desktop app.

## Behavior

- When pi is idle (`agent_settled`), a timer starts. A new prompt (`input`), a new run (`agent_start`), or a session change (`session_shutdown`) stops it.
- When the timer ends, if pi is idle and the context is at or above the limit, CatChat CLI calls `ctx.compact()`.
- During the compaction, the status `idle-compact` is "Compacting while idle...". After it, a notice gives the context percent before and after.
- If the compaction stops, or there is nothing to compact, there is no notice. Other errors show a notice.
- After a compaction, pi does not know the token count until the next response. So the timer does not compact again.
- A change to a model with a smaller context window: if the context is more than 75% of the new window (`switchLimit`), CatChat CLI compacts at once. The status `switch-compact` is "Compacting for the new model...", and a notice gives the size of the chat. The desktop app waits for this compaction before it sends a prompt. The idle setting does not apply to it.

## Setting

`idleCompaction` in `~/.catchat/catchat.json` (`settings.ts`). CatChat CLI reads the file each time pi is idle, so a change is active at once. The desktop app Settings window changes it ("Compaction while idle": on or off, "After (minutes)", and "When the context is at (%)").

```json
{ "idleCompaction": { "enabled": true, "minutes": 10, "percent": 50 } }
```

- Defaults: on, 10 minutes, 50% of the context window. These numbers are a first guess.
- `false` or `"enabled": false` turns it off. A bad value uses the default. `minutes` must be more than 0 and at most 1440. `percent` must be more than 0 and at most 100.

## Prompts during the compaction

- Terminal: pi keeps the prompt and sends it after the compaction.
- RPC (desktop app): pi refuses a prompt during a compaction. If the `idle-compact` status is set, the app sends `abort` first, then the prompt. The abort stops the compaction, and the context stays as it was.

## Decisions

- The limit (50%): a compaction loses detail. Below the limit, the context is not a problem.
- Each CatChat Desktop project has its own CatChat CLI process, so each idle project can compact. The limit keeps this rare.
- If the student does not come back, the summary request is wasted CatChat time.

## In the desktop app

- pi's own compactions (`compaction_start`, reason `threshold` or `overflow`) show "Compacting the chat, so that it fits the model" with a timer in the Working line, with no stall warning and no "Stop and Retry". A compaction before a prompt runs before `agent_start`, so this is the only sign of it.
- A message that the student sends during that compaction waits in the queue, because pi counts as busy.
- A failed automatic compaction shows "Compaction failed". A manual compaction (`/compact`, idle compaction) shows its own errors.
- The idle compaction keeps its own status and does not show in the Working line.
