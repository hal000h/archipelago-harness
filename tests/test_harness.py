import json
import re
from pathlib import Path
from typing import Literal

import pytest

from archipelago_harness import Bot, Ctx, tool
from archipelago_harness.models.fake import FakeModel, NoModel, call, say
from archipelago_harness.protocol import CLIENT_EVENTS, SERVER_EVENTS, ProtocolError, parse_client_event
from archipelago_harness.registry import Registry
from archipelago_harness.runner import system_prompt
from archipelago_harness.sdk import build_tool
from archipelago_harness.session import Session
from archipelago_harness.testing import Harness

ROOT = Path(__file__).resolve().parent.parent


# --- the protocol ------------------------------------------------------------------

def test_the_browser_handles_every_server_event():
    js = (ROOT / "archipelago_harness" / "web" / "harness.js").read_text()
    block = js[js.index("const HANDLERS = {"):js.index("// --- sending")]
    handled = set(re.findall(r"^    '([a-z._]+)':", block, re.M))
    assert handled == set(SERVER_EVENTS)


@pytest.mark.parametrize("msg", [
    None, {}, {"type": "nope"}, {"type": "user.message"}, {"type": "user.message", "text": "  "},
    {"type": "user.action", "panel_id": "p1", "action": "x", "args": []},
    {"type": "user.answer", "ask_id": "a1", "value": 3},
])
def test_bad_client_messages_are_refused(msg):
    with pytest.raises(ProtocolError):
        parse_client_event(msg)


def test_good_client_messages_pass():
    samples = {"text": "hi", "args": {}, "value": "yes"}
    for t, fields in CLIENT_EVENTS.items():
        msg = {"type": t, **{f: samples.get(f, "x") for f in fields}}
        assert parse_client_event(msg) is msg


# --- tools from type hints -----------------------------------------------------------

def test_a_tool_schema_comes_from_hints_and_docstring():
    def search(self, ctx: Ctx, city: str, kinds: list[str], max_price: int | None = None,
               sort: Literal["date", "price"] = "date") -> str:
        """Find events.

        city: where
        kinds: what sort of events
        """
    spec = build_tool("search", search)
    assert spec.description == "Find events."
    p = spec.parameters
    assert p["required"] == ["city", "kinds"]
    assert p["properties"]["city"] == {"type": "string", "description": "where"}
    assert p["properties"]["kinds"]["items"] == {"type": "string"}
    assert p["properties"]["max_price"]["type"] == "integer"
    assert p["properties"]["sort"]["enum"] == ["date", "price"]
    assert "ctx" not in p["properties"] and "self" not in p["properties"]


def test_a_bot_cannot_shadow_a_builtin_tool():
    class Bad(Bot):
        @tool
        def handoff(self, ctx: Ctx, to: str) -> str:
            """Mine."""
    with pytest.raises(ValueError, match="built in"):
        Registry().add(Bad())


def test_the_examples_load(reg):
    assert set(reg.bots) == {"concierge", "planner", "sketch"}
    assert set(reg.bots["planner"].tools) == {"show_plan", "add_step"}
    assert set(reg.bots["planner"].actions) == {"toggle", "show_step", "save_note", "ask_about"}
    assert reg.bots["sketch"].canvas and set(reg.policies) == {"concierge", "planner", "sketch"}


# --- drawing on the panel --------------------------------------------------------------

async def test_a_tool_returning_a_panel_draws_it(reg):
    h = Harness(reg)
    await h.open("planner")
    panel = h.last("panel.open")
    assert panel["bot"] == "planner" and not panel["sandboxed"] and panel["title"] == "Weekend trip"
    assert "Pick a destination" in panel["html"] and 'data-action="toggle"' in panel["html"]
    assert "plan is on the left" in h.texts("planner")[-1]
    # the model got a result saying so, and its prompt knows what the panel holds
    tool_msgs = [m for m in h.session.histories["planner"] if m["role"] == "tool"]
    assert "showing" in tool_msgs[0]["content"]
    assert "Weekend trip" in system_prompt(h.session, reg.bots["planner"])


async def test_panel_buttons_work_without_the_model(reg):
    h = Harness(reg)
    await h.open("planner")
    h.session.model = NoModel()                 # any model call now fails the test
    await h.click("toggle", index=1)
    update = h.last("panel.update")
    assert "1 of 4 done" in update["html"] and h.session.panel["data"]["steps"][1]["done"] is True


async def test_a_second_pane_shows_the_chosen_step(reg):
    h = Harness(reg)
    await h.open("planner")
    html = h.last("panel.open")["html"]
    assert 'data-pane="first"' in html and 'data-pane="second"' in html and "Pick a step" in html
    h.session.model = NoModel()
    await h.click("show_step", index=2)
    await h.click("save_note", index="2", note="  book by Friday  ")
    html = h.last("panel.update")["html"]
    assert "Step 3 of 4" in html and "Plan the journey</h3>" in html and ">book by Friday</textarea>" in html


async def test_an_action_can_hand_over_to_the_model(reg):
    h = Harness(reg)
    await h.open("planner")
    await h.click("ask_about", index=0)
    assert "Pick a destination" in h.texts("planner")[-1]


async def test_a_tool_can_update_the_open_panel(reg):
    h = Harness(reg)
    await h.open("planner")
    await h.say("add Check the weather")
    assert "Check the weather" in h.last("panel.update")["html"]


async def test_a_minimised_panel_can_be_restored_with_its_latest_data(reg):
    h = Harness(reg)
    await h.open("planner")
    pid = h.last("panel.open")["panel_id"]
    await h.send({"type": "user.minimise_panel", "panel_id": pid})
    assert h.session.panel["minimised"] and "minimised it" in system_prompt(h.session, reg.bots["planner"])
    await h.say("add Check the weather")            # updated while minimised: nothing sent, the data is kept
    assert not h.of("panel.update")
    await h.send({"type": "user.restore_panel", "panel_id": pid})
    again = h.last("panel.open")
    assert again["panel_id"] == pid and "Check the weather" in again["html"] and not h.session.panel["minimised"]
    # a restored session offers the minimised panel back instead of showing it
    await h.send({"type": "user.minimise_panel", "panel_id": pid})
    restored = Session.from_state(reg, FakeModel(reg.policies), json.loads(json.dumps(h.session.to_state())))
    restored.replay()
    sent = restored.drain()
    assert any(e["type"] == "panel.minimised" and e["panel_id"] == pid for e in sent)
    assert not any(e["type"] == "panel.open" for e in sent)


async def test_the_model_can_draw_its_own_html_in_a_sandbox(reg):
    h = Harness(reg)
    await h.open("sketch")
    panel = h.last("panel.open")
    assert panel["sandboxed"] is True and "<svg" in panel["html"] and "data-say" in panel["html"]
    await h.say("apples 4, pears 7")
    assert ">pears<" in h.last("panel.open")["html"]


async def test_draw_panel_is_only_for_canvas_bots(reg):
    h = Harness(reg)
    h.session.model = FakeModel({"planner": lambda t: say("ok") if t.tool_result else call("draw_panel", title="x", html="<p>x</p>")})
    await h.open("planner")
    assert not h.of("panel.open")
    assert "no tool named 'draw_panel'" in h.session.histories["planner"][-2]["content"]


async def test_template_html_is_escaped(reg):
    h = Harness(reg)
    h.session.model = FakeModel({"planner": lambda t: say("ok") if t.tool_result else call(
        "show_plan", title="x", steps=["<img src=x onerror=alert(1)>"])})
    await h.open("planner")
    assert "<img" not in h.last("panel.open")["html"] and "&lt;img" in h.last("panel.open")["html"]


# --- the conversation ------------------------------------------------------------------

async def test_choices_then_a_handoff(reg):
    h = Harness(reg)
    await h.open("concierge")
    ask = h.last("ask")
    assert ask["choices"] == ["Plan something", "Draw a chart"] and not h.of("panel.open")
    await h.answer("Plan something")
    assert h.last("handoff") == {"type": "handoff", "from": "concierge", "to": "planner",
                                 "reason": "The visitor wants to plan something."}
    assert h.session.active == "planner" and h.last("panel.open")["bot"] == "planner"
    note = h.session.histories["planner"][0]["content"]
    assert note.startswith("(Note") and "'Plan something'" in note


async def test_an_answered_question_cannot_be_answered_again(reg):
    h = Harness(reg)
    await h.open("concierge")
    ask_id = h.last("ask")["ask_id"]
    await h.answer("Plan something")
    await h.send({"type": "user.answer", "ask_id": ask_id, "value": "Draw a chart"})
    assert "already been answered" in h.last("error")["message"]


async def test_tool_errors_go_back_to_the_model_not_the_visitor(reg):
    class Flaky(Bot):
        @tool
        def boom(self, ctx: Ctx) -> str:
            """Fails."""
            raise RuntimeError("secret detail")
    r = Registry()
    r.add(Flaky())
    h = Harness(r, FakeModel({"flaky": lambda t: say("Sorry.") if t.tool_result else call("boom")}))
    await h.say("go")
    result = [m for m in h.session.histories["flaky"] if m["role"] == "tool"][0]["content"]
    assert result == "Error: the tool failed (RuntimeError)." and "secret" not in json.dumps(h.events)
    assert h.texts() == ["Sorry."]


async def test_a_looping_model_is_stopped(reg):
    h = Harness(reg, FakeModel({"planner": lambda t: call("add_step", text="again")}))
    await h.open("planner")
    assert "too many steps" in h.last("error")["message"] and h.last("status")["state"] == "idle"


async def test_say_during_a_tool_goes_into_its_result():
    class Chatty(Bot):
        @tool
        def work(self, ctx: Ctx) -> str:
            """Works."""
            ctx.say("Working on it…")
            return "finished"
    r = Registry()
    r.add(Chatty())
    h = Harness(r, FakeModel({"chatty": lambda t: say("Done.") if t.tool_result else call("work")}))
    await h.say("go")
    history = h.session.histories["chatty"]
    assert [m["role"] for m in history] == ["user", "assistant", "tool", "assistant"]   # valid order
    assert "Working on it" in history[2]["content"] and h.texts() == ["Working on it…", "Done."]


async def test_checklist_from_the_model(reg):
    h = Harness(reg, FakeModel({"planner": lambda t: say("ok") if t.tool_result else call(
        "update_tasks", items=[{"title": "Pack", "status": "doing"}, {"title": "Go", "status": "bogus"}])}))
    await h.open("planner")
    assert h.last("tasks")["items"] == [{"title": "Pack", "status": "doing"}, {"title": "Go", "status": "todo"}]


def assert_valid_order(history):
    """What OpenAI-compatible APIs require: each tool call answered right after it, in order."""
    i = 0
    while i < len(history):
        m = history[i]
        ids = [c["id"] for c in m.get("tool_calls") or []]
        if ids:
            answered = [h.get("tool_call_id") for h in history[i + 1:i + 1 + len(ids)]]
            assert answered == ids, f"tool calls at {i} not answered next: {history[i:i + 1 + len(ids)]}"
            i += len(ids)
        else:
            assert m["role"] != "tool", f"stray tool result at {i}"
        i += 1


async def test_the_model_asking_keeps_a_valid_history():
    class Asker(Bot):
        pass
    r = Registry()
    r.add(Asker())
    h = Harness(r, FakeModel({"asker": lambda t: call("ask_user", question="Which?", choices=["A", "B"])
                              if not t.user_text.startswith("A") else say("Got A.")}))
    await h.say("hi")
    await h.answer("A")
    assert h.texts()[-1] == "Got A."
    assert_valid_order(h.session.histories["asker"])


async def test_every_example_conversation_keeps_a_valid_history(reg):
    h = Harness(reg)
    await h.open("concierge")
    await h.answer("Plan something")
    await h.click("ask_about", index=0)
    await h.say("add Pack snacks")
    await h.open("sketch")
    await h.say("apples 4, pears 7")
    for history in h.session.histories.values():
        assert_valid_order(history)


# --- saving, for the store to come -----------------------------------------------------

async def test_a_session_survives_a_round_trip_through_json(reg):
    h = Harness(reg)
    await h.open("concierge")
    await h.answer("Plan something")
    await h.click("toggle", index=0)
    state = json.loads(json.dumps(h.session.to_state()))
    restored = Session.from_state(reg, FakeModel(reg.policies), state)
    restored.replay()
    events = restored.drain()
    assert [e["type"] for e in events][:2] == ["restored", "panel.open"]
    assert "1 of 4 done" in events[1]["html"] and restored.active == "planner"
    h2 = Harness(reg)
    h2.session = restored
    await h2.click("toggle", index=0)
    assert "0 of 4 done" in h2.last("panel.update")["html"]


# --- the web app -----------------------------------------------------------------------

def test_the_app_over_a_real_websocket(reg):
    from fastapi.testclient import TestClient

    from archipelago_harness import create_app
    app = create_app(reg, model=FakeModel(reg.policies))
    with TestClient(app) as c:
        assert c.get("/").status_code == 200 and "harness.js" in c.get("/").text
        assert c.get("/harness/panel-host.js").status_code == 200
        assert c.get("/harness/world.js").status_code == 200
        assert c.get("/harness/world.js").headers["cache-control"] == "no-cache"     # edits show up on reload
        three = c.get("/harness/vendor/three/three.module.js")
        assert three.status_code == 200 and "REVISION" in three.text
        assert "world.js" in c.get("/").text and "plain" in c.get("/").text
        assert {b["id"] for b in c.get("/api/bots").json()["bots"]} == {"concierge", "planner", "sketch"}
        with c.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "hello"
            ws.send_json({"type": "user.open", "bot": "planner"})
            seen = []
            while not (seen and seen[-1]["type"] == "status" and seen[-1]["state"] == "idle"
                       and any(e["type"] == "text.done" for e in seen)):
                seen.append(ws.receive_json())
            assert any(e["type"] == "panel.open" for e in seen)
            ws.send_text("not json")
            assert "Bad message" in ws.receive_json()["message"]
