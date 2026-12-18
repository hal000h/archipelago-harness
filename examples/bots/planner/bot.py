"""A bot that draws with a template: the model calls show_plan, the panel's buttons work without it."""
from archipelago_harness import Bot, Ctx, Panel, action, tool


class Planner(Bot):
    name = "Planner"
    description = "Turns a goal into a checklist in the side panel."

    @tool
    def show_plan(self, ctx: Ctx, title: str, steps: list[str]) -> Panel:
        """Show a plan as a checklist in the side panel, replacing any plan there.

        title: what the plan is for, in a few words
        steps: the steps in order, each a short imperative sentence
        """
        return Panel("plan.html", title=title, data={
            "title": title, "steps": [{"text": s, "done": False, "note": ""} for s in steps], "selected": None})

    @tool
    def add_step(self, ctx: Ctx, text: str) -> str:
        """Add a step at the end of the plan on the panel.

        text: the new step
        """
        steps = ctx.panel_data.get("steps")
        if steps is None:
            return "There is no plan on the panel yet: call show_plan first."
        ctx.update(steps=[*steps, {"text": text, "done": False, "note": ""}])
        return f"Added. The plan has {len(steps) + 1} steps."

    @action
    def toggle(self, ctx: Ctx, index: int) -> None:
        """A step's checkbox: no model needed."""
        steps = [dict(s) for s in ctx.panel_data["steps"]]
        steps[index]["done"] = not steps[index]["done"]
        ctx.update(steps=steps)

    @action
    def show_step(self, ctx: Ctx, index: int) -> None:
        """A step's "Details" button: the panel's second pane shows that step (data-pane-open opens it)."""
        ctx.update(selected=index)

    @action
    def save_note(self, ctx: Ctx, index: int, note: str) -> None:
        """The details pane's notes form."""
        steps = [dict(s) for s in ctx.panel_data["steps"]]
        steps[int(index)]["note"] = note.strip()[:2000]
        ctx.update(steps=steps)

    @action
    def ask_about(self, ctx: Ctx, index: int) -> None:
        """A step's "Help me with this" button: hand the rest to the model."""
        step = ctx.panel_data["steps"][index]["text"]
        ctx.continue_with(f"The visitor wants help with the step {step!r}. Give them practical advice in a few lines.")
