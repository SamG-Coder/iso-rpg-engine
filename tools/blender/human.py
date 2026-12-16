"""The human template: a body in zones, a head, eyes, and hair and beards to choose from.

Skin and hair are painted in neutral tones. The game multiplies them by the chosen colours.
"""
import bisect
import math

import bmesh
import bpy
import bl_shape
from bl_shape import make_mesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

import form
import hair
from figure import ELBOW, WRIST, measure_joints

VOXEL = 0.0046
HEAD_AT = Vector((0, -0.012, 1.672))
BODY_ENDS, HEAD_STARTS = 1.524, 1.540  # the straight part of the neck, where the two are joined
NECK_AXIS = 0.005
FAULTS = ('boundary_edges', 'overfull_edges', 'wire_edges', 'inconsistent_edges', 'degenerate_triangles', 'unused_vertices', 'overlap_pairs')
SAME_ANGLE = 2e-3  # radians, closer corners count as one

# Put the joins inside both cuffs so a tunic can be worn without gloves,
# and trousers without boots. The first rule that fits a face wins.
ZONES = [
    ('head', lambda p: p.z > 1.53 and p.x < 0.12),
    ('neck', lambda p: p.z > 1.36 and p.x < 0.16),  # wide enough for any neckline
    ('hands', lambda p: (p - ELBOW).dot(WRIST - ELBOW) > 0.72 * (WRIST - ELBOW).length_squared and p.x > 0.3),
    ('arms', lambda p: p.x > 0.2 and p.z > 1.0),
    ('torso', lambda p: p.z > 0.9),
    ('legs', lambda p: p.z > 0.29),
    ('feet', lambda p: True),
]


def paint(mesh_object, colour_at, roughness):
    """Linear colour with roughness in alpha, per vertex."""
    layer = mesh_object.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for vertex, item in zip(mesh_object.data.vertices, layer.data):
        item.color = (*colour_at(mesh_object.matrix_world @ vertex.co, vertex.normal), roughness)


def simplify(mesh_object, triangles):
    """Reduces a mesh. The eyelids of the head study, marked as groups, keep all their detail."""
    count = sum(len(face.vertices) - 2 for face in mesh_object.data.polygons)
    if count <= triangles:
        return
    modifier = mesh_object.modifiers.new('simplify', 'DECIMATE')
    modifier.ratio = triangles / count
    marked = [group.index for group in mesh_object.vertex_groups if group.name.startswith('Orbit')]
    if marked:
        fine = mesh_object.vertex_groups.new(name='fine')
        fine.add([v.index for v in mesh_object.data.vertices if any(g.group in marked and g.weight > 0 for g in v.groups)], 1, 'REPLACE')
        modifier.vertex_group, modifier.invert_vertex_group = 'fine', True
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


def keep_faces(mesh_object, wanted):
    mesh = bmesh.new()
    mesh.from_mesh(mesh_object.data)
    place = mesh_object.matrix_world
    bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if not wanted(place @ f.calc_center_median())], context='FACES')
    mesh.to_mesh(mesh_object.data)
    mesh.free()


def copy_of(mesh_object, name):
    copy = mesh_object.copy()
    copy.data = mesh_object.data.copy()
    copy.name = copy.data.name = name
    bpy.context.scene.collection.objects.link(copy)
    return copy


def split_into_zones(body):
    """Cuts the body into one object per zone. Each keeps the shading of the whole, so no seam shows."""
    zone_of = lambda p: next(name for name, rule in ZONES if rule(Vector((abs(p.x), p.y, p.z))))
    place = lambda p: tuple(round(c, 5) for c in p)
    normals = {place(v.co): v.normal.copy() for v in body.data.vertices}
    zones = []
    for name, _ in ZONES:
        zone = copy_of(body, name)
        keep_faces(zone, lambda p: zone_of(p) == name)
        zone.data.normals_split_custom_set_from_vertices([normals[place(v.co)] for v in zone.data.vertices])
        zones.append(zone)
    bpy.data.objects.remove(body)
    return zones


def complexion(p, _):
    """Neutral skin, redder at lips, cheeks, hands and soles."""
    lips = max(0.0, 1 - ((p.x / 0.027) ** 2 + ((p.z - 1.604) / 0.0085) ** 2)) * 1.3 if p.y < -0.085 else 0
    cheek = max(0.0, 1 - ((abs(p.x) - 0.042) ** 2 + (p.z - 1.635) ** 2) / 0.0007) * 0.5 if p.y < -0.03 else 0
    hand = 0.5 * min(1, max(0, (abs(p.x) - 0.5) / 0.08))
    flush = min(1.0, lips + cheek + hand + 0.45 * (p.z < 0.05))
    return 1, 1 - 0.3 * flush, 1 - 0.28 * flush


def tint_face(skin):
    """Accent the lip line and upper lids after fitting the face."""
    colours = skin.data.color_attributes['Col'].data
    for vertex in skin.data.vertices:
        x, y, z = vertex.co
        if y < -0.08 and 1.593 < z < 1.62:
            lip = max(0, 1 - (x / 0.029) ** 2 - ((z - 1.604) / 0.010) ** 2)
            colours[vertex.index].color = (1 - 0.22 * lip, 1 - 0.78 * lip, 1 - 0.53 * lip, 0.45)
        if y < -0.083 and 1.671 < z < 1.68:
            # Pigment at the upper lid helps keep the eye shape at game scale.
            u = (abs(x) - form.EYE_CENTRE) / (0.01328 * form.EYE_WIDTH_SCALE)
            if abs(u) < 1:
                rim = 1.67106 + 0.00087 * u + (0.0053 - 0.00067 * u) * math.sqrt(1 - u * u) * (1 - 0.33 * u * u)
                shade = 1 - 0.86 * math.exp(-((z - rim) / 0.0012) ** 2)
                colours[vertex.index].color = (shade, shade, shade, 0.5)


def fit_eyes(eyes):
    """Seat the globes in the recessed sockets and darken the upper lid shadow."""
    colours = eyes.data.color_attributes['Col'].data
    for vertex in eyes.data.vertices:
        point = vertex.co
        point.y += form.EYE_INSET
        point.x += (1 if point.x > 0 else -1) * form.eye_offset(abs(point.x))
        radius = math.hypot(abs(point.x) - form.EYE_CENTRE, point.z - HEAD_AT.z)
        shade = 1 - 0.55 * min(1, max(0, (point.z - HEAD_AT.z + 0.002) / 0.006))
        if radius < 0.0038:
            colour = (0.008, 0.006, 0.004)
        elif radius < 0.007:
            colour = (0.056, 0.104, 0.099)
        else:
            colour = (0.52, 0.49, 0.45)
        colours[vertex.index].color = (*(c * shade for c in colour), 0.12)
    eyes.data.update()


def build_body():
    body = form.solid('body', form.figure_field(), (0, -0.24, -0.01), (0.74, 0.2, 1.585), VOXEL)
    body.data.shade_smooth()
    return body


def cut_at(mesh_object, height, keep_above):
    """Cuts a mesh at a level plane and returns the new edge as a loop of points."""
    mesh = bmesh.new()
    mesh.from_mesh(mesh_object.data)
    bmesh.ops.bisect_plane(mesh, geom=mesh.verts[:] + mesh.edges[:] + mesh.faces[:], plane_co=(0, 0, height), plane_no=(0, 0, 1),
                           dist=1e-6, clear_outer=not keep_above, clear_inner=keep_above)
    rim = [v for v in mesh.verts if v.is_boundary and abs(v.co.z - height) < 1e-5]
    bmesh.ops.remove_doubles(mesh, verts=rim, dist=5e-4)  # corners this close cannot be told apart later
    bmesh.ops.triangulate(mesh, faces=mesh.faces[:])
    loop = [v.co.copy() for v in mesh.verts if v.is_boundary and abs(v.co.z - height) < 1e-5]
    mesh.to_mesh(mesh_object.data)
    mesh.free()
    return sorted(loop, key=around)


around = lambda p: math.atan2(p.x, -(p.y - NECK_AXIS))


def refine_edge(mesh_object, height, angles):
    """Splits the cut edge so that it has a corner at every given angle. Returns them in order."""
    mesh = bmesh.new()
    mesh.from_mesh(mesh_object.data)
    rim = lambda: [e for e in mesh.edges if e.is_boundary and all(abs(v.co.z - height) < 1e-5 for v in e.verts)]
    taken = sorted(around(v.co) for v in {v for e in rim() for v in e.verts})
    for angle in angles:
        k = bisect.bisect_left(taken, angle)
        if min(abs(angle - near) for near in taken[max(0, k - 1):k + 1] + [taken[0]]) < SAME_ANGLE:
            continue
        way = Vector((math.sin(angle), -math.cos(angle)))
        for edge in rim():
            a, b = (v.co.xy - Vector((0, NECK_AXIS)) for v in edge.verts)
            side_a, side_b = a.cross(way), b.cross(way)
            if side_a * side_b < 0 and (a + b).dot(way) > 0:
                bmesh.utils.edge_split(edge, edge.verts[0], side_a / (side_a - side_b))
                break
        bisect.insort(taken, angle)
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    corners = sorted(({v for e in rim() for v in e.verts}), key=lambda v: around(v.co))
    points = [list(v.co) for v in corners]
    mesh.to_mesh(mesh_object.data)
    mesh.free()
    return points


def check(mesh_object, closed=True):
    """Lets BlenderCLI's audit look for holes, loose parts and surfaces that cut through themselves."""
    found = bl_shape.command('shape', 'audit', {'name': mesh_object.name, 'intersections': True})
    faults = {key: found.get(key) for key in FAULTS if found.get(key)}
    if not closed:
        faults.pop('boundary_edges', None)
    if found['components'] > 1 and closed:
        faults['components'] = found['components']
    where = [tuple(round(c, 3) for c in p) for p in (found.get('overlap_points') or [])[:4]]
    print(f'{mesh_object.name}: {faults or "clean"}', *where, len(mesh_object.data.polygons), 'faces')
    return faults


def stitch(body, head):
    """One skin from body and head: cut where both necks are straight, joined, smoothed across."""
    below, above = cut_at(body, BODY_ENDS, False), cut_at(head, HEAD_STARTS, True)
    angles = []
    for angle in sorted(around(p) for p in below + above):
        if not angles or angle - angles[-1] > SAME_ANGLE:
            angles.append(angle)
    # With the same corners on both edges, every face of the collar is a clean quad.
    lower, upper = refine_edge(body, BODY_ENDS, angles), refine_edge(head, HEAD_STARTS, angles)
    if len(lower) != len(upper):
        raise ValueError(f'neck edges differ: {len(lower)} and {len(upper)} corners')
    rows = [[(1 - s) * a + s * b for a, b in zip(p, q)] for s in (0, 0.25, 0.5, 0.75, 1) for p, q in zip(lower, upper)]
    n = len(lower)
    make_mesh('collar', rows, [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for k in range(4) for i in range(n)])
    skin = join('skin', [body, bpy.data.objects['collar'], head])
    mesh = bmesh.new()
    mesh.from_mesh(skin.data)
    seam = [v for v in mesh.verts if v.is_boundary and min(abs(v.co.z - BODY_ENDS), abs(v.co.z - HEAD_STARTS)) < 1e-4]
    bmesh.ops.remove_doubles(mesh, verts=seam, dist=3e-5)
    near = [v for v in mesh.verts if BODY_ENDS - 0.012 < v.co.z < HEAD_STARTS + 0.008]
    for _ in range(40):
        bmesh.ops.smooth_vert(mesh, verts=near, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bmesh.ops.recalc_face_normals(mesh, faces=mesh.faces)
    mesh.to_mesh(skin.data)
    mesh.free()
    skin.data.shade_smooth()
    return skin


def build_head():
    """BlenderCLI's head study on our neck. Returns the head and the eyes."""
    traits = {'jaw_width': 0.35, 'brow': 0.3, 'nose_projection': 0.05, 'lip_volume': 0.1, 'cheek_volume': -0.1, 'asymmetry': 0.0,
              'skull_width': 0.0, 'chin_depth': 0.1, 'bridge_width': 0.0, 'mouth_width': 0.0, 'eye_spacing': 0.0, 'eye_opening': 0.0, 'ear_flare': 0.0}
    bl_shape.command('human', 'head', {'seed': 21, 'shape': traits})
    head = bpy.data.objects['Head']
    eyes = [item for item in bpy.data.objects if item.name.startswith('Head.Eye')]
    places = {item: Matrix.Translation(HEAD_AT) @ item.matrix_world for item in [head, *eyes]}
    for item, place in places.items():  # the eyes hang on the head, so all places are read first
        item.parent = None
        item.matrix_world = Matrix.Identity(4)
        item.data.transform(place)
    bpy.context.view_layer.update()

    for eye in eyes:
        simplify(eye, 500)
        points = [eye.matrix_world @ v.co for v in eye.data.vertices]
        centre = sum(points, Vector()) / len(points)
        paint(eye, lambda p, n: (0.01, 0.008, 0.006) if (p - centre).xz.length < 0.0034 else
              (0.10, 0.16, 0.17) if (p - centre).xz.length < 0.0066 else (0.62, 0.58, 0.52), 0.12)
    head.name = head.data.name = 'head'
    head.data.shade_smooth()
    eyes = join('eyes', eyes)
    eyes.data.shade_smooth()
    return head, eyes


def simplest_clean(mesh_object, budgets):
    """Simplifies to the smallest number of triangles that leaves no fault behind."""
    for triangles in budgets:
        attempt = copy_of(mesh_object, 'skin')
        simplify(attempt, triangles)
        if not check(attempt):
            bpy.data.objects.remove(mesh_object)
            attempt.data.shade_smooth()
            attempt.vertex_groups.clear()  # room for the bones
            return attempt
        bpy.data.objects.remove(attempt)
    raise ValueError('no simplified skin is free of faults')


def build_template():
    """Build the continuous skin once so both fits share the same topology."""
    body = build_body()
    head, eyes = build_head()
    styles = {**hair.hairstyles(head), **hair.beards(head)}
    skin = stitch(body, head)  # at full detail, where both surfaces are still smooth
    skin = simplest_clean(skin, (38000, 44000, 52000))
    paint(skin, complexion, 0.52)
    joints = measure_joints(BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get()))
    print('joints (mm off centre, mm deep, inside):', joints)
    return skin, eyes, styles


def build_human():
    skin, eyes, styles = build_template()
    form.fit(skin, female=False)
    return [*split_into_zones(skin), eyes], styles
