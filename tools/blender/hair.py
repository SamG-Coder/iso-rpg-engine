"""Hair and beards as separate parts. Guides are combed here, Blender's hair tools do the styling."""
import os
import random
from math import cos, pi, sin, tau

import bmesh
import bpy
from mathutils import Vector, noise

SKULL, RADII = Vector((0, 0.004, 1.69)), Vector((0.0775, 0.099, 0.099))
TOOLS = os.path.join(bpy.utils.system_resource('DATAFILES', path='assets/nodes'), 'procedural_hair_node_assets.blend')
HAIRS = 24  # on one card
TONE = 0.75  # keeps the brightest tips within the colours a file can hold

# The same wardrobe keys select a different cut on each body.
FEMALE_CUTS = {'hair-tied': 'hair-bun', 'hair-cropped': 'hair-bob',
               'hair-long': 'hair-braids', 'hair-curly': 'hair-ringlets'}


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


def cards(name, strands, width, facing, seed=1):
    """Turns each strand into a narrow card. The shader draws single hairs on it: U runs across the
    card, 64 per card of which 24 are hairs, V from root to tip, and the colour holds a neutral tone that differs per card."""
    dice = random.Random(seed)
    corners, faces, tones, places = [], [], [], []
    for number, strand in enumerate(strands):
        tone, half, start = dice.uniform(0.88, 1.14), width * dice.uniform(0.7, 1.3) / 2, len(corners)
        first = number * 64
        for i, p in enumerate(strand):
            share = i / (len(strand) - 1)
            ahead = strand[min(i + 1, len(strand) - 1)] - strand[max(i - 1, 0)]
            side = ahead.cross(facing(p)).normalized() * half * (1 - 0.3 * share)
            corners += [p - side, p + side]
            tones += [tone * (0.55 + 0.6 * share)] * 2
            places += [(first, share), (first + HAIRS, share)]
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


def scalp(p):
    """1 where hair grows: above a line from the temples round the ears to the nape."""
    back = p.y - SKULL.y
    line = 1.742 - 0.55 * max(0.0, abs(p.x) - 0.045) if back < -0.055 else 1.742 - 1.15 * (back + 0.055) if back < 0.03 else 1.62
    if abs(p.x) > 0.066 and -0.035 < back < 0.028:  # around the ear
        line = max(line, 1.708)
    return min(1.0, max(0.0, (p.z - line) / 0.008))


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


def outward(p, lift):
    """Keeps a point outside the skull, the neck and the shoulders."""
    if p.z < SKULL.z - 0.03:
        low = min(1.0, max(0.0, (1.54 - p.z) / 0.08))
        reach = Vector((0.062 + 0.09 * low, 0.066 + 0.045 * low))
        flat = Vector(((p.x) / (reach.x + lift), (p.y - 0.012) / (reach.y + lift)))
        return p if flat.length >= 1 else Vector((flat.x / flat.length * (reach.x + lift), 0.012 + flat.y / flat.length * (reach.y + lift), p.z))
    unit = Vector([(a - b) / (r + lift) for a, b, r in zip(p, SKULL, RADII)])
    return p if unit.length >= 1 else SKULL + Vector([u / unit.length * (r + lift) for u, r in zip(unit, RADII)])


def comb(roots, length, flow, stiffness, steps, seed=3):
    """Grows strands that follow a flow field, sink with gravity and lie on the head."""
    dice = random.Random(seed)
    strands = []
    for i, (p, normal) in enumerate(roots):
        lift = 0.0015 + 0.0065 * i / len(roots)
        reach = length(p) * dice.uniform(0.82, 1.12)
        way = (flow(p) + normal * 0.12).normalized()
        strand = [p - normal * 0.001]
        for _ in range(steps):
            way = (way * stiffness + flow(p) * (1 - stiffness)).normalized()
            up = facing(p)
            way = (way - up * max(0.0, way.dot(up)) * 0.92).normalized()  # never lifts off the head
            p = outward(p + way * reach / steps, lift)
            strand.append(p)
        strands.append(strand)
    return strands


def facing(p):
    """Straight out of the skull, or sideways out of the neck below it."""
    q = p - SKULL
    return Vector((q.x / RADII.x ** 2, q.y / RADII.y ** 2, max(0.0, q.z) / RADII.z ** 2)).normalized()


def hairstyles(head):
    edge = lambda p: scalp(p) * (3.5 if p.y < -0.03 and p.z < 1.765 or abs(p.x) < 0.012 else 1)  # dense at the parting
    roots = roots_on(head, edge, 3200)
    side = lambda p: 1 if p.x > 0 else -1

    def swept(p):  # parted in the middle, behind the ears, then down
        if p.y > 0.045:  # over the crown, then straight down the back
            return Vector((side(p) * 0.04, -0.02, -1)).normalized()
        if p.z > 1.70:
            return Vector((side(p) * (0.75 if p.y < 0 else 0.35), 0.75, 0.15 if p.y < -0.03 else -0.45)).normalized()
        return Vector((side(p) * 0.06, 0.2 if p.y < 0.02 else -0.05, -1)).normalized()

    def back(p):  # gathered at the crown of the neck
        knot = Vector((0, 0.118, 1.69))
        return (knot - p).normalized() if (knot - p).length > 0.02 else Vector((0, 0.35, -1)).normalized()

    def forward(p):  # short, combed from the crown
        crown = Vector((0.01, 0.05, 1.79))
        return (Vector((p.x * 1.2, p.y, p.z)) - crown).normalized()

    def tangled(p):  # every patch of the scalp has its own way
        swirl = noise.noise_vector(p * 45)
        return (forward(p) + swirl * 1.6).normalized()

    clump = lambda amount, size: ('Clump Hair Curves', {'Factor': amount, 'Guide Distance': size})
    rough = lambda distance, scale: ('Hair Curves Noise', {'Distance': distance, 'Scale': scale})
    recipes = {
        'long': (comb(roots, lambda p: 0.28, swept, 0.2, 9), [clump(0.3, 0.012), rough(0.003, 12.0)], 0.0062),
        'tied': (comb(roots, lambda p: 0.2 + 0.1 * (p.y > 0.03), back, 0.3, 6), [clump(0.25, 0.010), rough(0.0012, 14.0)], 0.0058),
        'cropped': (comb(roots, lambda p: 0.036, forward, 0.6, 3), [clump(0.3, 0.012), rough(0.003, 26.0)], 0.0062),
        'curly': (comb(roots, lambda p: 0.06, tangled, 0.5, 6), [clump(0.35, 0.012), ('Curl Hair Curves', {'Radius': 0.0055, 'Frequency': 3.0})], 0.0046),
    }
    styles = {}
    for name, (strands, recipe, width) in recipes.items():
        part = cards(f'hair-{name}', styled(strands, recipe), width, facing)
        styles[part.name] = merge(part, cap(head, 'cap', scalp, 0.7))
    return styles


def haircut(name):
    """Build a cut in head space. Solid locks keep their silhouette at a few pixels."""
    vertices, faces, tones, wisps = [], [], [], []
    dice = random.Random(21)

    def rings(rows, close_tip=True):
        # The small ridges and colour streaks run along the lock, never across it.
        first = len(vertices)
        count = len(rows[0])
        streak = [dice.uniform(0.76, 1.0) for _ in range(count)]
        for i, row in enumerate(rows):
            vertices.extend(row)
            tones.extend(streak)
            if i:
                start = first + (i - 1) * count
                for j in range(count):
                    a, b = start + j, start + (j + 1) % count
                    faces.append((a, b, b + count, a + count))
        faces.append(tuple(range(first + count - 1, first - 1, -1)))
        if close_tip:
            faces.append(tuple(range(len(vertices) - count, len(vertices))))

    def lock(path, radius, steps=14, sides=10):
        # Parallel transport keeps the cross section stable around tight curls.
        rows = []
        across = Vector((1, 0, 0))
        for i in range(steps + 1):
            t = i / steps
            along = (path(min(t + 0.01, 1)) - path(max(t - 0.01, 0))).normalized()
            across = along.cross(across).cross(along).normalized()
            up = along.cross(across)
            centre = path(t)
            rows.append([centre + radius(t) * (across * cos(j * tau / sides) + up * sin(j * tau / sides))
                         for j in range(sides)])
        rings(rows)
        for j in range(0, sides, 2):
            wisps.append([row[j] for row in rows])

    bob = name == 'hair-bob'
    curly = name == 'hair-ringlets'
    lift = {'hair-ringlets': 0.021, 'hair-bob': 0.014}.get(name, 0.009)

    def crown(a, t):
        # Side part, temple and nape. The cut dips behind each ear.
        angle = a + 0.28 * (1 - t)
        arc = (1.72 - 0.59 * cos(a) + 0.05 * sin(5 * a)) * t
        wave = lift + 0.002 * cos(28 * a)
        return SKULL + Vector(((RADII.x + wave) * sin(arc) * sin(angle),
                               -(RADII.y + wave) * sin(arc) * cos(angle),
                               (RADII.z + wave) * cos(arc)))

    cap_rows = [[crown(tau * j / 100, max(0.005, i / 14)) for j in range(100)] for i in range(15)]
    rings(cap_rows, close_tip=False)
    for _ in range(580):
        a = dice.uniform(-pi, pi)
        strand = [crown(a, i / 9) for i in range(10)]
        wisps.append([p + facing(p) * 0.001 for p in strand])

    if bob:
        for i in range(39):
            a = 0.84 + (tau - 1.68) * i / 38
            tip = 1.565 + 0.019 * (1 - cos(a)) + dice.uniform(-0.009, 0.009)

            def bob_lock(t):
                arc = min(pi / 2, 0.31 + t * 2.4)
                sweep = a + 0.16 * (1 - t)
                reach = (0.87 + 0.14 * sin(pi * t)) * sin(arc)
                drop = max(0, (t - 0.52) / 0.48) ** 1.4
                height = SKULL.z + 0.105 * cos(arc) + (tip - SKULL.z) * drop
                return Vector((0.088 * sin(sweep) * reach, 0.006 - 0.107 * cos(sweep) * reach, height))
            lock(bob_lock, lambda t: 0.015 * (1 - 0.94 * t ** 7), 18)
    elif curly:
        for i in range(54):
            a = 0.78 + (tau - 1.56) * i / 53
            root = crown(a, dice.uniform(0.38, 0.84))
            turns = dice.uniform(1.4, 2.6)
            # Lift the rear curls above the raised collar through the head roll.
            tip = dice.uniform(1.54, 1.625) + 0.052 * max(0, -cos(a)) ** 0.5

            def ringlet(t):
                turn = t * tau * turns + i
                reach = 0.108 + 0.012 * cos(turn) + 0.009 * sin(pi * t)
                sweep = a + 0.10 * sin(turn)
                end = Vector((reach * sin(sweep), -1.12 * reach * cos(sweep), root.z))
                p = root.lerp(end, min(1, t * 3))
                p.z += (tip - root.z) * t + 0.009 * sin(turn)
                return p
            lock(ringlet, lambda t: 0.018 * (1 - 0.96 * t ** 4), 22)
    elif name == 'hair-bun':
        for i in range(12):
            def coil(t):
                angle = i * tau / 12 + 2.4 * t
                reach = 0.051 * sin(pi * t)
                return Vector((reach * sin(angle), 0.07 + reach * cos(angle), 1.795 - 0.042 * cos(pi * t)))
            lock(coil, lambda t: 0.017, 18)
    else:
        for side in (-1, 1):
            for i in range(3):
                def plait(t):
                    turn = i * tau / 3 + t * tau * 1.95
                    return Vector((side * (0.054 + 0.018 * sin(turn) + 0.017 * t),
                                   0.068 + 0.105 * t + 0.011 * sin(2 * turn), 1.731 - 0.126 * t))
                lock(plait, lambda t: 0.019 * (1 - 0.97 * t ** 7), 36)

    # Sweep the forelocks away from the eyes and down toward the temples.
    for side in (-1, 1):
        for i in range(6):
            def fringe(t):
                a = -0.28 + side * (1.29 * t + i * 0.043)
                return crown(a, 0.59 + 0.54 * t + 0.14 * sin(pi * t) - 0.045 * i)
            lock(fringe, lambda t: 0.011 * (1 - 0.94 * t ** 4) * min(1, 0.1 + 5 * t))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    colour = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for sample, tone in zip(colour.data, tones):
        sample.color = (*[tone * TONE] * 3, 0.44)
    uv = mesh.uv_layers.new(name='hair')
    for loop in mesh.loops:
        p = vertices[loop.vertex_index]
        uv.data[loop.index].uv = (-1 - (abs(p.x) + p.z * 0.2) / 0.0006, 0)
    mesh.shade_smooth()
    part = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(part)
    return merge(part, cards('wisps', wisps, 0.0055, facing))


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
