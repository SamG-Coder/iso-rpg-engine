"""The figure every character shares: its joints, and how any mesh around it follows them.

Metres, Z up, facing -Y, standing in an A-pose. Fitted clothes share the body's proximity
weights. Garments can supply their own weights for loose fabric and rigid soles.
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
FINGER_BEND = KNUCKLES.lerp(FINGERTIPS, 0.45)
ALONG_HAND = (FINGERTIPS - WRIST).normalized()
THUMBWARD = ALONG_HAND.cross(ALONG_HAND.cross(Vector((-0.1, 1, -0.12)))).normalized()

# The upper arm turns about the ball of its bone, 4 cm below the top of the shoulder. The spine runs
# near the back, and the head nods on a point between the ear lobes.
ARM_JOINT = SHOULDER + ARM * 0.018

# name: (parent, head, tail, reach). Reach is how thick the body is around the bone.
BONES = {
    'hips': (None, (0, 0.012, 0.95), (0, 0.030, 1.06), 0.12),
    'spine': ('hips', (0, 0.030, 1.06), (0, 0.036, 1.24), 0.14),
    'chest': ('spine', (0, 0.036, 1.24), (0, 0.026, 1.475), 0.15),
    'neck': ('chest', (0, 0.026, 1.475), (0, 0.010, 1.61), 0.058),
    'head': ('neck', (0, 0.010, 1.61), (0, 0.0, 1.79), 0.09),
}
for side, sign in (('L', 1), ('R', -1)):
    flip = lambda v: (v[0] * sign, v[1], v[2])
    BONES |= {
        f'shoulder.{side}': ('chest', flip((0.025, -0.005, 1.452)), flip(ARM_JOINT), 0.07),
        f'upperarm.{side}': (f'shoulder.{side}', flip(ARM_JOINT), flip(ELBOW), 0.055),
        f'forearm.{side}': (f'upperarm.{side}', flip(ELBOW), flip(WRIST), 0.045),
        f'hand.{side}': (f'forearm.{side}', flip(WRIST), flip(KNUCKLES), 0.04),
        f'fingers.{side}': (f'hand.{side}', flip(KNUCKLES), flip(FINGER_BEND), 0.025),
        f'tips.{side}': (f'fingers.{side}', flip(FINGER_BEND), flip(FINGERTIPS), 0.025),
        f'thigh.{side}': ('hips', flip((0.089, 0.006, 0.925)), flip((0.098, 0.003, 0.49)), 0.085),
        f'shin.{side}': (f'thigh.{side}', flip((0.098, 0.003, 0.49)), flip((0.105, 0.019, 0.085)), 0.055),
        f'foot.{side}': (f'shin.{side}', flip((0.105, 0.019, 0.085)), flip((0.114, -0.115, 0.022)), 0.045),
        f'toe.{side}': (f'foot.{side}', flip((0.114, -0.115, 0.022)), flip((0.118, -0.18, 0.015)), 0.04),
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
        if bone.startswith(('fingers.', 'tips.')):
            continue  # The four fingers share a bend across the palm.
        if allowed and bone.split('.')[0] not in allowed:
            continue
        if bone.endswith('.L') and point.x < -0.035 or bone.endswith('.R') and point.x > 0.035:
            continue
        found[bone] = (distance_to(point, Vector(head), Vector(tail)) / reach + 0.08) ** -6
    return strongest(found)


def strongest(found):
    best = sorted(found.items(), key=lambda item: -item[1])[:4]
    total = sum(share for _, share in best)
    return [(bone, share / total) for bone, share in best if share / total > 0.01]


def neck_weights(point):
    """Share the torso weights at the collar and the head weights at the jaw."""
    blend = min(1, max(0, (point.z - 1.45) / 0.065))
    # The neck zone also extends sideways over the clavicles.
    blend *= min(1, max(0, (0.085 - abs(point.x)) / 0.02))
    if blend == 0:
        return weights_at(point)
    if blend == 1:
        return weights_at(point, {'head', 'neck'})
    shoulders = dict(weights_at(point))
    head = dict(weights_at(point, {'head', 'neck'}))
    return strongest({bone: (1 - blend) * shoulders.get(bone, 0) + blend * head.get(bone, 0)
                      for bone in shoulders | head})


def finger_weights(point):
    """Blend across two rows of knuckles on the bare hand and the fitted glove."""
    local = Vector((abs(point.x), point.y, point.z)) - KNUCKLES
    along = local.dot(ALONG_HAND)
    if along < -0.012 or local.dot(THUMBWARD) > 0.049:  # keep the thumb with the palm
        return None
    side = 'L' if point.x > 0 else 'R'
    curl = min(1, (along + 0.012) / 0.024)
    past_bend = along - (FINGER_BEND - KNUCKLES).length
    tip = max(0, min(1, (past_bend + 0.012) / 0.024))
    return [(f'hand.{side}', 1 - curl), (f'fingers.{side}', curl - tip), (f'tips.{side}', tip)]


def bind(mesh_object, armature, allowed=None):
    """Bind by proximity to the allowed bones, or use a garment's own weight function."""
    groups = {bone: mesh_object.vertex_groups.new(name=bone) for bone in BONES}
    if mesh_object.name == 'neck':
        allowed = neck_weights
    for vertex in mesh_object.data.vertices:
        point = mesh_object.matrix_world @ vertex.co
        weights = finger_weights(point) if mesh_object.name in ('hands', 'gloves') else None
        if weights is None:
            weights = allowed(point) if callable(allowed) else weights_at(point, allowed)
        for bone, share in weights:
            if share > 0:
                groups[bone].add([vertex.index], share, 'REPLACE')
    mesh_object.parent = armature
    mesh_object.modifiers.new('figure', 'ARMATURE').object = armature


def mirrored(parts):
    """Adds the right side to a list of left side volume parts."""
    flip = lambda v: [-v[0], v[1], v[2]]
    return parts + [{key: flip(value) if key in ('center', 'start', 'end') else value for key, value in part.items()} for part in parts]


# Joints that should sit in the middle of the limb around them, and the direction of that limb.
CENTRED = {'forearm': ELBOW - SHOULDER, 'hand': WRIST - ELBOW, 'shin': Vector((0, 0, -1)), 'foot': Vector((0, 0, -1)), 'neck': None, 'thigh': None, 'upperarm': None}


def measure_joints(skin_tree):
    """How far each joint lies from the middle of the body around it, in millimetres, and how deep
    it lies below the skin. Returns {bone: (off centre or None, depth)}."""
    found = {}
    for bone, (_, head, _, _) in BONES.items():
        kind = bone.split('.')[0]
        if kind not in CENTRED:
            continue
        point, along = Vector(head), CENTRED[kind]
        depth = skin_tree.find_nearest(point)[3]
        inside = len([1 for way in ((1, 0.01, 0.02), (-1, 0.02, 0.01), (0.01, 1, 0.03), (0.02, -1, 0.01)) if skin_tree.ray_cast(point, Vector(way))[0]]) == 4
        off = None
        if along is not None:
            if bone.endswith('.R'):
                along = Vector((-along.x, along.y, along.z))
            side = along.cross(Vector((0, 1, 0))).normalized()
            hits = [skin_tree.ray_cast(point, way)[0] for way in (side, -side, side.cross(along).normalized(), -side.cross(along).normalized())]
            middle = ((hits[0] + hits[1]) / 2 - point) + ((hits[2] + hits[3]) / 2 - point)
            off = round(middle.length * 1000, 1)
        found[bone] = (off, round(depth * 1000, 1), inside)
    return found
