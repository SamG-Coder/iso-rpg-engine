"""Medieval clothes, each garment its own mesh. None of them knows the body.

A garment is grown as a volume around the shared figure, opened where arms, legs and head come
out, pleated, and painted. `hides` lists the body zones that nobody can see while it is worn.
"""
import math

import bmesh
import bpy
from mathutils import Vector, noise

from figure import ELBOW, FINGERTIPS, SHOULDER, WRIST, mirrored
from human import ball, join, paint, reflected, simplify, sweep, volume

WOOL = (0.155, 0.034, 0.026)
TRIM = (0.36, 0.21, 0.055)
HOSE = (0.052, 0.045, 0.036)
LEATHER = (0.085, 0.040, 0.018)
WORN_LEATHER = (0.15, 0.078, 0.036)
CLOAK = (0.038, 0.055, 0.047)
IRON = (0.32, 0.31, 0.30)
BRASS = (0.48, 0.32, 0.10)

SIDES = (1, -1)
DOWN_ARM = (WRIST - ELBOW).normalized()
grain = lambda p, scale: 0.5 + 0.5 * noise.noise(Vector(p) * scale)
worn = lambda colour, p, scale=40, depth=0.3: [c * (1 - depth / 2 + depth * grain(p, scale)) for c in colour]


def open_up(mesh_object, removed):
    """Deletes the faces a rule picks, then evens out the ragged edge this leaves."""
    mesh = bmesh.new()
    mesh.from_mesh(mesh_object.data)
    bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if removed(f.calc_center_median())], context='FACES')
    rim = {v: [e.other_vert(v) for e in v.link_edges if e.is_boundary] for v in mesh.verts if v.is_boundary}
    for _ in range(12):
        even = {v: (v.co * 2 + sum((n.co for n in near), Vector())) / (2 + len(near)) for v, near in rim.items()}
        for v, co in even.items():
            v.co = co
    mesh.to_mesh(mesh_object.data)
    mesh.free()


def shape(mesh_object, moved):
    for vertex in mesh_object.data.vertices:
        vertex.co = moved(vertex.co.copy())


def thicken(mesh_object, thickness):
    modifier = mesh_object.modifiers.new('thick', 'SOLIDIFY')
    modifier.thickness, modifier.offset = thickness, -1
    bpy.context.view_layer.objects.active = mesh_object
    bpy.ops.object.modifier_apply(modifier='thick')


def finish(mesh_object, triangles, colour_at, roughness, thickness=0.006):
    simplify(mesh_object, triangles)
    if thickness:
        thicken(mesh_object, thickness)
    paint(mesh_object, colour_at, roughness)
    mesh_object.data.shade_smooth()
    return mesh_object


def in_sleeve(p):
    """How far along the lower arm a point is: 0 at the elbow, 1 at the wrist."""
    return (Vector((abs(p.x), p.y, p.z)) - ELBOW).dot(DOWN_ARM) / (WRIST - ELBOW).length


def tunic():
    """Knee-length wool tunic with a pleated skirt and woven trim."""
    hem, waist = 0.6, 1.04
    body = volume('tunic', [
        ball((0, 0.012, 1.31), (0.192, 0.14, 0.215)),
        ball((0, 0.0, 1.1), (0.166, 0.126, 0.2)),
        sweep((0, 0.008, 1.04), (0, 0.004, hem - 0.1), 0.158, 0.272),
        *mirrored([
            sweep((0.04, 0.03, 1.48), (0.17, 0.014, 1.45), 0.06, 0.066),
            ball((0.08, -0.052, 1.35), (0.1, 0.058, 0.085)),
            sweep(SHOULDER, ELBOW, 0.071, 0.058),
            sweep(ELBOW, WRIST + DOWN_ARM * 0.1, 0.057, 0.043),
        ]),
    ], 0.0115, 0.05)
    open_up(body, lambda p: p.z < hem or in_sleeve(p) > 0.93 and abs(p.x) > 0.3
            or p.z > 1.485 - max(0.0, -p.y - 0.02) * 0.4 and abs(p.x) < 0.082)

    def pleated(p):
        if p.z >= waist or abs(p.x) > 0.36:
            return p
        fall = (waist - p.z) / (waist - hem)
        angle = math.atan2(p.x, -p.y)
        wave = math.sin(angle * 11 + 0.8 * math.sin(angle * 3)) * 0.6 + math.sin(angle * 19 + 2) * 0.3
        return Vector((p.x * (1 + 0.1 * fall * wave), (p.y - 0.01) * (0.86 + 0.1 * fall * wave) + 0.01, p.z))
    shape(body, pleated)

    def cloth(p, _):
        at_hem = p.z < hem + 0.035 and abs(p.x) < 0.4 and in_sleeve(p) < 0.5
        at_cuff = abs(p.x) > 0.3 and in_sleeve(p) > 0.8
        at_neck = p.z > 1.452 - max(0.0, -p.y - 0.02) * 0.4 and abs(p.x) < 0.1
        if at_hem or at_cuff or at_neck:
            return worn(TRIM, p, 220, 0.9)
        return worn(WOOL, p, 55, 0.35)
    return finish(body, 8000, cloth, 0.88)


def hose():
    """Close-fitting wool trousers."""
    legs = volume('hose', [
        ball((0, 0.012, 0.965), (0.156, 0.116, 0.115)),
        *mirrored([
            ball((0.07, 0.068, 0.945), (0.082, 0.074, 0.095)),
            sweep((0.085, 0.01, 0.92), (0.099, 0.0, 0.5), 0.088, 0.068),
            ball((0.103, 0.026, 0.36), (0.066, 0.068, 0.13)),
            sweep((0.1, 0.0, 0.5), (0.105, 0.025, 0.08), 0.066, 0.052),
        ]),
    ], 0.0115, 0.035)
    open_up(legs, lambda p: p.z > 1.03 or p.z < 0.13)
    shape(legs, lambda p: p + Vector((0, 0.005 * math.sin(p.z * 62 + p.x * 9), 0)) * (1 - abs(p.z - 0.5) * 1.4))
    return finish(legs, 3000, lambda p, n: worn(HOSE, p, 60, 0.4), 0.92)


def boots():
    """Turned-down leather boots with a sole and a strap."""
    boot = volume('boots', [
        sweep((0.1, 0.004, 0.43), (0.105, 0.026, 0.1), 0.078, 0.06),
        ball((0.103, 0.026, 0.34), (0.08, 0.084, 0.15)),
        sweep((0.105, 0.05, 0.055), (0.113, -0.08, 0.05), 0.055, 0.05),
        sweep((0.113, -0.06, 0.045), (0.12, -0.165, 0.034), 0.052, 0.036),
    ], 0.0095, 0.03)
    open_up(boot, lambda p: p.z > 0.4)
    shape(boot, lambda p: Vector((p.x, p.y, max(p.z, 0.004))) + Vector((0, 0.004 * math.sin(p.z * 95), 0)) * (0.08 < p.z < 0.3))
    cuff = volume('cuff', [sweep((0.101, 0.012, 0.42), (0.101, 0.016, 0.34), 0.092, 0.093)], 0.01, 0.01)
    open_up(cuff, lambda p: p.z > 0.405 or p.z < 0.335)
    strap = volume('strap', [sweep((0.105, 0.03, 0.135), (0.106, 0.015, 0.12), 0.063, 0.063)], 0.008, 0.01)
    open_up(strap, lambda p: not 0.112 < p.z < 0.142)

    def leather(p, _):
        return (0.02, 0.013, 0.009) if p.z < 0.02 else worn(LEATHER, p, 30, 0.6)
    finish(boot, 1500, leather, 0.55)
    finish(cuff, 300, lambda p, n: worn(WORN_LEATHER, p, 30, 0.5), 0.6)
    finish(strap, 200, lambda p, n: worn(WORN_LEATHER, p, 60, 0.4), 0.5)
    left = join('boots', [boot, cuff, strap])
    return join('boots', [left, reflected(left)])


def ring(name, height, rx, ry, thickness, width, segments=56, centre_y=0.006):
    """A flat band around the body."""
    mesh = bpy.data.meshes.new(name)
    corners = []
    for i in range(segments):
        a = i / segments * math.tau
        for grow, z in ((0, -width), (thickness, -width), (thickness, width), (0, width)):
            corners.append((math.sin(a) * (rx + grow), centre_y - math.cos(a) * (ry + grow), height + z / 2))
    faces = [(i * 4 + k, i * 4 + (k + 1) % 4, (i + 1) % segments * 4 + (k + 1) % 4, (i + 1) % segments * 4 + k)
             for i in range(segments) for k in range(4)]
    mesh.from_pydata(corners, [], [face[::-1] for face in faces])
    item = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(item)
    return item


def belt():
    """Belt with a buckle, a pouch and a sheathed knife."""
    strap = ring('belt', 1.035, 0.174, 0.137, 0.009, 0.036)
    paint(strap, lambda p, n: worn(LEATHER, p, 60, 0.5), 0.45)
    bpy.ops.mesh.primitive_torus_add(location=(0, -0.146, 1.035), rotation=(math.pi / 2, 0, 0), major_radius=0.026,
                                     minor_radius=0.0055, major_segments=20, minor_segments=8)
    buckle = bpy.context.object
    bpy.ops.object.transform_apply()
    paint(buckle, lambda p, n: BRASS, 0.28)
    tail = volume('tail', [sweep((0.03, -0.146, 1.03), (0.052, -0.163, 0.83), 0.012, 0.011)], 0.0055, 0.003)
    shape(tail, lambda p: Vector((p.x, -0.15 + (p.y + 0.15) * 0.35 - (1.03 - p.z) * 0.1, p.z)))
    paint(tail, lambda p, n: worn(LEATHER, p, 60, 0.5), 0.45)
    pouch = volume('pouch', [ball((-0.165, -0.085, 0.965), (0.045, 0.034, 0.052)), ball((-0.165, -0.092, 0.99), (0.05, 0.036, 0.026))], 0.007, 0.008)
    paint(pouch, lambda p, n: worn(WORN_LEATHER, p, 45, 0.5), 0.6)
    sheath = volume('sheath', [sweep((0.196, 0.03, 1.02), (0.226, 0.05, 0.76), 0.02, 0.009)], 0.0055, 0.004)
    paint(sheath, lambda p, n: BRASS if p.z < 0.785 else worn(LEATHER, p, 45, 0.5), 0.45)
    hilt = volume('hilt', [sweep((0.194, 0.028, 1.03), (0.183, 0.02, 1.125), 0.0125, 0.011),
                           sweep((0.192, -0.005, 1.04), (0.196, 0.06, 1.036), 0.008, 0.008),
                           ball((0.182, 0.019, 1.135), (0.015, 0.015, 0.013))], 0.0048, 0.004)
    paint(hilt, lambda p, n: worn(WORN_LEATHER, p, 90, 0.6) if 1.048 < p.z < 1.12 else IRON, 0.35)
    parts = [strap, buckle, tail, pouch, sheath, hilt]
    for part in parts:
        simplify(part, 600)
        part.data.shade_smooth()
    strap.data.shade_flat()
    return join('belt', parts)


def gloves():
    """Leather gauntlets with a flared cuff."""
    along = (FINGERTIPS - WRIST).normalized()
    from human import hand_parts
    thick = [{**part, 'radius': part['radius'] + 0.0042, 'tip': part.get('tip', part['radius']) + 0.004} for part in hand_parts()]
    hand = volume('gloves', thick, 0.0034, 0.009)
    cuff = volume('cuff', [sweep(WRIST + along * 0.02, ELBOW.lerp(WRIST, 0.45), 0.04, 0.068)], 0.008, 0.01)
    open_up(cuff, lambda p: in_sleeve(p) < 0.52 or in_sleeve(p) > 1.04)
    finish(hand, 2000, lambda p, n: worn(LEATHER, p, 60, 0.5), 0.5, thickness=0)
    finish(cuff, 400, lambda p, n: worn(WORN_LEATHER if in_sleeve(p) > 0.6 else TRIM, p, 50, 0.5), 0.55)
    left = join('gloves', [hand, cuff])
    return join('gloves', [left, reflected(left)])


def cloak():
    """Long wool cloak with the hood down, closed by a brooch."""
    hem = 0.16
    cape = volume('cloak', [
        sweep((0, 0.05, 1.46), (0, 0.15, hem - 0.2), 0.2, 0.4),
        *mirrored([sweep((0.05, 0.02, 1.47), (0.2, 0.016, 1.43), 0.092, 0.098), sweep((0.2, 0.02, 1.43), (0.27, 0.05, 1.2), 0.095, 0.11)]),
    ], 0.016, 0.07)
    open_up(cape, lambda p: p.z < hem or p.z > 1.5 - max(0.0, -p.y) * 0.5 and abs(p.x) < 0.1
            or p.y < -0.02 - max(0.0, p.z - 1.3) * 1.0 and abs(p.x) < 0.5 and not p.z > 1.395)

    def draped(p):
        fall = max(0.0, (1.36 - p.z) / 1.2)
        angle = math.atan2(p.x, p.y - 0.02)
        wave = math.sin(angle * 8 + 0.5) * 0.65 + math.sin(angle * 13 + p.z * 1.5) * 0.35
        reach = 1 + 0.12 * fall * wave
        depth = 0.62 + 0.1 * fall if p.y > 0.06 else 1.0
        return Vector((p.x * reach, 0.06 + (p.y - 0.06) * depth * reach + 0.03 * fall, p.z))
    shape(cape, draped)
    hood = volume('hood', [ball((0, 0.1, 1.49), (0.125, 0.085, 0.075)), ball((0, 0.13, 1.42), (0.1, 0.06, 0.1)),
                           *mirrored([sweep((0.1, 0.06, 1.5), (0.115, -0.03, 1.49), 0.04, 0.024)])], 0.01, 0.035)
    shape(hood, lambda p: p + Vector((0, 0.008 * math.sin(p.x * 55), 0.006 * math.sin(p.x * 70 + p.y * 30))))
    cloth = lambda p, n: worn(CLOAK if p.z > hem + 0.03 else [c * 0.55 for c in CLOAK], p, 26, 0.45)
    finish(cape, 4500, cloth, 0.95, 0.009)
    finish(hood, 1500, cloth, 0.95, 0)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.021, location=(0.0, -0.178, 1.41), scale=(1, 0.45, 1))
    brooch = bpy.context.object
    bpy.ops.object.transform_apply()
    paint(brooch, lambda p, n: BRASS, 0.25)
    return join('cloak', [cape, hood, brooch])


# What each garment is called in the game, the zones it hides, and the bones that may move it.
TORSO = {'hips', 'spine', 'chest', 'shoulder', 'neck'}
WARDROBE = [
    (tunic, ['torso', 'arms'], TORSO | {'upperarm', 'forearm', 'thigh'}),
    (hose, ['legs'], {'hips', 'thigh', 'shin'}),
    (boots, ['feet'], {'shin', 'foot', 'toe'}),
    (belt, [], {'hips'}),
    (gloves, ['hands'], {'forearm', 'hand'}),
    (cloak, [], {'hips', 'spine', 'chest', 'shoulder', 'thigh'}),
]
