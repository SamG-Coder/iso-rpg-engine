"""Shows and tests the skeleton:  blender.exe tools/blender/rig.py docs/rig

Writes rig.png with the bones drawn through a see-through body, at rest and in poses that bend
every joint. Also turns each bone alone and reports which parts of the body follow it.
"""
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))

import bpy
import numpy as np
from mathutils import Matrix, Vector

import human
import motion
import preview
from clothes import linen
from figure import BONES, bind, build_armature

CELL, COLUMNS = (480, 760), 4
both = lambda bone, **angles: {f'{bone}.{side}': {axis: value * (sign if axis != 'bend' else 1) for axis, value in angles.items()}
                               for side, sign in (('L', 1), ('R', -1))}
POSES = [
    ('rest, front', 0, {}),
    ('rest, side', 90, {}),
    ('rest, back', 180, {}),
    ('arms up', 0, {**both('upperarm', roll=-95), **both('shoulder', roll=-18), **both('forearm', roll=-25)}),
    ('elbows', 35, {**both('upperarm', roll=31), **both('forearm', bend=110), **both('hand', bend=25)}),
    ('squat', 65, {**both('thigh', bend=85), **both('shin', bend=-100), **both('foot', bend=15), **both('upperarm', roll=20, bend=55), 'spine': {'bend': -14}, 'chest': {'bend': -10}}),
    ('bow and look', 65, {'spine': {'bend': -22}, 'chest': {'bend': -24}, 'neck': {'bend': 14}, 'head': {'turn': 38}, **both('upperarm', roll=31)}),
    ('step', 65, motion.walking(0.0)),
]


def material(name, colour, alpha, glow=0.0):
    made = bpy.data.materials.new(name)
    made.use_nodes = True
    surface = made.node_tree.nodes['Principled BSDF']
    surface.inputs['Base Color'].default_value = (*colour, 1)
    surface.inputs['Alpha'].default_value = alpha
    surface.inputs['Emission Color'].default_value = (*colour, 1)
    surface.inputs['Emission Strength'].default_value = glow
    return made


def draw_bones(armature, looks):
    """Every bone as a tapered rod that starts in a ball, its joint."""
    drawn = []
    for bone in armature.pose.bones:
        head, tail = bone.head, bone.tail
        length = (tail - head).length
        turn = (tail - head).to_track_quat('Z', 'Y').to_matrix().to_4x4()
        bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.012, radius2=0.004, depth=length)
        rod = bpy.context.object
        rod.matrix_world = Matrix.Translation((head + tail) / 2) @ turn
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.017)
        ball = bpy.context.object
        ball.matrix_world = Matrix.Translation(head)
        side = 0 if bone.name.endswith('.L') else 1 if bone.name.endswith('.R') else 2
        for item, look in ((rod, looks[side]), (ball, looks[3])):
            item.data.materials.append(look)
            drawn.append(item)
    return drawn


def followers(armature, parts):
    """Turns one bone at a time. Returns {bone: zones that move by more than a centimetre}."""
    def points():
        bpy.context.view_layer.update()
        seen = bpy.context.evaluated_depsgraph_get()
        result = {}
        for part in parts:
            mesh = part.evaluated_get(seen).data
            flat = np.empty(len(mesh.vertices) * 3, np.float32)
            mesh.vertices.foreach_get('co', flat)
            result[part.name] = flat.reshape(-1, 3)
        return result
    motion.apply(armature, {})
    rest, moved = points(), {}
    for bone in BONES:
        motion.apply(armature, {bone: {'bend': 30}})
        now = points()
        shares = {}
        for name in rest:
            side = rest[name][:, 0] * (1 if bone.endswith('.L') else -1) > 0 if bone[-2] == '.' else np.ones(len(rest[name]), bool)
            far = np.linalg.norm(now[name] - rest[name], axis=1) > 0.01
            own, other = far[side].mean() if side.any() else 0, far[~side].mean() if (~side).any() else 0
            if own > 0.05 or other > 0.05:
                shares[name] = f'{own:.0%}' + (f' (other side {other:.0%}!)' if other > 0.05 else '')
        moved[bone] = shares
    motion.apply(armature, {})
    return moved


def main(target):
    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    armature = build_armature()
    human.hair.hairstyles = human.hair.beards = lambda head: {}
    parts, _ = human.build_human()
    for part in parts:
        bind(part, armature, {'head', 'neck'} if part.name in ('eyes', 'head') else None)
    trousers = linen()
    bind(trousers, armature, {'hips', 'spine', 'thigh', 'shin'})
    for bone, shares in followers(armature, parts).items():
        print('MOVES', bone.ljust(12), '<-', str(BONES[bone][0]).ljust(12), ', '.join(f'{zone} {share}' for zone, share in shares.items()))

    preview.stage(CELL, 48)
    skin, cloth = material('glass', (0.55, 0.34, 0.24), 0.34), material('cloth', (0.5, 0.46, 0.38), 0.3)
    for part in (*parts, trousers):
        part.data.materials.clear()
        part.data.materials.append(cloth if part is trousers else skin)
    pictures, looks = [], [material('left', (0.05, 0.45, 1.0), 1, 0.8), material('right', (1.0, 0.25, 0.04), 1, 0.8), material('middle', (0.95, 0.8, 0.1), 1, 0.8), material('joint', (1, 1, 1), 1, 1.2)]
    for i, (name, turn, pose) in enumerate(POSES):
        motion.apply(armature, pose)
        lowest = min(point.z for side in motion.soles(armature).values() for point in side[:2])
        hips = armature.pose.bones['hips']
        hips.location = hips.bone.matrix_local.to_quaternion().inverted() @ Vector((0, 0, -lowest))
        bpy.context.view_layer.update()
        bones = draw_bones(armature, looks)
        preview.look(turn, 6, (0, 0, 1.0), 2.35)
        pictures.append(preview.picture(target.with_name('frame.png')))
        for item in bones:
            bpy.data.objects.remove(item)
    preview.save(target.with_suffix('.png'), preview.grid(pictures, COLUMNS))


if __name__ == '__main__':
    main(pathlib.Path(sys.argv[-1]).resolve())
