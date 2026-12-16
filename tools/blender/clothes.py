"""Medieval clothes, each garment its own mesh fitted to the figure.

`hides` lists the parts nobody can see while a garment is worn, so nothing can poke through.
"""
import math

import bmesh
import bpy
import numpy as np
from bl_shape import make_mesh
from mathutils import Vector, noise

import form
from figure import ELBOW, WRIST, weights_at
from human import copy_of, join, paint, simplify

LINEN = (0.56, 0.50, 0.39)
WOOL = (0.155, 0.034, 0.026)
TRIM = (0.36, 0.21, 0.055)
HOSE = (0.052, 0.045, 0.036)
LEATHER = (0.085, 0.040, 0.018)
WORN_LEATHER = (0.15, 0.078, 0.036)
CLOAK = (0.023, 0.085, 0.081)
FACING = (0.011, 0.034, 0.038)
IRON = (0.32, 0.31, 0.30)
BRASS = (0.48, 0.32, 0.10)

DOWN_ARM = (WRIST - ELBOW).normalized()
FOREARM = (WRIST - ELBOW).length
LOW, HIGH = (0, -0.32, -0.02), (0.76, 0.34, 1.6)

grain = lambda p, scale: 0.5 + 0.5 * noise.noise(Vector(p) * scale)
worn = lambda colour, p, scale=40, depth=0.3: [c * (1 - depth / 2 + depth * grain(p, scale)) for c in colour]


def in_sleeve(p):
    """How far along the lower arm a point is: 0 at the elbow, 1 at the wrist."""
    return (Vector((abs(p.x), p.y, p.z)) - ELBOW).dot(DOWN_ARM) / FOREARM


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


def cut_along(mesh_object, areas, seam=0.0015):
    """Splits faces along the edges of dyed areas, so that a dye ends in a clean line.

    An area is a function of the place, above zero inside and measured roughly in metres. It gets an
    edge loop on either side of its border.
    """
    mesh = bmesh.new()
    mesh.from_mesh(mesh_object.data)
    bmesh.ops.triangulate(mesh, faces=mesh.faces)
    for area in areas:
        for level in (-seam, seam):
            cut_at(mesh, lambda p: area(p) - level)
    mesh.to_mesh(mesh_object.data)
    mesh.free()


def cut_at(mesh, field, probe=0.006):
    """Splits triangles where a function of the place is zero."""
    value = {v: field(v.co) for v in mesh.verts}
    ends = lambda edge: (value[edge.verts[0]], value[edge.verts[1]])
    whole = lambda: bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])

    # An edge may lead over a narrow area with both ends outside. It gets a point within.
    edges = list(mesh.edges)
    while edges:
        added = []
        for edge in edges:
            first, last = ends(edge)
            steps = int(edge.calc_length() / probe)
            if first * last <= 0 or steps < 2:
                continue
            start, end = edge.verts
            for step in range(1, steps):
                inside = field(start.co.lerp(end.co, step / steps))
                if inside * first < 0:
                    point = bmesh.utils.edge_split(edge, start, step / steps)[1]
                    value[point] = inside
                    added.append(point)
                    break
        whole()
        edges = list({edge for point in added for edge in point.link_edges})

    def crossing(edge):
        """The share of the way from the first point at which an edge meets the line."""
        start, end = edge.verts
        low, high = 0.0, 1.0
        for _ in range(14):
            middle = (low + high) / 2
            same = field(start.co.lerp(end.co, middle)) * value[start] > 0
            low, high = (middle, high) if same else (low, middle)
        return low

    # Points that are nearly on the line move there first. Cuts beside them would leave slivers.
    for edge in mesh.edges:
        first, last = ends(edge)
        if first * last >= 0:
            continue
        at = crossing(edge)
        if at < 0.06 or at > 0.94:
            start, end = edge.verts
            near = start if at < 0.5 else end
            near.co = start.co.lerp(end.co, at)
            value[near] = 0
    border = [v for v in mesh.verts if value[v] == 0]
    for edge in list(mesh.edges):
        first, last = ends(edge)
        if first * last < 0:
            border.append(bmesh.utils.edge_split(edge, edge.verts[0], crossing(edge))[1])
    bmesh.ops.connect_verts(mesh, verts=border)
    whole()


def dye_at(dyes, cloth, p):
    """The colour of the first area that holds a point, or else that of the cloth."""
    return next((colour for area, colour in dyes if area(p) > 0), cloth)


def shape(mesh_object, moved):
    for vertex in mesh_object.data.vertices:
        vertex.co = moved(vertex.co.copy())


def thicken(mesh_object, thickness):
    modifier = mesh_object.modifiers.new('thick', 'SOLIDIFY')
    modifier.thickness, modifier.offset = thickness, -1
    bpy.context.view_layer.objects.active = mesh_object
    bpy.ops.object.modifier_apply(modifier='thick')


def finish(mesh_object, triangles, colour_at, roughness, thickness=0.005, dyes=()):
    simplify(mesh_object, triangles)
    if thickness:
        thicken(mesh_object, thickness)
    cut_along(mesh_object, [area for area, _ in dyes])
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
        return Vector((p.x * (1 + 0.1 * fall * wave), (p.y - 0.005) * (1 + 0.10 * fall * (1 + wave)) + 0.005, p.z))
    shape(body, pleated)

    side = lambda p: abs(p.x)
    trim = [
        (lambda p: hem + 0.029 - p.z, TRIM),
        (lambda p: min(side(p) - 0.3, (in_sleeve(p) - 0.8) * FOREARM), TRIM),
        (lambda p: min(p.z - neck(p) + 0.03, 0.118 - side(p)), TRIM),
        (lambda p: min(-p.y - 0.1, 0.019 - side(p), p.z - 1.19 - side(p)), TRIM),
    ]

    def cloth(p, _):
        dye = dye_at(trim, WOOL, p)
        return worn(dye, p, 90, 0.45) if dye == TRIM else worn(dye, p, 55, 0.35)
    return finish(body, 10000, cloth, 0.88, dyes=trim)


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


def belt(female=False):
    """Belt with a buckle, a pouch and a sheathed knife."""
    # It lies around the tunic, so it is grown from the same waist.
    waist = form.column([(0.98, 0, 0.004, 0.196, 0.142, 0.143), (1.04, 0, 0.004, 0.190, 0.138, 0.133), (1.09, 0, 0.004, 0.186, 0.135, 0.122)])
    name = 'belt-female' if female else 'belt'
    strap = form.solid(name, waist, LOW, HIGH, 0.007)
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
    # Keep the pouch attached after shaping the waist. Slide the hanging pieces
    # around the waist to clear the narrower arm swing.
    pouch.location += Vector((0.032, -0.034, 0.018))
    if female:
        sheath.location += Vector((-0.039, -0.081, 0))
    bpy.context.view_layer.update()
    return join(name, parts)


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
    rim = [(lambda p: (0.6 - in_sleeve(p)) * FOREARM, TRIM)]
    finish(cuff, 600, lambda p, n: worn(dye_at(rim, WORN_LEATHER, p), p, 50, 0.5), 0.55, dyes=rim)
    left = join('gloves', [hands, cuff])
    right = copy_of(left, 'right')
    for vertex in right.data.vertices:
        vertex.co.x *= -1
    right.data.flip_normals()
    return join('gloves', [left, right])


def woven(name, rows, sample, closed=False):
    """Align the grid with the weave so narrow bands keep their width across the pleats."""
    points, colours, faces = [], [], []
    columns = 80 if closed else 81
    for row in range(rows + 1):
        for col in range(columns):
            point, colour = sample(row, col)
            points.append(point)
            colours.append(worn(colour, point, 65, 0.24))
            if row and (col or closed):
                i = row * columns + col
                prev = row * columns + (col - 1) % columns
                faces.append((prev - columns, i - columns, i, prev))
    cloth = make_mesh(name, points, faces)
    layer = cloth.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for item, colour in zip(layer.data, colours):
        item.color = (*colour, 0.88)
    thicken(cloth, 0.006)
    cloth.data.shade_smooth()
    return cloth


def mantle(row, col):
    """From the gathered neckline over the shoulders to a dipped, bound front edge."""
    angle = -math.tau * col / 80
    side, front = math.sin(angle), math.cos(angle)
    t = row / 16
    spread = math.sin(t * math.pi / 2)
    fold = math.cos(12 * angle + 2 * t) * math.sin(0.78 * math.pi * t)
    x = side * (0.087 + 0.255 * spread + 0.006 * fold)
    y = 0.014 - front * (0.095 + 0.079 * spread + 0.006 * fold + 0.044 * side ** 4 * t)
    z = 1.538 - t ** 1.8 * (0.17 + 0.065 * side ** 2) - 0.064 * front ** 6 * t
    z -= 0.055 * max(front, 0) ** 4 * (1 - t) + 0.009 * fold
    # Clear the broadest shoulders and ease the hem forward below the clasp.
    z += 0.021 * side ** 2 * spread
    y -= 0.028 * max(front, 0) ** 3 * max(0, (t - 0.55) / 0.45)
    colour = CLOAK
    if row in (0, 1, 14, 16):
        colour = FACING
    if row in (2, 15):
        colour = TRIM
    return (x, y, z), colour


def train(row, col):
    """Long radiating folds, a scalloped hem and a double border around the open sides."""
    t, u = row / 48, col / 40 - 1
    angle = u * 1.38
    fold = math.cos(5 * math.pi * u + t) + 0.35 * math.cos(9 * math.pi * u - 2 * t)
    x = math.sin(angle) * (0.17 + 0.147 * t ** 1.25)
    # Sweep the edges back at elbow height to leave room for the returning hand.
    gather = math.sin(math.pi * min(1, t * 1.1)) ** 2
    # Fall over the seat, then hang almost vertically to the ankle.
    drop = math.sin(min(1, t / 0.52) * math.pi / 2)
    y = 0.031 + 0.153 * drop + math.cos(angle) * (0.118 + 0.034 * drop)
    y += (0.012 + 0.135 * u ** 2) * gather + (0.006 + 0.021 * t) * fold
    z = 1.41 - t * (1.15 - 0.056 * u ** 2 + 0.012 * fold)
    edge = min(col, 80 - col, 48 - row)
    colour = CLOAK
    if edge < 4:
        colour = TRIM if edge == 1 else FACING
    elif edge == 4 and col % 4 == 0:
        colour = BRASS
    return (x, y, z), colour


def cloak():
    """Layered travelling cloak with a folded hood and a brass-set stone."""
    cape = woven('cloak', 48, train)
    shoulders = woven('mantle', 16, mantle, closed=True)
    folded = form.union(form.ball((0, 0.132, 1.414), (0.136, 0.059, 0.067)),
                        form.ball((0, 0.165, 1.337), (0.111, 0.045, 0.109)),
                        form.sweep((0.09, 0.08, 1.475), (0.099, -0.02, 1.5), 0.041, 0.026), smooth=0.035)
    hood = form.solid('hood', folded, (0, -0.1, 1.24), (0.2, 0.27, 1.62), 0.009)
    shape(hood, lambda p: p + Vector((0, 0.012 * math.sin(p.x * 63 + p.z * 15), 0.006 * math.sin(p.x * 70 + p.y * 30))))
    finish(hood, 1800, lambda p, n: worn(CLOAK, p, 26, 0.45), 0.95, 0)
    parts = [cape, shoulders, hood]
    for depth, radius, colour in ((-0.161, 0.034, BRASS), (-0.173, 0.024, FACING), (-0.18, 0.016, (0.02, 0.31, 0.23))):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=6, radius=radius,
                                             location=(0, depth, 1.385), scale=(1, 0.45, 1))
        brooch = bpy.context.object
        bpy.ops.object.transform_apply()
        paint(brooch, lambda p, n: colour, 0.24)
        parts.append(brooch)
    return join('cloak', parts)


TRUNK = {'hips', 'spine', 'chest', 'shoulder', 'neck'}


def tunic_weights(p):
    """Ease across the centre pleat instead of pinning its two sides to opposite knees."""
    if p.z >= 0.96 or abs(p.x) > 0.34:
        return weights_at(p, TRUNK | {'upperarm', 'forearm', 'thigh'})
    left = min(1, max(0, 0.5 + p.x / 0.22))
    follow = min(0.87, (0.96 - p.z) * 5)
    return [('hips', 1 - follow), ('thigh.L', follow * left), ('thigh.R', follow * (1 - left))]


def boot_weights(p):
    """Keep the sole rigid under the heel, flexing only at the ball of the foot."""
    side = 'L' if p.x > 0 else 'R'
    shin = min(1, max(0, (p.z - 0.052) / 0.082))
    toe = min(1, max(0, (-p.y - 0.091) / 0.048)) * (1 - shin)
    return [('shin.' + side, shin), ('foot.' + side, 1 - toe - shin), ('toe.' + side, toe)]


# Garment, the parts it hides, and its bone selection or weight function.
WARDROBE = [
    (linen, [], {'hips', 'spine', 'thigh', 'shin'}),
    (hose, ['legs', 'linen'], {'hips', 'spine', 'thigh', 'shin'}),
    (tunic, ['torso', 'arms'], tunic_weights),
    (boots, ['feet'], boot_weights),
    (belt, [], {'hips', 'spine'}),
    (gloves, ['hands'], {'forearm', 'hand'}),
    (cloak, [], {'spine', 'chest'}),
]
