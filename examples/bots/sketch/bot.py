"""A bot that draws freely: canvas = True gives the model the built-in draw_panel tool. It writes its
own HTML, SVG and scripts, which the page shows in a sandbox with no network access."""
from archipelago_harness import Bot


class Sketch(Bot):
    name = "Sketch"
    description = "Draws charts and diagrams from numbers or a description."
    canvas = True
