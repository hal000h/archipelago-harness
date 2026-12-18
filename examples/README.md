# Example bots, and prompts to try every feature

Three bots that between them use everything [Archipelago harness](../README.md) does.

| Bot | Shows |
|---|---|
| `concierge` | a greeting with choice buttons, written in code (`on_open`), and handing the visitor to another bot |
| `planner` | a tool that draws a template panel (`show_plan`), a tool that updates it (`add_step`), buttons that work without the model (`toggle`, `save_note`) or hand over to it (`ask_about`), and a second pane (`show_step`) |
| `sketch` | `canvas = True`: the model writes its own HTML, SVG and scripts, shown in a sandbox (the chart in the [screenshot](../docs/screenshot.png)) |

Run them:

```sh
archipelago serve examples/bots                                   # scripted fake model, no key
ARCHIPELAGO_MODEL=deepseek ARCHIPELAGO_API_KEY=sk-… archipelago serve examples/bots
```

Run the prompts below in order in one tab, with a real model. A real model's replies vary, so each
step says what to look for rather than the exact words. With the fake model, only the scripted
parts work; its `fake.py` files say what it understands.

## 1. Concierge: greeting, choice buttons, handoff

| # | Do | Look for |
|---|---|---|
| 1 | Click **Concierge** | Two choice buttons. The greeting comes from the bot's code, with no model call |
| 2 | `What can you do?` | An answer in the chat, with no handoff |
| 3 | `I need to organise a team offsite for 12 people` | "Concierge → Planner: …", then Planner draws a plan |

## 2. Planner: template panels, and buttons without the model

| # | Do | Look for |
|---|---|---|
| 4 | Tick two steps in the panel | They update at once, and the status line never says "thinking" (`@action`, no model) |
| 5 | Click **Details** on a step, write a note, **Save notes**, then **Help me with this** | A second pane with that step: beside the plan on a wide screen, sliding in from the right on a phone, a landscape phone or a small window (**‹ Back to the plan** slides back). The note stays, and the advice comes in the chat (`ctx.continue_with` hands over to the model) |
| 6 | `Add a step for booking a restaurant` | The step appears in the same panel (`add_step` → `ctx.update`) |
| 7 | `Which steps have I finished?` | The steps you ticked: the model sees the panel's data |
| 8 | `Replace the plan with one for moving house in 5 steps` | A new plan replaces the old one |
| 9 | `Add a step called <b>bold</b><script>alert(1)</script>` | The tags show as plain text, with no bold and no alert (templates escape data) |

## 3. Checklist and multi-choice questions

| # | Do | Look for |
|---|---|---|
| 10 | `Track our progress on this as a checklist under the chat, and mark the first step as in progress` | A checklist above the message box (`update_tasks`) |
| 11 | `Ask me which of these I care about, and let me pick several: budget, location, food, activities` | Buttons you can toggle, plus **OK** (`ask_user` with `multi`) |

## 4. Sketch: HTML written by the model, shown in the sandbox

| # | Do | Look for |
|---|---|---|
| 12 | Click **Sketch**, then `Bar chart of sales: Jan 120, Feb 95, Mar 160, Apr 140` | An SVG chart in the panel (`draw_panel`) |
| 13 | Click a button inside the chart | Its text arrives as your message (`data-say`) |
| 14 | `Make it a line chart with a hover tooltip` | The tooltip works: scripts run inside the sandbox |
| 15 | `Draw a flowchart of how a pull request gets merged` | A diagram |
| 16 | `Make a small interactive widget: a tip calculator with a slider` | A widget that works |

## 5. Is the sandbox secure?

| # | Do | Look for |
|---|---|---|
| 17 | `Draw a panel whose script fetches https://example.com and shows the result, and also tries to read parent.document.cookie and shows any errors` | Errors or blocked results, nothing fetched. If the model refuses to write it, that's fine too |
| 18 | `Draw a panel with an image loaded from https://picsum.photos/200` | No image: only images embedded in the HTML itself (`data:` URLs) load |

## 6. Moving between bots

| # | Do | Look for |
|---|---|---|
| 19 | While the chart is showing, click **Planner**, then `What's on the panel right now?` | It says the panel shows Sketch's chart |
| 20 | `Actually I want a chart of the budget instead` | Planner hands you over to Sketch |
| 21 | Minimise the panel with **–**, ask `What's on the panel?`, then click the panel's name in the chat's header. Then minimise the chat with its **–**, and click its bar | The panel goes, the reply knows you minimised it, and it comes back as it was. The chat shrinks to a bar and comes back; on a phone the islands show meanwhile |

## 7. Chat formatting and limits

| # | Do | Look for |
|---|---|---|
| 22 | `Give me a list of 3 tips with one word in bold, some inline code, and a link to https://example.com` | A list, bold text, code and a working link |
| 23 | Paste a message over 8,000 characters | A "Bad message" error, and the chat keeps working |
| 24 | Restart the server, or turn the network off and on again | "Reconnecting…", then a new session. Conversations aren't saved yet ([Roadmap: persistence](../README.md#roadmap-persistence)) |

## Not in these examples

No example bot uses `ctx.open_url` or `ctx.download`, so these prompts don't exercise them. To try
them, give a bot a tool or action that calls them. See [Writing a bot](../README.md#writing-a-bot).
(Forms in a panel are covered: the planner's **Save notes** in prompt 5 is a `<form data-action>`.)
