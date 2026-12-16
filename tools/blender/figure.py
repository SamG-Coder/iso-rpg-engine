"""The figure every character shares: its joints, and how any mesh around it follows them.

Metres, Z up, facing -Y, standing in an A-pose. Body and clothes get their weights from the same
function, so a garment always moves with the skin below it without knowing that skin.
"""
import math

import bpy
from mathutils import Matrix, Vector

ARM = Vector((math.cos(math.radians(50)), 0, -math.sin(math.radians(50))))
SHOULDER = Vector((0.185, 0.01, 1.45))
ELBOW = SHOULDER + ARM * 0.29
WRIST = ELBOW + (ARM + Vector((0, -0.12, 0))).normalized() * 0.26
KNUCKLES = WRIST + (ARM + Vector((0, -0.12, 0))).normalized() * 0.1
FINGERTIPS = WRIST + (ARM + Vector((0, -0.14, 0))).normalized() * 0.185

# name: (parent, head, tail, reach). Reach is how thick the body is around the bone.
BONES = {
    'hips': (None, (0, 0.01, 0.98), (0, 0.01, 1.06), 0.11),
    'spine': ('hips', (0, 0.01, 1.06), (0, 0.015, 1.24), 0.14),
    'chest': ('spine', (0, 0.015, 1.24), (0, 0.02, 1.46), 0.15),
    'neck': ('chest', (0, 0.02, 1.48), (0, 0.0, 1.57), 0.06),
    'head': ('neck', (0, 0.0, 1.57), (0, -0.01, 1.78), 0.1),
}
for side, sign in (('L', 1), ('R', -1)):
    flip = lambda v: (v[0] * sign, v[1], v[2])
    BONES |= {
        f'shoulder.{side}': ('chest', flip((0.03, 0.01, 1.45)), flip(SHOULDER), 0.07),
        f'upperarm.{side}': (f'shoulder.{side}', flip(SHOULDER), flip(ELBOW), 0.055),
        f'forearm.{side}': (f'upperarm.{side}', flip(ELBOW), flip(WRIST), 0.045),
        f'hand.{side}': (f'forearm.{side}', flip(WRIST), flip(FINGERTIPS), 0.04),
        f'thigh.{side}': ('hips', flip((0.095, 0.01, 0.93)), flip((0.1, 0.0, 0.5)), 0.085),
        f'shin.{side}': (f'thigh.{side}', flip((0.1, 0.0, 0.5)), flip((0.105, 0.025, 0.09)), 0.055),
        f'foot.{side}': (f'shin.{side}', flip((0.105, 0.025, 0.09)), flip((0.115, -0.1, 0.025)), 0.045),
        f'toe.{side}': (f'foot.{side}', flip((0.115, -0.1, 0.025)), flip((0.12, -0.17, 0.02)), 0.04),
    }


def build_armature(name='figure'):
    armature = bpy.data.objects.new(name, bpy.data.armatures.new(name))
    bpy.context.scene.collection.objects.link(armature)
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode='EDIT')
    for bone, (parent, head, tail, _) in BONES.items():
        edit = armature.data.edit_bones.new(bone)
        edit.head, edit.tail = head, tail
        edit.parent = armature.data.edit_bones[parent] if parent else None
    for edit in armature.data.edit_bones:
        edit.align_roll((0, -1, 0))  # so that turning about X always bends forward or back
    bpy.ops.object.mode_set(mode='OBJECT')
    return armature


def distance_to(point, head, tail):
    along = tail - head
    t = max(0.0, min(1.0, (point - head).dot(along) / along.length_squared))
    return (point - head - along * t).length


def weights_at(point, allowed=None):
    """Up to four joints and their shares. Closeness counts in multiples of a bone's reach."""
    found = {}
    for bone, (_, head, tail, reach) in BONES.items():
        if allowed and bone.split('.')[0] not in allowed:
            continue
        if bone.endswith('.L') and point.x < -0.035 or bone.endswith('.R') and point.x > 0.035:
            continue
        found[bone] = (distance_to(point, Vector(head), Vector(tail)) / reach + 0.08) ** -6
    best = sorted(found.items(), key=lambda item: -item[1])[:4]
    total = sum(share for _, share in best)
    return [(bone, share / total) for bone, share in best if share / total > 0.01]


def bind(mesh_object, armature, allowed=None):
    """Attaches a mesh to the figure. `allowed` limits which kinds of bones may move it."""
    groups = {bone: mesh_object.vertex_groups.new(name=bone) for bone in BONES}
    for vertex in mesh_object.data.vertices:
        for bone, share in weights_at(mesh_object.matrix_world @ vertex.co, allowed):
            groups[bone].add([vertex.index], share, 'REPLACE')
    mesh_object.parent = armature
    mesh_object.modifiers.new('figure', 'ARMATURE').object = armature


def mirrored(parts):
    """Adds the right side to a list of left side volume parts."""
    flip = lambda v: [-v[0], v[1], v[2]]
    return parts + [{key: flip(value) if key in ('center', 'start', 'end') else value for key, value in part.items()} for part in parts]
