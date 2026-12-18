"""Sketch without a model: a bar chart of the "label number" pairs in the message (or a sample)."""
import html
import re

from archipelago_harness.models.fake import call, say

SAMPLE = [("Mon", 3), ("Tue", 7), ("Wed", 5), ("Thu", 9), ("Fri", 4)]


def bar_chart(pairs, title):
    w, h, pad = 560, 300, 40
    top = max(v for _, v in pairs) or 1
    bw = (w - 2 * pad) / len(pairs)
    bars = []
    for i, (label, value) in enumerate(pairs):
        bh = (h - 2 * pad) * value / top
        x, y = pad + i * bw + 6, h - pad - bh
        bars.append(f'<rect x="{x:.0f}" y="{y:.0f}" width="{bw - 12:.0f}" height="{bh:.0f}" rx="4" fill="#1d2b64"/>'
                    f'<text x="{x + (bw - 12) / 2:.0f}" y="{y - 6:.0f}" text-anchor="middle">{value:g}</text>'
                    f'<text x="{x + (bw - 12) / 2:.0f}" y="{h - pad + 18}" text-anchor="middle">{html.escape(label)}</text>')
    return f"""<style>svg {{ width: 100%; height: auto; font: 13px system-ui; fill: #18213d; }}
button {{ margin: 12px 6px 0 0; padding: 6px 12px; border: 1.5px solid #1d2b64; border-radius: 999px; background: #fff; color: #1d2b64; font-weight: 700; cursor: pointer; }}</style>
<h3 style="margin:0 0 8px">{html.escape(title)}</h3>
<svg viewBox="0 0 {w} {h}" role="img" aria-label="{html.escape(title)}">
<line x1="{pad}" y1="{h - pad}" x2="{w - pad}" y2="{h - pad}" stroke="#e3e8f2"/>{''.join(bars)}</svg>
<button data-say="Sort the bars from highest to lowest">Sort the bars</button>
"""


def policy(turn):
    if turn.tool_name == "draw_panel":
        return say("Sorted." if "sort" in turn.user_text.lower() else
                   "The chart is on the left. Send me pairs like “apples 4, pears 7” to draw your own.")
    text = turn.user_text
    note = text.startswith("(Note")
    pairs = [] if note else [(m.group(1).strip(), float(m.group(2)))
                             for m in re.finditer(r"([A-Za-z][\w ]{0,20}?)\s+(-?\d+(?:\.\d+)?)", text)]
    title = "Your chart" if pairs else "Example: messages per day"
    if "sort" in text.lower():
        pairs, title = sorted(pairs or SAMPLE, key=lambda p: -p[1]), title + ", sorted"
    return call("draw_panel", title="Chart", html=bar_chart(pairs or SAMPLE, title))
