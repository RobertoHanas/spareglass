#!/usr/bin/env python3
"""Renders the Spareglass icon at every size the screens need.

    python3 scripts/make-icons.py

A focus ring (blue to green, three quarters full) around a rising sparkline,
on a deep night-blue tile. Needs cairocffi.
"""
import math
import os
import cairocffi as cairo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def hexrgb(h, a=1.0):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)) + (a,)


def draw(size, safe=1.0, rounded=False):
    """safe < 1 shrinks the artwork into the centre (maskable icons)."""
    s = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    c = cairo.Context(s)
    c.set_antialias(cairo.ANTIALIAS_BEST)

    # tile
    if rounded:
        r = size * 0.225
        c.new_sub_path()
        c.arc(size - r, r, r, -math.pi / 2, 0)
        c.arc(size - r, size - r, r, 0, math.pi / 2)
        c.arc(r, size - r, r, math.pi / 2, math.pi)
        c.arc(r, r, r, math.pi, 3 * math.pi / 2)
        c.close_path()
        c.clip()
    bg = cairo.RadialGradient(size * 0.5, size * 0.38, 0, size * 0.5, size * 0.5, size * 0.75)
    bg.add_color_stop_rgba(0, *hexrgb('#16243a'))
    bg.add_color_stop_rgba(0.55, *hexrgb('#0a1220'))
    bg.add_color_stop_rgba(1, *hexrgb('#020409'))
    c.set_source(bg)
    c.paint()

    k = size * safe
    cx = cy = size / 2
    R = k * 0.31
    w = k * 0.085

    c.set_line_width(w)

    # ring arc: drawn as many short segments so the colour sweeps blue -> green
    start = -math.pi / 2
    sweep = 2 * math.pi * 0.74
    steps = 180
    a, b = hexrgb('#7cc4ff'), hexrgb('#5fd39a')
    c.set_line_cap(cairo.LINE_CAP_BUTT)
    for i in range(steps):
        t = i / steps
        col = tuple(a[j] + (b[j] - a[j]) * t for j in range(3))
        c.set_source_rgba(*col, 1)
        # each segment overlaps the next so antialiased edges don't leave seams
        c.arc(cx, cy, R, start + sweep * t, min(start + sweep, start + sweep * (t + 1 / steps) + 0.03))
        c.stroke()
    # round caps
    for t, col in ((0, a), (1, b)):
        ang = start + sweep * t
        c.set_source_rgba(*col[:3], 1)
        c.arc(cx + R * math.cos(ang), cy + R * math.sin(ang), w / 2, 0, 2 * math.pi)
        c.fill()

    # sparkline inside the ring
    pts = [(-0.60, 0.32), (-0.33, 0.10), (-0.11, 0.22), (0.12, -0.10), (0.34, 0.00), (0.53, -0.33)]
    P = [(cx + x * R, cy + y * R) for x, y in pts]
    # the line
    c.set_line_width(k * 0.034)
    c.set_line_cap(cairo.LINE_CAP_ROUND)
    c.set_line_join(cairo.LINE_JOIN_ROUND)
    c.set_source_rgba(*hexrgb('#f2f6fb'))
    c.move_to(*P[0])
    for p in P[1:]:
        c.line_to(*p)
    c.stroke()

    return s


def save(surface, rel):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    surface.write_to_png(path)
    print('wrote', rel)


if __name__ == '__main__':
    # iOS rounds the corners itself, so the touch icon is a full square tile.
    save(draw(180), 'public/icon-180.png')
    save(draw(192, rounded=True), 'public/icon-192.png')
    save(draw(512, rounded=True), 'public/icon-512.png')
    save(draw(512, safe=0.78), 'public/icon-maskable-512.png')
    save(draw(64, rounded=True), 'public/favicon-64.png')
    save(draw(117, rounded=True), 'tizen/icon.png')
    save(draw(1024, rounded=True), 'scripts/icon-preview-1024.png')

