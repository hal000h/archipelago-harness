"""The planner without a model: a sample plan, or the steps the visitor lists after a colon."""
import re

from archipelago_harness.models.fake import call, say

SAMPLE = ["Pick a destination", "Book somewhere to stay", "Plan the journey", "Pack a bag"]


def policy(turn):
    if turn.tool_name == "show_plan":
        return say("Your plan is on the left. Tick steps as you go, or ask for help with one.")
    if turn.tool_name == "add_step":
        return say("Added it to the plan.")
    text = turn.user_text
    if text.startswith("(Note"):                       # from the app: a handoff, or a panel button
        step = re.search(r"help with the step '(.+?)'", text)
        if step:
            return say(f"For **{step.group(1)}**: start small, give it a time slot, and tick it off when it's done.")
        return call("show_plan", title="Weekend trip", steps=SAMPLE)
    if text.lower().startswith("add "):
        return call("add_step", text=text[4:].strip())
    goal, _, items = text.partition(":")
    steps = [s.strip() for s in items.split(",") if s.strip()]
    if steps:
        return call("show_plan", title=goal.strip()[:60] or "Plan", steps=steps)
    return call("show_plan", title="Weekend trip", steps=SAMPLE)
