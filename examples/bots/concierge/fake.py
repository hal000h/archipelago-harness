"""The concierge without a model: route by keyword."""
from archipelago_harness.models.fake import call, say


def policy(turn):
    if turn.tool_result is not None:
        return say("")
    text = turn.user_text.lower()
    if any(w in text for w in ("plan", "list", "todo", "to-do", "steps")):
        return call("handoff", to="planner", reason="The visitor wants to plan something.")
    if any(w in text for w in ("chart", "draw", "graph", "plot")):
        return call("handoff", to="sketch", reason="The visitor wants a chart.")
    return say("I can help you plan something, or draw a chart. Which would you like?")
