"""Period cuts on the fitted tunic block. Heights are metres above the soles."""
import math

import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from clothes import BRASS, LINEN, TRIM, in_sleeve, open_up, tunic_weights, worn
from figure import ARM, SHOULDER, bind
from human import copy_of, keep_faces

# Shorten the long skirts for travel. Keep a separate cut, sleeve length
# (from the shoulder), ground clearance and palette for each body.
STYLES = {
    'greek': {
        'male': ('chiton', 0.14, 0.64, (0.46, 0.35, 0.19), (0.024, 0.098, 0.115)),
        'female': ('peplos', 0.12, 0.46, (0.044, 0.18, 0.18), (0.42, 0.20, 0.048)),
    },
    'roman': {
        'male': ('tunica', 0.235, 0.56, LINEN, (0.20, 0.025, 0.036)),
        'female': ('stola', 0.185, 0.43, (0.23, 0.040, 0.062), (0.54, 0.355, 0.15)),
    },
    'medieval': {
        'male': ('cote', None, 0.65, (0.030, 0.082, 0.17), (0.19, 0.038, 0.020)),
        'female': ('kirtle', None, 0.40, (0.064, 0.145, 0.059), (0.32, 0.105, 0.026)),
    },
}


def along_arm(p):
    return (Vector((abs(p.x), p.y, p.z)) - SHOULDER).dot(ARM)


def edging(item, name):
    """Place vertex rows on each side of the woven bands before colouring."""
    mesh = bmesh.new()
    mesh.from_mesh(item.data)
    heights = [0.635, 1.005, 1.052]
    if name == 'stola':
        heights.extend([1.105, 1.155])
    if name == 'peplos':
        heights.extend([1.105, 1.138])
    planes = [((0, 0, 1), z) for z in heights]
    if name == 'tunica':
        planes.extend(((1, 0, 0), x) for x in (-0.113, -0.071, 0.071, 0.113))
    if name == 'chiton':
        planes.extend(((-0.72, 0, 1), z) for z in (1.258, 1.342))
    for normal, offset in planes:
        axis = Vector(normal)
        for delta in (-0.003, 0.003):
            point = axis * ((offset + delta) / axis.length_squared)
            bmesh.ops.bisect_plane(mesh, geom=[*mesh.verts, *mesh.edges, *mesh.faces],
                                   plane_co=point, plane_no=axis, dist=0.0002)
    if name in ('chiton', 'peplos'):
        # Fit two bronze pins to the sloped shoulders of this particular body.
        surface = BVHTree.FromBMesh(mesh)
        colours = mesh.verts.layers.float_color['Col']
        for x in (-0.137, 0.137):
            centre, normal, _, _ = surface.ray_cast((x, -0.24, 1.425), (0, 1, 0))
            orient = normal.to_track_quat('Z', 'Y').to_matrix().to_4x4()
            pin = Matrix.Translation(centre) @ orient @ Matrix.Diagonal((1, 1, 0.48, 1))
            for vertex in bmesh.ops.create_icosphere(mesh, subdivisions=2, radius=0.020, matrix=pin)['verts']:
                vertex[colours] = (*BRASS, 0.28)
    mesh.to_mesh(item.data)
    mesh.free()


def tailored(block, style):
    """Cut sleeves before binding. Ease folds out from the fixed waist."""
    name, sleeve, edge, cloth, border = style
    item = copy_of(block, name)
    if sleeve:
        open_up(item, lambda p: abs(p.x) > 0.235 and p.z > 0.93 and along_arm(p) > sleeve)
    edging(item, name)

    colours = item.data.color_attributes['Col']
    for vertex, colour in zip(item.data.vertices, colours.data):
        if colour.color[3] < 0.32:
            continue
        p = vertex.co
        side = abs(p.x)
        angle = math.atan2(p.x, -p.y)
        arm = side > 0.235 and p.z > 0.93
        fall = 0 if arm else max(0, min(1, (0.94 - p.z) / 0.34))
        hem = p.z < 0.635 and not arm
        neckline = p.z > 1.45 - max(0, -p.y - 0.02) * 0.45 and side < 0.13
        cuff = arm and (along_arm(p) > sleeve - 0.025 if sleeve else in_sleeve(p) > 0.79)
        dye = cloth
        if fall:
            pleat = math.cos(angle * 16 + 0.7 * fall)
            p.z += (edge - 0.60) * fall
            p.x *= 1 + fall ** 3 * (0.035 + 0.025 * pleat if edge < 0.5 else 0.025 * pleat)
            p.y *= 1 + fall * (0.035 + 0.035 * pleat)

        if name == 'chiton':
            # Bloused linen and a contrasting diagonal fold from one shoulder.
            fold = p.z - 1.30 - 0.72 * p.x
            if not arm and abs(fold) < 0.042:
                p.y *= 1 + 0.09 * math.cos(fold * 37)
                dye = border
        elif name == 'peplos':
            # The doubled upper panel falls over the girdle.
            panel = p.z - 1.105
            if not arm and 0 < panel < 0.33:
                p.y *= 1 + (1 - panel / 0.33) * (0.14 + 0.04 * math.cos(angle * 14))
                if panel < 0.033:
                    dye = border
        elif name == 'tunica':
            # Paired clavi run from shoulder to hem.
            if abs(side - 0.092) < 0.021:
                dye = border
        elif name == 'stola':
            if not arm and 1.105 < p.z < 1.155:
                dye = border
            if side < 0.18 and p.z > 1.36 and abs(p.x) > 0.085:
                dye = border
        elif name == 'cote':
            if p.x < 0:
                dye = border
            if p.y < 0 and side < 0.017 and p.z > 1.04:
                dye = BRASS
        elif name == 'kirtle':
            if fall and abs(math.sin(3 * angle)) < 0.56 * fall:
                dye = border
            if not arm and p.y < 0 and side < 0.035 and p.z > 1.08:
                dye = TRIM if abs(side - 0.024 * abs(math.sin(70 * p.z))) < 0.009 else border

        if hem or cuff or neckline:
            dye = TRIM if not sleeve else border
        if not arm and 1.005 < p.z < 1.052:
            dye = (0.10, 0.045, 0.018)
        colour.color = (*worn(dye, p, 64, 0.28), 0.88)
    item.data.update()
    return item


def taper_underarm(arms, sleeve):
    """Tuck the inside of the upper arm under a high cuff during backswing."""
    inward = Vector((ARM.z, 0, -ARM.x))
    for vertex in arms.data.vertices:
        p = vertex.co
        offset = Vector((abs(p.x), p.y, p.z)) - SHOULDER
        distance = offset.dot(ARM)
        under = max(0, min(1, offset.dot(inward) / 0.028))
        cuff = max(0, min(1, (sleeve + 0.038 - distance) / 0.048))
        if under and cuff:
            centre = SHOULDER + ARM * distance
            centre.x = math.copysign(centre.x, p.x)
            vertex.co = p.lerp(centre, 0.34 * under * cuff)
    arms.data.update()


def variants(block, armature, body, arms):
    for era, styles in STYLES.items():
        style = styles[body]
        item = tailored(block, style)
        bind(item, armature, tunic_weights)
        parts = [item]
        info = {'model': item.name, 'edge': style[2]}
        sleeve = style[1]
        if sleeve:
            # End the visible skin just inside this cuff. Keep the wrist seam,
            # normals and weights from the same body's full arm mesh.
            exposed = copy_of(arms, item.name + '-arms')
            keep_faces(exposed, lambda p: along_arm(p) >= sleeve - 0.018)
            if era == 'greek':
                taper_underarm(exposed, sleeve)
            parts.append(exposed)
            info['arms'] = exposed.name
        yield era, parts, info
