"""Hair and beards as separate parts. Guides are combed here, Blender's hair tools do the styling."""
import os
import random
from math import cos, pi, sin, tau

import bmesh
import bpy
from mathutils import Vector

SKULL, RADII = Vector((0, 0.004, 1.69)), Vector((0.0775, 0.099, 0.099))
TOOLS = os.path.join(bpy.utils.system_resource('DATAFILES', path='assets/nodes'), 'procedural_hair_node_assets.blend')
HAIRS = 24  # on one card
TONE = 0.75  # keeps the brightest tips within the colours a file can hold

# The same wardrobe keys select a different cut on each body.
FEMALE_CUTS = {'hair-tied': 'hair-knot', 'hair-cropped': 'hair-crown',
               'hair-long': 'hair-plait', 'hair-curly': 'hair-waves'}


def tool(name):
    if name not in bpy.data.node_groups:
        with bpy.data.libraries.load(TOOLS) as (_, wanted):
            wanted.node_groups = [name]
    return bpy.data.node_groups[name]


def styled(strands, recipe):
    """Runs strands through Blender's hair modifiers. `recipe` lists (tool, {input: value})."""
    curves = bpy.data.hair_curves.new('strands')
    curves.add_curves([len(strand) for strand in strands])
    curves.position_data.foreach_set('vector', [c for strand in strands for p in strand for c in p])
    item = bpy.data.objects.new('strands', curves)
    bpy.context.scene.collection.objects.link(item)
    for name, settings in recipe:
        modifier = item.modifiers.new(name, 'NODES')
        modifier.node_group = tool(name)
        sockets = {s.name: s.identifier for s in modifier.node_group.interface.items_tree if s.item_type == 'SOCKET' and s.in_out == 'INPUT'}
        for key, value in settings.items():
            getattr(modifier.properties.inputs, sockets[key]).value = value
    bpy.context.view_layer.update()
    done = item.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    flat = [0.0] * (len(done.points) * 3)
    done.position_data.foreach_get('vector', flat)
    result = [[Vector(flat[i * 3:i * 3 + 3]) for i in range(c.first_point_index, c.first_point_index + c.points_length)] for c in done.curves]
    bpy.data.objects.remove(item)
    return result


def cards(name, strands, width, facing, seed=1, filled=False):
    """Turns each strand into a narrow card. The shader draws single hairs on it: U runs across the
    card, 64 per card of which 24 are hairs, V from root to tip. Negative U keeps
    the dense underlayer opaque. The colour holds a neutral tone per card."""
    dice = random.Random(seed)
    corners, faces, tones, places = [], [], [], []
    for number, strand in enumerate(strands):
        tone, half, start = dice.uniform(0.88, 1.14), width * dice.uniform(0.7, 1.3) / 2, len(corners)
        if filled:
            tone = dice.uniform(0.44, 1.45)
        first = number * 64
        for i, p in enumerate(strand):
            share = i / (len(strand) - 1)
            ahead = strand[min(i + 1, len(strand) - 1)] - strand[max(i - 1, 0)]
            side = ahead.cross(facing(p)).normalized() * half * (1 - 0.3 * share)
            if filled:
                side *= max(0.035, 1 - share ** 5)
            corners += [p - side, p + side]
            tones += [tone * (0.55 + 0.6 * share)] * 2
            across = -first - 32 if filled else first
            places += [(across, share), (across + HAIRS, share)]
            if i:
                a = start + i * 2
                faces.append((a - 2, a - 1, a + 1, a))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(corners, [], faces)
    layer = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for item, tone in zip(layer.data, tones):
        item.color = (*[min(1, tone * TONE)] * 3, 0.36)
    uv = mesh.uv_layers.new(name='hair')
    for loop in mesh.loops:
        uv.data[loop.index].uv = places[loop.vertex_index]
    item = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(item)
    mesh.shade_smooth()
    return item


def roots_on(head, density, count, seed=2):
    """Random points on the head with their normals. `density` is 0 where nothing grows."""
    dice = random.Random(seed)
    mesh, place = head.data, head.matrix_world
    mesh.calc_loop_triangles()
    triangles = [(t, density(place @ t.center) * t.area) for t in mesh.loop_triangles]
    triangles = [(t, share) for t, share in triangles if share > 0]
    roots = []
    for t, _ in dice.choices(triangles, [share for _, share in triangles], k=count):
        a, b = sorted((dice.random(), dice.random()))
        p = [place @ mesh.vertices[v].co for v in t.vertices]
        roots.append((p[0] * a + p[1] * (b - a) + p[2] * (1 - b), t.normal.copy()))
    return roots


def cap(head, name, grows, tone):
    """A thin shadow on the skin below the roots, so no scalp shines through."""
    patch = head.copy()
    patch.data = head.data.copy()
    patch.name = patch.data.name = name
    bpy.context.scene.collection.objects.link(patch)
    mesh = bmesh.new()
    mesh.from_mesh(patch.data)
    bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if grows(patch.matrix_world @ f.calc_center_median()) < 0.95], context='FACES')
    for vertex in mesh.verts:
        vertex.co += vertex.normal * 0.0009
    mesh.to_mesh(patch.data)
    mesh.free()
    thin = patch.modifiers.new('thin', 'DECIMATE')
    thin.ratio = min(1.0, 1600 / len(patch.data.polygons))
    bpy.context.view_layer.objects.active = patch
    bpy.ops.object.modifier_apply(modifier='thin')
    layer = patch.data.uv_layers.new(name='hair')
    for loop in patch.data.loops:
        p = patch.matrix_world @ patch.data.vertices[loop.vertex_index].co
        layer.data[loop.index].uv = (-1 - (abs(p.x) * 0.6 + p.z) / 0.0006, 0)  # below zero: a closed coat of hairs
    layer = patch.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for item in layer.data:
        item.color = (*[tone * TONE] * 3, 0.6)
    return patch


def facing(p):
    """Straight out of the skull, or sideways out of the neck below it."""
    q = p - SKULL
    return Vector((q.x / RADII.x ** 2, q.y / RADII.y ** 2, max(0.0, q.z) / RADII.z ** 2)).normalized()


def hairstyles(head):
    """Use the same four public slots for both bodies."""
    return {name: haircut(name) for name in ('hair-long', 'hair-tied', 'hair-cropped', 'hair-curly')}


def short_cut(name, dice):
    """A short forward fringe or longer swept waves radiating from a rear crown."""
    wavy = name == 'hair-curly'
    layers, wisps = [], []
    for i in range(640):
        angle = tau * (i + dice.random()) / 640
        front = max(0, cos(angle))
        back = max(0, -cos(angle))
        # Short above the ears, with a broken fringe and a longer nape.
        end = 1.55 - 0.32 * front + 0.64 * back + dice.uniform(-0.11, 0.11)
        if wavy:
            end += 0.16 + 0.08 * sin(12 * angle)
        depth = dice.uniform(0.004, 0.012)
        strand = []
        for j in range(15):
            t = j / 14
            bend = sin(pi * t)
            sweep = 0.15 * bend
            lift = depth + 0.004 * bend
            if wavy:
                sweep += 0.22 * sin(6 * t + 2 * angle) * bend
                lift += 0.009 * (1 + sin(9 * t + 11 * angle)) * bend
            a = angle + sweep
            b = t * end
            unit = Vector((sin(a) * sin(b), -cos(a) * sin(b) + 0.28 * (1 - t), cos(b))).normalized()
            strand.append(SKULL + Vector([(r + lift) * n for r, n in zip(RADII, unit)]))
        layers.append(strand)
        if i % 3 == 0:
            wisps.append([v + facing(v) * 0.002 for v in strand])
    return merge(cards(name, layers, 0.006, facing, filled=True), cards('wisps', wisps, 0.003, facing))


def haircut(name):
    """Layers of combed ribbons, with finer hairs at the parting and along the edges."""
    dice = random.Random(21)
    layers, flyaways = [], []
    if name in ('hair-cropped', 'hair-curly'):
        return short_cut(name, dice)
    loose = name in ('hair-waves', 'hair-long')
    male = name in ('hair-tied', 'hair-long')
    parting = 0.009 if name == 'hair-waves' else 0
    pinned = name == 'hair-crown'

    # Sweep out from a centre part, following the skull down to the temples.
    # Keep the underlying layer continuous where the outer cards thin at the tips.
    for side in (-1, 1):
        for i in range(210):
            u = (i + dice.random()) / 210
            start = -0.98 + 2.90 * u + dice.uniform(-0.035, 0.035)
            angle = 1.10 + (pi - 1.10) * u
            depth = dice.uniform(0.003, 0.011) + 0.002 * sin(47 * u)
            arc = 1.51 + 0.48 * sin(pi * u * 0.77)
            strand = []
            for j in range(13):
                t = j / 12
                a = start + t * (angle - pi / 2 - start)
                # The parting lies in the sagittal plane. Lift the two edges away from it.
                sweep = t * (pi - angle) + 0.015 * sin(96 * u + 5 * t)
                unit = Vector((side * sin(sweep), sin(a) * cos(sweep), cos(a) * cos(sweep)))
                end = Vector((side * sin(angle) * sin(arc), -cos(angle) * sin(arc), cos(arc)))
                unit = unit.lerp(end, t * t).normalized()
                lift = depth + 0.008 * sin(pi * t) + 0.003 * sin(12 * t + 17 * u)
                lift = max(0.006, lift) + 0.002 * (1 - t)
                p = SKULL + Vector([(radius + lift) * n for radius, n in zip(RADII, unit)])
                p.x += (0.011 * u + parting) * (1 - t)
                if parting:
                    # Keep the swept side above the scalp as its roots move
                    # inwards to meet the off-centre part.
                    p.y -= 0.009 * max(0, 1 - 4 * u) * (1 - t)
                strand.append(p)
            if loose:
                # Free ends gather behind the shoulders and fall in broad, offset waves.
                length = dice.uniform(0.22, 0.32) + 0.05 * sin(pi * u)
                if male:
                    length *= 0.68
                if u < 0.10:
                    length = min(length, 0.112)
                for j in range(1, 17):
                    t = j / 16
                    phase = (6 if male else 10) * t + 19 * u
                    back = min(1, max(0, 12 * (u - 0.018)))
                    spread = sin(min(t * 4.3, pi / 2))
                    x = p.x + side * spread * (0.013 * (1 - 2 * u) + 0.009 * sin(phase))
                    y = p.y + spread * (0.008 * cos(phase) + back * (0.148 - p.y))
                    strand.append(Vector((x, y, p.z - length * t)))
            else:
                # Pin a lifted roll at the crown, or gather the sides at the nape.
                height = 1.742 if pinned else 1.648
                for j in range(1, 12):
                    t = j / 11
                    a = angle + (pi - angle) * t
                    z = p.z + (height - p.z) * t - (0.043 if name == 'hair-knot' else 0.014) * sin(pi * t)
                    x = side * (0.081 + depth) * sin(a)
                    y = 0.004 - (0.106 + depth) * cos(a)
                    strand.append(p.lerp(Vector((x, y, z)), min(1, 5 * t)))
            layers.append(strand)
            if i % 3 == 0:
                flyaways.append([v + facing(v) * dice.uniform(0.001, 0.0025) for v in strand])

        # Sweep the front hairline into the rolls. A few shorter
        # strands escape in front of the ears and hang beside the cheek.
        for i in range(72):
            w = dice.uniform(0, 1)
            offset = dice.uniform(-0.072, 0.072)
            strand = []
            for j in range(16):
                t = j / 15
                a = 1.9 * t + 0.04 * sin(pi * w) * (1 - t)
                if male:
                    b = 0.89 + 0.71 * t - 0.21 * sin(pi * t) + 0.14 * w + offset
                    b -= 0.16 * sin(pi * t) + 0.05
                else:
                    # Anchor the centre hairline about 64 mm above the nasal
                    # root, then curve down towards the temples.
                    fringe = max(0, 1 - t / 0.6)
                    root = 0.94 + 0.07 * w + 0.58 * offset
                    b = root + 0.70 * t - 0.095 * sin(pi * t)
                    # Fan the upper strands back into the crown so the scalp
                    # stays covered when seen from above the parting.
                    b -= 0.38 * max(0, 1 - w / 0.36) * (1 - t)
                    if name == 'hair-knot':
                        b += 0.026 * sin(2 * pi * t)
                    elif loose:
                        b += side * 0.052 * sin(pi * t)
                lift = 0.003 + 0.016 * sin(pi * t) + 0.004 * sin(22 * w)
                lift -= 0.015 * max(0, (w - 0.5) * 2) * (1 - t)
                x = side * (RADII.x + lift) * sin(a) * sin(b) + parting * (1 - t)
                y = 0.004 - (RADII.y + lift) * cos(a) * sin(b)
                if not male:
                    # Start below the skin and emerge across the part.
                    x -= side * 0.008 * fringe ** 2
                    y -= 0.010 * fringe * min(1, 12 * t)
                strand.append(Vector((x, y, SKULL.z + (RADII.z + lift) * cos(b))))
            if i < (8 if male else 24):
                strand = strand[:11]
                end = strand[-1]
                length = dice.uniform(0.06, 0.09) if male else dice.uniform(0.09, 0.135)
                for j in range(1, 10):
                    t = j / 9
                    curl = 0.008 * sin(7 * t + 0.6 * w)
                    strand.append(end + Vector((side * (curl - 0.014 * t), -0.038 * t, -length * t)))
            if w > 0.52:
                flyaways.append(strand)
            else:
                layers.append(strand)

    if name in ('hair-knot', 'hair-crown'):
        # A spiral of interleaved strands, tucked underneath the gathering.
        for _ in range(160):
            phase = dice.uniform(0, tau)
            radius = dice.uniform(0.021, 0.045)
            strand = []
            for j in range(22):
                t = j / 21
                a = phase + 4.2 * t
                r = radius * sin(pi * t) ** 0.6
                z = 1.758 if pinned else 1.639
                strand.append(Vector((1.2 * r * sin(a), 0.080 + 0.070 * t, z + r * cos(a))))
            layers.append(strand)

    if name == 'hair-tied':
        # Gather tightly at the nape, then let the free tail fan out.
        for _ in range(145):
            dx, dy = dice.uniform(-0.03, 0.03), dice.uniform(-0.016, 0.016)
            length = dice.uniform(0.18, 0.265)
            strand = []
            for j in range(18):
                t = j / 17
                width = 0.42 + 0.58 * sin(pi * t)
                x = width * dx + 0.007 * t * sin(9 * t + dx * 35)
                y = 0.105 + 0.052 * sin(min(4 * t, pi / 2)) + width * dy
                strand.append(Vector((x, y, 1.658 - t * length)))
            layers.append(strand)

    if name == 'hair-plait':
        for i in range(96):
            dx, dy = dice.uniform(-0.010, 0.010), dice.uniform(-0.009, 0.009)
            strand = []
            for j in range(46):
                t = j / 45
                turn = i * tau / 3 + t * tau * 3
                taper = 1 - 0.55 * t
                x = (0.021 * sin(turn) + dx) * taper
                y = 0.105 + 0.064 * sin(min(t * 4, pi / 2)) + (0.010 * sin(2 * turn) + dy) * taper
                strand.append(Vector((x, y, 1.682 - 0.345 * t)))
            tip = strand[-1]
            length = dice.uniform(0.038, 0.058)
            strand.extend(tip + Vector((dx * t, dy * t, -t * length)) for t in (0.3, 0.7, 1))
            layers.append(strand)

    if loose:
        # Underlay the centre so the two sides still overlap as they sway.
        for _ in range(65):
            x = dice.uniform(-0.05, 0.05)
            length = dice.uniform(0.21, 0.28) if male else dice.uniform(0.30, 0.40)
            strand = []
            for i in range(19):
                t = i / 18
                y = 0.09 + 0.055 * sin(min(4 * t, pi / 2))
                strand.append(Vector((x + 0.007 * sin(11 * t + 40 * x), y, 1.69 - length * t)))
            layers.append(strand)

    # Keep thin, irregular strands along the outer silhouette.
    base = cards(name, layers, 0.007, facing, filled=True)
    return merge(base, cards('wisps', flyaways, 0.0035, facing))


def beards(head):
    mouth = lambda p: abs(p.x) < 0.028 and abs(p.z - 1.604) < 0.0085
    front = lambda p: p.y < -0.06
    chin = lambda p: p.z < 1.598 and abs(p.x) < 0.034 and front(p) and p.z > 1.55
    lip = lambda p: abs(p.x) < 0.034 and 1.6115 < p.z < 1.6215 and p.y < -0.078
    jaw = lambda p: 1.553 < p.z < 1.612 + 0.5 * max(0.0, p.y + 0.06) and p.y < 0.004 and p.z < 1.66
    full = lambda p: float((jaw(p) or lip(p)) and not mouth(p))
    down = lambda p: Vector((p.x * 4, -0.25, -0.95)).normalized()
    aside = lambda p: Vector((1 if p.x > 0 else -1, -0.1, -0.4)).normalized()
    brow = lambda p: float(p.y < -0.06 and abs(abs(p.x) - 0.031) < 0.02 and abs(p.z - 1.6945 + 5 * (abs(p.x) - 0.035) ** 2) < 0.0034 - 0.05 * max(0.0, abs(p.x) - 0.03))

    def grow(name, density, count, length, flow, width, shadow, lean=0.55):
        roots = roots_on(head, density, count)
        dice = random.Random(5)
        strands = []
        for p, normal in roots:
            way = (flow(p) + normal * lean + Vector([dice.gauss(0, 0.3 * lean) for _ in range(3)])).normalized()
            reach = length(p) * dice.uniform(0.7, 1.25)
            strands.append([p + way * reach * t + Vector((0, 0, -0.5 * lean * reach * t * t)) for t in (0, 0.35, 0.7, 1)])
        part = cards(name, styled(strands, [('Clump Hair Curves', {'Factor': 0.2, 'Guide Distance': 0.008})]), width, lambda p: Vector((p.x * 2, -1, 0.2)).normalized())
        return {name: merge(part, cap(head, 'cap', density, shadow))} if shadow else {name: part}

    return {
        **grow('brows', brow, 420, lambda p: 0.0075, lambda p: Vector((1 if p.x > 0 else -1, 0.35, 0.5 - 22 * max(0.0, abs(p.x) - 0.02))), 0.0016, None, 0.12),
        **grow('beard-full', full, 2600, lambda p: 0.03 if p.z < 1.59 else 0.014, down, 0.0042, 0.55, 0.4),
        **grow('beard-short', full, 2600, lambda p: 0.008, down, 0.0026, 0.6, 0.35),
        **grow('beard-goatee', lambda p: float(chin(p) and not mouth(p) or lip(p)), 950, lambda p: 0.026 if p.z < 1.6 else 0.012, down, 0.0036, 0.55, 0.35),
        **grow('beard-moustache', lambda p: float(lip(p)), 520, lambda p: 0.019, aside, 0.0030, 0.55, 0.3),
    }


def merge(part, other):
    bpy.ops.object.select_all(action='DESELECT')
    other.select_set(True)
    part.select_set(True)
    bpy.context.view_layer.objects.active = part
    bpy.ops.object.join()
    return part
