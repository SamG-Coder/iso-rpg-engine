"""Medieval clothes, each garment its own mesh, grown from the figure by the thickness of the cloth.

`hides` lists the parts nobody can see while a garment is worn, so nothing can poke through.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector, noise

import form
from figure import ELBOW, KNUCKLES, WRIST
from human import copy_of, join, paint, simplify

LINEN = (0.56, 0.50, 0.39)
WOOL = (0.155, 0.034, 0.026)
TRIM = (0.36, 0.21, 0.055)
HOSE = (0.052, 0.045, 0.036)
LEATHER = (0.085, 0.040, 0.018)
WORN_LEATHER = (0.15, 0.078, 0.036)
CLOAK = (0.038, 0.055, 0.047)
IRON = (0.32, 0.31, 0.30)
BRASS = (0.48, 0.32, 0.10)

DOWN_ARM = (WRIST - ELBOW).normalized()
LOW, HIGH = (0, -0.32, -0.02), (0.76, 0.34, 1.6)

grain = lambda p, scale: 0.5 + 0.5 * noise.noise(Vector(p) * scale)
worn = lambda colour, p, scale=40, depth=0.3: [c * (1 - depth / 2 + depth * grain(p, scale)) for c in colour]


def in_sleeve(p):
    """How far along the lower arm a point is: 0 at the elbow, 1 at the wrist."""
    return (Vector((abs(p.x), p.y, p.z)) - ELBOW).dot(DOWN_ARM) / (WRIST - ELBOW).length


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


def finish(mesh_object, triangles, colour_at, roughness, thickness=0.005):
    simplify(mesh_object, triangles)
    if thickness:
        thicken(mesh_object, thickness)
    paint(mesh_object, colour_at, roughness)
    mesh_object.data.shade_smooth()
    return mesh_object


def small(name, field, middle, reach, voxel):
    """A small item that exists on one side only."""
    middle = Vector(middle)
    return form.solid(name, field, middle - Vector(reach), middle + Vector(reach), voxel, mirror=False)


def linen():
    """Knee breeches of plain linen, worn under everything."""
    cloth = form.solid('linen', form.grown(form.union(form.trunk(), form.leg(), smooth=0.035), lambda p: 0.005 + 0.002 * np.sin(p[:, 2] * 31 + 2 * np.sin(p[:, 0] * 23 + p[:, 1] * 17)) * np.sin(p[:, 0] * 37 + p[:, 2] * 9)), LOW, HIGH, 0.007)
    open_up(cloth, lambda p: p.z < 0.47 or p.z > 1.02)
    tied = lambda p: p.z > 1.0 or p.z < 0.485
    return finish(cloth, 3500, lambda p, n: worn([c * (0.72 if tied(p) else 1) for c in LINEN], p, 60, 0.2), 0.9, 0.003)


def tunic():
    """Knee-length wool tunic with a pleated skirt and woven trim."""
    hem, waist = 0.6, 1.03
    skirt = form.column([(1.16, 0, 0.004, 0.157, 0.118, 0.092), (1.04, 0, 0.004, 0.170, 0.122, 0.112), (0.95, 0, 0.005, 0.190, 0.132, 0.140),
                         (0.80, 0, 0.005, 0.218, 0.158, 0.168), (0.60, 0, 0.005, 0.252, 0.196, 0.200), (0.50, 0, 0.005, 0.268, 0.214, 0.215)])
    upper = form.grown(form.union(form.trunk(), form.arm(), smooth=0.06), 0.013)
    body = form.solid('tunic', form.union(upper, skirt, smooth=0.04), LOW, HIGH, 0.0095)
    neck = lambda p: 1.487 - max(0.0, -p.y - 0.02) * 0.45
    open_up(body, lambda p: p.z < hem or in_sleeve(p) > 0.93 and abs(p.x) > 0.3 or p.z > neck(p) and abs(p.x) < 0.1)

    def pleated(p):
        if p.z >= waist or abs(p.x) > 0.36:
            return p
        fall = (waist - p.z) / (waist - hem)
        angle = math.atan2(p.x, -p.y)
        wave = math.sin(angle * 11 + 0.8 * math.sin(angle * 3)) * 0.6 + math.sin(angle * 19 + 2) * 0.3
        return Vector((p.x * (1 + 0.1 * fall * wave), (p.y - 0.005) * (1 + 0.1 * fall * wave) + 0.005, p.z))
    shape(body, pleated)

    def cloth(p, _):
        at_hem = p.z < hem + 0.035 and abs(p.x) < 0.4 and in_sleeve(p) < 0.5
        at_cuff = abs(p.x) > 0.3 and in_sleeve(p) > 0.8
        at_neck = p.z > neck(p) - 0.03 and abs(p.x) < 0.118
        return worn(TRIM, p, 220, 0.9) if at_hem or at_cuff or at_neck else worn(WOOL, p, 55, 0.35)
    return finish(body, 10000, cloth, 0.88)


def hose():
    """Close-fitting wool trousers."""
    legs = form.solid('hose', form.grown(form.union(form.trunk(), form.leg(), smooth=0.035), lambda p: 0.008 + 0.003 * np.sin(p[:, 2] * 62 + p[:, 0] * 9)), LOW, HIGH, 0.0085)
    open_up(legs, lambda p: p.z > 1.03 or p.z < 0.2)
    return finish(legs, 3500, lambda p, n: worn(HOSE, p, 60, 0.4), 0.92)


def boots():
    """Turned-down leather boots with a sole and a strap."""
    leg = form.union(form.leg(), form.foot(), smooth=0.03)
    boot = form.solid('boots', form.grown(leg, lambda p: 0.012 + 0.0025 * np.sin(p[:, 2] * 95) * ((p[:, 2] > 0.09) & (p[:, 2] < 0.3))), LOW, (0.3, 0.2, 0.5), 0.008)
    open_up(boot, lambda p: p.z > 0.4)
    shape(boot, lambda p: Vector((p.x, p.y, max(p.z, -0.006))))
    cuff = form.solid('cuff', form.grown(form.leg(), 0.023), (0, -0.2, 0.3), (0.3, 0.2, 0.45), 0.009)
    open_up(cuff, lambda p: p.z > 0.41 or p.z < 0.335)
    strap = form.solid('strap', form.grown(leg, 0.019), (0, -0.2, 0.08), (0.3, 0.2, 0.2), 0.007)
    open_up(strap, lambda p: not 0.118 < p.z < 0.148)
    finish(boot, 5000, lambda p, n: (0.02, 0.013, 0.009) if p.z < 0.008 else worn(LEATHER, p, 30, 0.6), 0.55, 0)
    finish(cuff, 900, lambda p, n: worn(WORN_LEATHER, p, 30, 0.5), 0.6)
    finish(strap, 700, lambda p, n: worn(WORN_LEATHER, p, 60, 0.4), 0.5)
    return join('boots', [boot, cuff, strap])


def belt():
    """Belt with a buckle, a pouch and a sheathed knife."""
    # It lies around the tunic, so it is grown from the same waist.
    waist = form.column([(0.98, 0, 0.004, 0.196, 0.142, 0.143), (1.04, 0, 0.004, 0.190, 0.138, 0.133), (1.09, 0, 0.004, 0.186, 0.135, 0.122)])
    strap = form.solid('belt', waist, LOW, HIGH, 0.007)
    open_up(strap, lambda p: not 1.018 < p.z < 1.056)
    finish(strap, 900, lambda p, n: worn(LEATHER, p, 60, 0.5), 0.45, 0.007)
    front = -0.141
    bpy.ops.mesh.primitive_torus_add(location=(0, front, 1.037), rotation=(math.pi / 2, 0, 0), major_radius=0.026,
                                     minor_radius=0.005, major_segments=20, minor_segments=8)
    buckle = bpy.context.object
    bpy.ops.object.transform_apply()
    paint(buckle, lambda p, n: BRASS, 0.28)
    tail = small('tail', form.union(form.sweep((0.028, front, 1.03), (0.034, front - 0.016, 0.94), 0.011), form.sweep((0.034, front - 0.016, 0.94), (0.036, front - 0.05, 0.82), 0.011, 0.009), smooth=0.005),
                 (0.034, front - 0.02, 0.92), (0.03, 0.06, 0.14), 0.0045)
    paint(tail, lambda p, n: worn(LEATHER, p, 60, 0.5), 0.45)
    pouch = small('pouch', form.union(form.ball((-0.165, -0.092, 0.965), (0.045, 0.034, 0.052)), form.ball((-0.165, -0.099, 0.99), (0.05, 0.036, 0.026)), smooth=0.006),
                  (-0.165, -0.095, 0.97), (0.07, 0.06, 0.08), 0.005)
    paint(pouch, lambda p, n: worn(WORN_LEATHER, p, 45, 0.5), 0.6)
    knife = form.union(form.sweep((0.203, 0.02, 1.02), (0.246, 0.04, 0.76), 0.019, 0.009), form.sweep((0.201, 0.018, 1.03), (0.188, 0.01, 1.125), 0.0125, 0.011),
                       form.sweep((0.199, -0.015, 1.04), (0.203, 0.05, 1.036), 0.007), form.ball((0.187, 0.009, 1.135), (0.015, 0.015, 0.013)), smooth=0.003)
    sheath = small('sheath', knife, (0.21, 0.02, 0.95), (0.07, 0.06, 0.22), 0.0045)
    paint(sheath, lambda p, n: IRON if p.z > 1.12 or 1.026 < p.z < 1.05 else worn(WORN_LEATHER, p, 90, 0.6) if p.z > 1.05 else BRASS if p.z < 0.785 else worn(LEATHER, p, 45, 0.5), 0.4)
    parts = [strap, buckle, tail, pouch, sheath]
    for part in parts:
        simplify(part, 1500)
        part.data.shade_smooth()
    return join('belt', parts)


def gloves():
    """Leather gauntlets with a flared cuff."""
    # Grown as a field the fingers would fuse, so the clean surface of the hand is pushed out instead.
    hands = form.solid('gloves', form.hand(), (0.4, -0.2, 0.7), (0.76, 0.1, 1.1), 0.0042, mirror=False)
    leather = hands.modifiers.new('leather', 'DISPLACE')
    leather.strength, leather.mid_level = 0.0022, 0
    bpy.context.view_layer.objects.active = hands
    bpy.ops.object.modifier_apply(modifier='leather')
    cuff = small('cuff', form.sweep(WRIST + DOWN_ARM * 0.02, ELBOW.lerp(WRIST, 0.4), 0.038, 0.066), ELBOW.lerp(WRIST, 0.7), (0.16, 0.12, 0.16), 0.007)
    open_up(cuff, lambda p: in_sleeve(p) < 0.5 or in_sleeve(p) > 1.04)
    finish(hands, 3000, lambda p, n: worn(LEATHER, p, 60, 0.5), 0.5, thickness=0)
    finish(cuff, 600, lambda p, n: worn(WORN_LEATHER if in_sleeve(p) > 0.6 else TRIM, p, 50, 0.5), 0.55)
    left = join('gloves', [hands, cuff])
    right = copy_of(left, 'right')
    for vertex in right.data.vertices:
        vertex.co.x *= -1
    right.data.flip_normals()
    return join('gloves', [left, right])


def cloak():
    """Long wool cloak with the hood down, closed by a brooch."""
    hem = 0.16
    fall = form.column([(1.44, 0, 0.045, 0.20, 0.15, 0.115), (1.30, 0, 0.05, 0.262, 0.16, 0.125), (1.0, 0, 0.06, 0.30, 0.2, 0.145),
                        (0.6, 0, 0.07, 0.345, 0.2, 0.19), (0.1, 0, 0.085, 0.40, 0.2, 0.26)], 2.6)
    mantle = form.grown(form.union(form.trunk(), form.arm(), smooth=0.08), 0.032)
    above = lambda p: np.maximum(mantle(p), (1.24 - p[:, 2]) + np.maximum(0, np.abs(p[:, 0]) - 0.25) * 0.5)
    cape = form.solid('cloak', form.union(above, fall, smooth=0.05), LOW, (0.5, 0.42, 1.6), 0.013)
    open_up(cape, lambda p: p.z < hem or p.z > 1.515 - max(0.0, -p.y) * 0.55 and abs(p.x) < 0.1
            or p.y < -0.01 - max(0.0, p.z - 1.28) * 0.9 and p.z < 1.4)

    def draped(p):
        low = max(0.0, (1.3 - p.z) / 1.15)
        angle = math.atan2(p.x, p.y - 0.02)
        wave = math.sin(angle * 8 + 0.5) * 0.65 + math.sin(angle * 13 + p.z * 1.5) * 0.35
        reach = 1 + 0.12 * low * wave
        return Vector((p.x * reach, 0.06 + (p.y - 0.06) * reach, p.z))
    shape(cape, draped)
    folded = form.union(form.ball((0, 0.105, 1.485), (0.125, 0.07, 0.07)), form.ball((0, 0.135, 1.42), (0.1, 0.05, 0.095)),
                        form.sweep((0.09, 0.08, 1.5), (0.125, -0.02, 1.48), 0.038, 0.022), smooth=0.035)
    hood = form.solid('hood', folded, (0, -0.1, 1.28), (0.2, 0.25, 1.62), 0.009)
    shape(hood, lambda p: p + Vector((0, 0.008 * math.sin(p.x * 55), 0.006 * math.sin(p.x * 70 + p.y * 30))))
    cloth = lambda p, n: worn(CLOAK if p.z > hem + 0.03 else [c * 0.55 for c in CLOAK], p, 26, 0.45)
    finish(cape, 5500, cloth, 0.95, 0.008)
    finish(hood, 1800, cloth, 0.95, 0)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.02, location=(0.0, -0.168, 1.412), scale=(1, 0.45, 1))
    brooch = bpy.context.object
    bpy.ops.object.transform_apply()
    paint(brooch, lambda p, n: BRASS, 0.25)
    return join('cloak', [cape, hood, brooch])


# Garment, the parts it hides, and the kinds of bones that may move it.
TRUNK = {'hips', 'spine', 'chest', 'shoulder', 'neck'}
WARDROBE = [
    (linen, [], {'hips', 'spine', 'thigh', 'shin'}),
    (hose, ['legs', 'linen'], {'hips', 'spine', 'thigh', 'shin'}),
    (tunic, ['torso', 'arms'], TRUNK | {'upperarm', 'forearm', 'thigh'}),
    (boots, ['feet'], {'shin', 'foot', 'toe'}),
    (belt, [], {'hips', 'spine'}),
    (gloves, ['hands'], {'forearm', 'hand'}),
    (cloak, [], TRUNK | {'upperarm', 'thigh'}),
]
