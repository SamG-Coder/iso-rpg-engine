"""Period cuts on the fitted tunic block. Heights are metres above the soles."""
import math

import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from clothes import BRASS, FOREARM, LINEN, TRIM, cut_along, dye_at, in_sleeve, open_up, tunic_weights, worn
from figure import ARM, SHOULDER, bind
from human import copy_of, keep_faces

GIRDLE = (0.10, 0.045, 0.018)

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
    'english': {
        'male': ('cote', None, 0.65, (0.030, 0.082, 0.17), (0.19, 0.038, 0.020)),
        'female': ('kirtle', None, 0.40, (0.064, 0.145, 0.059), (0.32, 0.105, 0.026)),
    },
}


def along_arm(p):
    return (Vector((abs(p.x), p.y, p.z)) - SHOULDER).dot(ARM)


def off_arm(p):
    """Above zero everywhere but on the sleeves."""
    return max(0.235 - abs(p.x), 0.93 - p.z)


def fall_at(p):
    """How far down the skirt a point is, from 0 at the waist to 1 at the hem."""
    return max(0, min(1, (0.94 - p.z) / 0.34)) if off_arm(p) > 0 else 0


def band(value, low, high):
    return min(value - low, high - value)


def dyes_of(style):
    """The dyed areas of a garment as (area, colour), the uppermost first. See clothes.cut_along."""
    name, sleeve, _, _, border = style
    side = lambda p: abs(p.x)
    cuff = (lambda p: along_arm(p) - sleeve + 0.025) if sleeve else (lambda p: (in_sleeve(p) - 0.79) * FOREARM)
    trim = border if sleeve else TRIM
    own = {
        # A contrasting diagonal fold from one shoulder.
        'chiton': [(lambda p: min(off_arm(p), 0.042 - abs(p.z - 1.30 - 0.72 * p.x)), border)],
        # The edge of the panel that falls over the girdle.
        'peplos': [(lambda p: min(off_arm(p), band(p.z, 1.105, 1.138)), border)],
        # Paired clavi from shoulder to hem.
        'tunica': [(lambda p: band(side(p), 0.071, 0.113), border)],
        'stola': [
            (lambda p: min(off_arm(p), band(p.z, 1.105, 1.155)), border),
            (lambda p: min(band(side(p), 0.085, 0.18), p.z - 1.36), border),
        ],
        # Two halves joined under a narrow placket.
        'cote': [
            (lambda p: min(-p.y, 0.017 - side(p), p.z - 1.04), BRASS),
            (lambda p: -p.x, border),
        ],
        # A laced front, and gores let into the skirt.
        'kirtle': [
            (lambda p: min(-p.y, p.z - 1.08, 0.009 - abs(side(p) - 0.024 * abs(math.sin(70 * p.z)))), TRIM),
            (lambda p: min(-p.y, p.z - 1.08, 0.035 - side(p)), border),
            (lambda p: 0.06 * (0.56 * fall_at(p) - abs(math.sin(3 * math.atan2(p.x, -p.y)))), border),
        ],
    }[name]
    return [
        (lambda p: min(off_arm(p), band(p.z, 1.005, 1.052)), GIRDLE),
        (lambda p: min(off_arm(p), 0.635 - p.z), trim),
        (lambda p: min(-off_arm(p), cuff(p)), trim),
        (lambda p: min(p.z - 1.45 + max(0, -p.y - 0.02) * 0.45, 0.13 - side(p)), trim),
        *own,
    ]


def add_pins(item):
    """Fits two bronze pins to the sloped shoulders of this particular body."""
    mesh = bmesh.new()
    mesh.from_mesh(item.data)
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
    name, sleeve, edge, cloth, _ = style
    item = copy_of(block, name)
    if sleeve:
        open_up(item, lambda p: off_arm(p) < 0 and along_arm(p) > sleeve)
    dyes = dyes_of(style)
    cut_along(item, [area for area, _ in dyes])
    if name in ('chiton', 'peplos'):
        add_pins(item)

    for vertex, colour in zip(item.data.vertices, item.data.color_attributes['Col'].data):
        if colour.color[3] < 0.32:
            continue
        p = vertex.co
        dye = dye_at(dyes, cloth, p)
        angle = math.atan2(p.x, -p.y)
        fall = fall_at(p)
        if fall:
            pleat = math.cos(angle * 16 + 0.7 * fall)
            p.z += (edge - 0.60) * fall
            p.x *= 1 + fall ** 3 * (0.035 + 0.025 * pleat if edge < 0.5 else 0.025 * pleat)
            p.y *= 1 + fall * (0.035 + 0.035 * pleat)
        if name == 'chiton':
            # Bloused linen.
            fold = p.z - 1.30 - 0.72 * p.x
            if off_arm(p) > 0 and abs(fold) < 0.042:
                p.y *= 1 + 0.09 * math.cos(fold * 37)
        elif name == 'peplos':
            # The doubled upper panel falls over the girdle.
            panel = p.z - 1.105
            if off_arm(p) > 0 and 0 < panel < 0.33:
                p.y *= 1 + (1 - panel / 0.33) * (0.14 + 0.04 * math.cos(angle * 14))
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
    for race, styles in STYLES.items():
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
            if race == 'greek':
                taper_underarm(exposed, sleeve)
            parts.append(exposed)
            info['arms'] = exposed.name
        yield race, parts, info
