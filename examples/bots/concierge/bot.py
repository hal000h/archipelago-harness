from archipelago_harness import Bot, Ctx


class Concierge(Bot):
    name = "Concierge"
    description = "Greets the visitor and sends them to the right assistant."

    async def on_open(self, ctx: Ctx) -> bool:
        ctx.ask("Hi! What would you like to do?", ["Plan something", "Draw a chart"])
        return True
