"""Draws the walk as a sheet of 60 frames, seen at the angle of the game:

    blender.exe tools/blender/sheet.py docs/walk

Writes walk-sheet.png, 10 x 6 transparent frames in reading order, and walk-overlap.png, where the
frames are laid over each other along the path. A planted foot then has to stay on one spot.
"""
import json
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))

import bpy
import numpy as np
from mathutils import Vector

import build
import preview

FRAMES, COLUMNS, CELL = 60, 10, (256, 288)
METRES = 2.1  # shown from top to bottom of a cell
PITCH, TURN = math.degrees(math.atan(math.sqrt(0.5))), 45
OUTFIT = ['hose', 'tunic', 'boots', 'belt', 'gloves', 'cloak', 'hair-tied', 'beard-short', 'brows']


def dress(body, choosable, hides):
    hidden = {part for garment in OUTFIT for part in hides.get(garment, [])}
    for part in body:
        part.hide_render = part.name in hidden
    for name, part in choosable.items():
        part.hide_render = name not in OUTFIT or name in hidden


def render_frames(armature, folder):
    scene = bpy.context.scene
    preview.stage(CELL, 64)
    preview.look(TURN, PITCH, (0, 0, 0.86), METRES)
    scene.render.film_transparent = True
    armature.animation_data.action = bpy.data.actions['walk']
    frames = []
    for frame in range(FRAMES):
        scene.frame_set(frame)
        frames.append(preview.picture(folder / 'frame.png'))
    axes = [scene.camera.matrix_world.to_quaternion() @ Vector(axis) for axis in ((1, 0, 0), (0, 1, 0))]
    return frames, lambda p: np.array([p.dot(axis) for axis in axes]) * CELL[1] / METRES


def overlap(frames, project, stride, strides=3, every=10):
    """Lays frames over each other, each moved as far as the walk has carried it."""
    shifts = [project(Vector((0, -stride * i / FRAMES, 0))) for i in range(0, FRAMES * strides + 1, every)]
    low = np.min(shifts, axis=0)
    size = np.ceil(np.max(shifts, axis=0) - low).astype(int) + np.array(CELL)
    canvas = np.zeros((size[1], size[0], 4), np.float32)
    canvas[:] = (0.1, 0.1, 0.11, 1)
    for i, shift in enumerate(shifts):
        x, y = np.round(shift - low).astype(int)
        frame = frames[i * every % FRAMES]
        area = canvas[y:y + CELL[1], x:x + CELL[0]]
        alpha = frame[..., 3:] * 0.8
        area[..., :3] = area[..., :3] * (1 - alpha) + frame[..., :3] * alpha
    return canvas


if __name__ == '__main__':
    target = pathlib.Path(sys.argv[-1]).resolve()
    hero = pathlib.Path(__file__).parents[2] / 'game/assets/hero'
    armature, body, choosable, hides = build.build(hero)
    dress(body, choosable, hides)
    frames, project = render_frames(armature, target.parent)
    walk = json.loads((hero / 'parts.json').read_text())['motions']['walk']
    preview.save(target.with_name(target.name + '-sheet.png'), preview.grid(frames, COLUMNS))
    preview.save(target.with_name(target.name + '-overlap.png'), overlap(frames, project, walk['speed'] * walk['seconds']))
