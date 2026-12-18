<h1 align="center">Archipelago harness</h1>

<p align="center">
  <b>Chatbots that draw on the page.</b><br>
  Several bots, one chat, each on its own island.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/python-3.10%2B-1d2b64" alt="Python 3.10+">
  <img src="https://img.shields.io/badge/licence-MIT-e0283c" alt="MIT licence">
  <img src="https://img.shields.io/badge/runs%20offline-fake%20model-1d2b64" alt="Runs offline with a fake model">
</p>

![The Sketch bot has drawn a bar chart in the panel on the left. The chat on the right shows the Concierge handing the visitor to Sketch. Behind them, three islands on the sea, one per bot, joined by bridges.](docs/screenshot.png)

Most chatbots can only talk. Here, a bot's tools put **HTML panels beside the chat**: a checklist, a
form, a chart, a comparison table. The visitor uses the panel directly, its buttons answer in
milliseconds without calling the model, and the bot always knows what's on screen. Several bots share
one conversation and hand the visitor to each other, and each one gets its own island on a 3D map.

## Highlights

| | |
|---|---|
| 🖼️ **Tools draw panels** | A tool returns `Panel("plan.html", data=…)`. The harness renders your Jinja2 template beside the chat and tells the model what's on screen. |
| ⚡ **Buttons without the model** | `data-action="toggle"` calls the bot's `@action`, which updates the panel at once. An action can still hand the rest to the model with `ctx.continue_with(...)`. |
| 🎨 **The model can draw too** | With `canvas = True` the model gets a `draw_panel` tool to write its own HTML, SVG and scripts, shown in a sandboxed iframe with no network and no access to your page. |
| 🏝️ **Several bots, one chat** | Every bot gets a `handoff` tool, and the next bot is told why the visitor came. On the map, each bot is an island; click one to talk to it. |
| 🪟 **Two-pane panels** | A list and its details side by side, or sliding one after the other on phones. |
| 📱 **Phones and small screens** | Panels fill the screen and the chat becomes a bar; both can be minimised and brought back. |
| ✅ **Built-in tools** | `ask_user` shows choices as buttons; `update_tasks` shows a checklist above the message box. |
| 🔌 **Any OpenAI-compatible model** | OpenAI, DeepSeek, Mistral or a local Ollama, or the **scripted fake model** to build, demo and test with no key. |

## Quick start

From a clone of this repository:

```sh
pip install -e ".[dev]"
archipelago serve examples/bots        # open http://127.0.0.1:8800
```

That runs the scripted fake model: no key, no network. To use a real model:

```sh
pip install -e ".[openai]"
export ARCHIPELAGO_MODEL=openai ARCHIPELAGO_API_KEY=sk-…          # or deepseek, mistral, ollama
archipelago serve examples/bots
```

| Variable | Meaning |
|---|---|
| `ARCHIPELAGO_MODEL` | `fake` (default), `openai`, `deepseek`, `mistral`, `ollama` or `custom` |
| `ARCHIPELAGO_API_KEY` | the provider's key; `OPENAI_API_KEY`, `DEEPSEEK_API_KEY` and `MISTRAL_API_KEY` also work (none for `ollama`) |
| `ARCHIPELAGO_MODEL_NAME` | overrides the preset's model |
| `ARCHIPELAGO_BASE_URL` | overrides the preset's URL (required for `custom`) |
| `ARCHIPELAGO_FAKE_DELAY` | seconds between streamed words of the fake model |

`archipelago serve --host 0.0.0.0 --port 8800` serves it to your network, and
`archipelago check examples/bots` loads every bot and lists its tools and actions.

**Try it:** [examples/README.md](examples/README.md) walks through every feature in 24 prompts,
from the first handoff to trying to break out of the sandbox.

## Writing a bot

A bot is a folder:

```
bots/planner/
  bot.py          one Bot subclass
  prompt.md       its instructions (optional)
  panels/*.html   Jinja2 templates for its panels (optional)
  fake.py         what it does with the fake model (optional)
```

```python
from archipelago_harness import Bot, Ctx, Panel, action, tool

class Planner(Bot):
    name = "Planner"
    description = "Turns a goal into a checklist in the side panel."

    @tool
    def show_plan(self, ctx: Ctx, title: str, steps: list[str]) -> Panel:
        """Show a plan as a checklist in the side panel.

        title: what the plan is for, in a few words
        steps: the steps in order
        """
        return Panel("plan.html", title=title,
                     data={"steps": [{"text": s, "done": False} for s in steps]})

    @action
    def toggle(self, ctx: Ctx, index: int) -> None:
        steps = [dict(s) for s in ctx.panel_data["steps"]]
        steps[index]["done"] = not steps[index]["done"]
        ctx.update(steps=steps)
```

The tool's JSON schema comes from its type hints, and the `name: description` lines in its docstring
describe each parameter. A tool can return a `Panel`, which is shown; a `str`, which is passed to the
model as it is; or anything else that can be JSON-encoded.

### Panels

```html
<button data-action="toggle" data-args='{{ {"index": loop.index0} | tojson_attr }}'>Done</button>
<button data-say="What should I pack?">Ask about packing</button>
<form data-action="save_note"><textarea name="note"></textarea><button>Save</button></form>
```

- `data-action` calls an `@action`, with `data-args` as its arguments.
- `data-say` sends that text as the visitor's message.
- A `<form data-action>` sends its fields as the action's arguments.

Templates are shown in a shadow root, so their `<style>` stays inside the panel.

**Two panes.** Put a template's parts in `<div data-pane="first">` and `<div data-pane="second">`. The
second appears when a button with `data-pane-open` is clicked (it can also have a `data-action`, to
fill the pane), and `data-pane-close` hides it. On a wide screen the panel widens to show both side by
side. Where they don't fit (under 1084px wide: phones, phones in landscape, small windows) the first
slides out to the left and the second slides in from the right, so give the second pane a
`data-pane-close` button. A template can style either case with `:host(.hp-slide)`. The planner
example's **Details** buttons use this.

**Minimised panels.** The visitor can minimise a panel; it is kept, and its name appears in the
chat's header to bring it back. The bot is told it was minimised, and `ctx.update` keeps working
meanwhile. A bot closes its panel for good with `ctx.close_panel()`.

### What `ctx` can do

| Call | Effect |
|---|---|
| `ctx.say(text)` | a chat message from the bot |
| `ctx.ask(question, choices, multi=False)` | a question with buttons |
| `ctx.show(Panel(...))` / `ctx.update(**data)` / `ctx.close_panel()` | the panel |
| `ctx.panel_data` | the data of this bot's open template panel |
| `ctx.tasks(items)` | the checklist |
| `ctx.continue_with(note)` | from an action: let the model take its turn, with a note |
| `ctx.handoff(bot_id, reason)` | pass the visitor to another bot |
| `ctx.open_url(url)` / `ctx.download(name, text, mime)` | in the browser |
| `ctx.state` | a dict for this bot in this conversation (keep it JSON) |

`Bot.on_open(ctx)` runs when the visitor picks the bot. If it returns `True`, the bot has greeted
them itself and the model isn't called.

### Testing without a model

`fake.py` defines `policy(turn)`, which returns `say("…")` or `call("tool", **args)`.
`archipelago_harness.testing.Harness` drives a conversation with no browser:

```python
async def test_plan(reg):
    h = Harness(reg)
    await h.open("planner")
    await h.click("toggle", index=0)
    assert "1 of 4 done" in h.last("panel.update")["html"]
```

## Embedding in your own page

```html
<link rel="stylesheet" href="/harness/harness.css">
<div id="panel"></div> <div id="chat"></div>
<script type="module">
  import { mount } from '/harness/harness.js';
  const chat = mount({ chat: document.querySelector('#chat'), panel: document.querySelector('#panel') });
  chat.open('planner');           // open a bot from your own buttons
</script>
```

`mount()` returns `open(bot)`, `send(text)`, `on(type, fn)` for any server event, and the `bots` and
`active` bot. You can also use `create_app(bots_folder_or_registry, model=None)` in your own FastAPI
or ASGI app.

### The 3D islands

The demo page draws the bots as low-poly islands on the sea: the first bot (by folder name) on a hub,
the others around it, joined by bridges. Click an island or its label to open that bot, and the sea or
sky to see every island again. The camera flies to the active bot's island and keeps it in the part of
the screen the panel and chat don't cover. Add `?plain` to the URL for the plain layout; it is also
used when WebGL isn't available.

To use it on your own page, add a canvas and a labels layer behind your chat:

```html
<canvas id="world" class="hx-world-canvas"></canvas><div id="labels" class="hx-labels"></div>
<script type="module">
  import { mountWorld } from '/harness/world.js';
  chat.on('hello', ev => {
    const world = mountWorld({ canvas: document.querySelector('#world'), labels: document.querySelector('#labels'),
      bots: ev.bots, onPick: id => chat.open(id),
      getInsets: () => ({ right: 400 }) });       // px of the canvas your own UI covers
    chat.on('bot.active', e => world?.setActive(e.bot));
  });
</script>
```

`world.relayout()` measures the insets again (call it when your layout changes), and
`world.refocus()` / `world.overview()` fly to the active island or out to all of them.
[`archipelago_harness/web/index.html`](archipelago_harness/web/index.html) shows the whole thing,
including the panel and chat over the map (`body.hx-world`). It uses [three.js](https://threejs.org)
r160 (MIT), included in `archipelago_harness/web/vendor/three/`.

## Security model

- **Templates are trusted code** written by the bot's author. Jinja2 autoescaping is on, so data from
  the model or the visitor is escaped.
- **Model-written HTML (`draw_panel`) is untrusted.** It is shown in an `<iframe sandbox="allow-scripts">`
  without `allow-same-origin`, under a CSP of `default-src 'none'`. Its scripts run, but they can't
  fetch anything, read your page or cookies, navigate, or call bot actions. The only way out is a
  `data-say` click, which sends a message as if the visitor typed it.
- **Errors in tools** go back to the model as a short error, not to the visitor. The details are logged
  on the server.
- **Limits:** a turn stops after 8 model calls, handoffs stop after 3 in a row, and a message is at
  most 8,000 characters.

## Protocol

One WebSocket at `/ws`. Every message is JSON with a `type`;
[`archipelago_harness/protocol.py`](archipelago_harness/protocol.py) lists every event and its fields.

- The browser sends `user.open`, `user.message`, `user.answer`, `user.action`, `user.minimise_panel`
  and `user.restore_panel`.
- The server sends `text.delta`, `text.done`, `ask`, `panel.open`, `panel.update`, `panel.minimised`,
  `panel.close`, `handoff`, `status` and the rest of the events listed there.

## Roadmap: persistence

Conversations are kept in memory and end when the WebSocket closes. Everything a session needs is
already plain JSON (`Session.to_state()` / `Session.from_state()`), and `Session.replay()` sends a
restored conversation to a new connection. Saving it is the next step:

1. a `Store` interface (`load(id)`, `save(id, state)`), with in-memory, SQLite and Redis versions
2. the browser keeps its session id and sends it when it reconnects, so reloads and dropped
   connections carry on
3. limits on how long sessions are kept, and how to delete them

Keep `ctx.state` JSON-serializable so your bots work unchanged when this lands.

## Development

```sh
pip install -e ".[dev,openai]"
pytest -q
```

## Credits

The look of the chat and the 3D islands follows a design by Mark, made with haloh for a hackathon
prototype. three.js is by the three.js authors (MIT).

## Licence

MIT. See [LICENSE](LICENSE).
