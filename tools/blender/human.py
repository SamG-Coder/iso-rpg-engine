"""The human, without clothes: a body in separate zones, so garments can hide what they cover.

Models linen underclothes as part of the skin. Returns objects named after their zone.
"""
import bmesh
import bpy
import bl_shape
from mathutils import Matrix, Vector

from figure import ELBOW, FINGERTIPS, KNUCKLES, SHOULDER, WRIST, mirrored

SKIN = (0.50, 0.29, 0.19)
LINEN = (0.55, 0.50, 0.40)
HAIR = (0.075, 0.042, 0.024)
BEARD = (0.10, 0.056, 0.032)

# Zones from the top down. The first rule that fits a face wins.
ZONES = [
    ('head', lambda p: p.z > 1.5 and abs(p.x) < 0.12),
    ('hands', lambda p: (p - WRIST).dot(WRIST - ELBOW) > -0.002 and p.x > 0.3),
    ('arms', lambda p: p.x > 0.2 and p.z > 1.0),
    ('collar', lambda p: p.z > 1.37 and p.x < 0.11),
    ('torso', lambda p: p.z > 0.9),
    ('legs', lambda p: p.z > 0.13),
    ('feet', lambda p: True),
]


def sweep(start, end, radius, tip=None, **extra):
    return {'start': list(start), 'end': list(end), 'radius': radius, **({'tip': tip} if tip else {}), **extra}


def ball(center, radii, **extra):
    return {'center': list(center), 'radii': list(radii), **extra}


def body_parts():
    middle = [
        ball((0, 0.012, 1.31), (0.168, 0.116, 0.2)),  # ribs
        ball((0, 0.004, 1.11), (0.146, 0.104, 0.19)),  # belly
        ball((0, 0.012, 0.96), (0.142, 0.102, 0.115)),  # pelvis
        sweep((0, 0.02, 1.42), (0, -0.002, 1.6), 0.07, 0.06),  # neck
    ]
    sides = mirrored([
        sweep((0.04, 0.03, 1.49), (0.17, 0.018, 1.445), 0.045, 0.055),  # trapezius
        ball((0.08, -0.05, 1.35), (0.088, 0.042, 0.07)),  # chest muscle
        ball((0.075, 0.075, 1.36), (0.085, 0.045, 0.11)),  # shoulder blade
        ball((0.068, 0.068, 0.945), (0.07, 0.062, 0.085)),  # seat
        sweep(SHOULDER, SHOULDER.lerp(ELBOW, 0.35), 0.063, 0.053),  # shoulder cap
        sweep(SHOULDER.lerp(ELBOW, 0.3), ELBOW, 0.051, 0.04),
        sweep(ELBOW, ELBOW.lerp(WRIST, 0.35), 0.041, 0.043),
        sweep(ELBOW.lerp(WRIST, 0.3), WRIST, 0.043, 0.027),
        sweep((0.085, 0.01, 0.92), (0.098, 0.0, 0.52), 0.08, 0.055),  # thigh
        sweep((0.1, 0.0, 0.53), (0.1, 0.0, 0.46), 0.055, 0.051),  # knee
        ball((0.103, 0.028, 0.36), (0.052, 0.055, 0.125)),  # calf
        sweep((0.1, 0.004, 0.47), (0.105, 0.025, 0.1), 0.048, 0.036),
        sweep((0.105, 0.045, 0.045), (0.113, -0.08, 0.04), 0.042, 0.038),  # foot
        sweep((0.113, -0.06, 0.034), (0.118, -0.15, 0.024), 0.042, 0.026),
    ])
    return middle + sides


def hand_parts():
    along = (FINGERTIPS - WRIST).normalized()
    across = Vector((0.1, -1, 0.12)).cross(along).cross(along).normalized()
    if across.y > 0:
        across = -across  # toward the thumb
    parts = [sweep(WRIST - along * 0.03, WRIST + along * 0.02, 0.027, 0.028)]
    for i in range(4):  # palm, then one finger each
        side = across * (0.03 - i * 0.02)
        knuckle = KNUCKLES + side - along * (0.004 * abs(i - 1))
        parts.append(sweep(WRIST + side * 0.5, knuckle, 0.019, 0.0125))
        length = (0.078, 0.086, 0.08, 0.062)[i]
        curl = Vector((-0.28, 0, -0.1))
        bend = knuckle + (along + curl * 0.3).normalized() * length * 0.5
        parts.append(sweep(knuckle, bend, 0.0098, 0.009, smooth=0.006))
        parts.append(sweep(bend, bend + (along + curl).normalized() * length * 0.5, 0.009, 0.0075, smooth=0.004))
    root = WRIST + along * 0.028 + across * 0.024
    tip = root + (along * 0.75 + across * 0.75).normalized() * 0.05
    parts.append(sweep(root, tip, 0.0165, 0.0115))
    parts.append(sweep(tip, tip + (along + across * 0.25).normalized() * 0.032, 0.011, 0.0085))
    return parts


def volume(name, parts, voxel, smooth):
    """Blends parts into one mesh. Where surfaces nearly touch, finer voxels settle the matter."""
    for attempt in range(8):
        try:
            finer = voxel * 0.96 ** attempt
            bl_shape.command('shape', 'volume', {'name': name, 'parts': parts, 'voxel': finer, 'smooth': smooth})
            return bpy.data.objects[name]
        except ValueError as problem:
            if 'junction' not in str(problem):
                raise
    raise ValueError(f'{name} has surfaces too close together')


def paint(mesh_object, colour_at, roughness):
    """Linear colour with roughness in alpha, per vertex."""
    layer = mesh_object.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for vertex, item in zip(mesh_object.data.vertices, layer.data):
        item.color = (*colour_at(mesh_object.matrix_world @ vertex.co, vertex.normal), roughness)


def simplify(mesh_object, triangles):
    count = sum(len(face.vertices) - 2 for face in mesh_object.data.polygons)
    if count <= triangles:
        return
    modifier = mesh_object.modifiers.new('simplify', 'DECIMATE')
    modifier.ratio = triangles / count
    bpy.context.view_layer.objects.active = mesh_object
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def join(name, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for item in objects:
        item.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = objects[0].data.name = name
    return objects[0]


def reflected(mesh_object):
    """A copy on the other side of the body."""
    copy = mesh_object.copy()
    copy.data = mesh_object.data.copy()
    bpy.context.scene.collection.objects.link(copy)
    copy.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    copy.data.flip_normals()
    return copy


def split_into_zones(body):
    """Cuts the body into one object per zone. Their edges still meet exactly."""
    mirror = lambda p: Vector((abs(p.x), p.y, p.z))
    zone_of = lambda p: next(name for name, rule in ZONES if rule(mirror(p)))
    zones = []
    for name, _ in ZONES:
        part = body.copy()
        part.data = body.data.copy()
        part.name = part.data.name = name
        bpy.context.scene.collection.objects.link(part)
        mesh = bmesh.new()
        mesh.from_mesh(part.data)
        bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if zone_of(f.calc_center_median()) != name], context='FACES')
        mesh.to_mesh(part.data)
        mesh.free()
        if len(part.data.polygons):
            zones.append(part)
        else:
            bpy.data.objects.remove(part)
    bpy.data.objects.remove(body)
    return zones


def underclothes(p, _):
    """Sleeveless linen shirt and knee breeches."""
    side = abs(p.x)
    shirt = 0.88 < p.z < 1.47 - max(0.0, 0.05 - side) * 1.2 and side < 0.185
    breeches = 0.42 < p.z <= 0.95 and side < 0.3
    return LINEN if shirt or breeches else SKIN


def cut_below(mesh_object, height):
    mesh = bmesh.new()
    mesh.from_mesh(mesh_object.data)
    low = [f for f in mesh.faces if (mesh_object.matrix_world @ f.calc_center_median()).z < height]
    bmesh.ops.delete(mesh, geom=low, context='FACES')
    mesh.to_mesh(mesh_object.data)
    mesh.free()


def build_head():
    """BlenderCLI's head study, set on the neck, with hair and beard shaped around it."""
    bl_shape.command('human', 'head', {'seed': 21, 'shape': {'jaw_width': 0.35, 'brow': 0.3, 'nose_projection': 0.1,
                                                             'lip_volume': -0.1, 'cheek_volume': -0.1, 'asymmetry': 0.1}})
    head = bpy.data.objects['Head']
    eyes = [item for item in bpy.data.objects if item.name.startswith('Head.Eye')]
    for item in [head, *eyes]:
        item.matrix_world.translation += Vector((0, -0.012, 1.672))
    bpy.context.view_layer.update()
    cut_below(head, 1.55)
    simplify(head, 9000)

    def skin(p, normal):
        lips = max(0.0, 1 - ((p.x / 0.027) ** 2 + ((p.z - 1.604) / 0.0085) ** 2)) if p.y < -0.085 else 0
        cheek = max(0.0, 1 - ((abs(p.x) - 0.042) ** 2 + (p.z - 1.635) ** 2) / 0.0007) * 0.5
        flushed = (SKIN[0] * 1.02, SKIN[1] * 0.72, SKIN[2] * 0.72)
        share = min(1.0, lips * 1.2 + cheek)
        colour = [a + (b - a) * share for a, b in zip(SKIN, flushed)]
        stubble = 0.35 * max(0.0, min(1.0, (1.612 - p.z) / 0.02)) * (p.y < 0.0) * (p.z > 1.55)
        return [a + (b - a) * stubble for a, b in zip(colour, BEARD)]

    paint(head, skin, 0.5)
    for eye in eyes:
        simplify(eye, 400)
        centre = sum((eye.matrix_world @ v.co for v in eye.data.vertices), Vector()) / len(eye.data.vertices)
        paint(eye, lambda p, n: (0.01, 0.008, 0.006) if (p - centre).xz.length < 0.0034 else
              (0.10, 0.16, 0.17) if (p - centre).xz.length < 0.0068 else (0.62, 0.58, 0.52), 0.12)

    hair = volume('hair', [
        ball((0, 0.01, 1.716), (0.086, 0.108, 0.086)),
        ball((0, 0.056, 1.64), (0.078, 0.058, 0.098)),
        *mirrored([sweep((0.07, 0.004, 1.71), (0.074, 0.03, 1.6), 0.022, 0.016)]),
        ball((0, -0.1, 1.668), (0.066, 0.062, 0.084), op='subtract', smooth=0.014),
    ], 0.006, 0.02)
    combed = hair.modifiers.new('combed', 'DISPLACE')
    combed.texture = bpy.data.textures.new('combed', 'CLOUDS')
    combed.texture.noise_scale, combed.strength = 0.012, 0.008
    bpy.context.view_layer.objects.active = hair
    bpy.ops.object.modifier_apply(modifier='combed')
    simplify(hair, 2500)
    paint(hair, lambda p, n: [c * (0.75 + 0.5 * ((p.x * 190 + p.z * 60) % 1)) for c in HAIR], 0.55)
    return join('face', [head, *eyes, hair])


def build_human():
    body = volume('body', body_parts(), 0.0115, 0.045)
    cut = bmesh.new()
    cut.from_mesh(body.data)
    beyond = lambda p: (Vector((abs(p.x), p.y, p.z)) - WRIST).dot(WRIST - ELBOW) > -0.002 and abs(p.x) > 0.3
    bmesh.ops.delete(cut, geom=[f for f in cut.faces if beyond(f.calc_center_median())], context='FACES')
    cut.to_mesh(body.data)
    cut.free()
    simplify(body, 9000)
    hand = volume('hand', hand_parts(), 0.0031, 0.009)
    simplify(hand, 1800)
    body = join('body', [body, hand, reflected(hand)])
    bpy.ops.object.shade_smooth()
    paint(body, underclothes, 0.6)
    zones = split_into_zones(body)
    face = build_head()
    head = next(zone for zone in zones if zone.name == 'head')
    zones[zones.index(head)] = join('head', [head, face])
    bpy.ops.object.shade_smooth()
    return zones
