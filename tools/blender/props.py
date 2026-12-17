"""blendercli tools/blender/props.py game/assets/props [preview.blend]

One neutral mesh per silhouette. The origin is the centre of the closed hand.
Blender +Z runs along the prop, -Y points out of its decorated face.
"""
import math
from pathlib import Path
import sys

import bl_shape
import bpy
from mathutils import Matrix

sys.path.insert(0, str(Path(__file__).parent))
from preview import painted


def loft(name, sections, segments=16, exponent=2):
    bl_shape.command('shape', 'loft', {
        'name': name, 'sections': sections, 'segments': segments,
        'steps': 1, 'exponent': exponent, 'cap': 'auto',
    })
    return bpy.data.objects[name]


def shade(obj, value):
    # Neutral relief and painted bands. The renderer supplies the finish.
    mesh = obj.data
    colour = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    for face in mesh.polygons:
        tone = value(face.center)
        for loop in face.loop_indices:
            colour.data[loop].color = (tone, tone, tone, 0.59)


def sword(name='sword', stretch=1, width=1, tail=0):
    # One continuous, rounded silhouette with a flared crosspiece.
    profile = [
        (-.148, .014, .014), (-.139, .033, .027), (-.118, .037, .032), (-.100, .029, .026),
        (-.093, .019, .018), (-.082, .019, .018), (-.078, .016, .016), (.075, .016, .016),
        (.081, .020, .019), (.093, .022, .020), (.101, .109, .020), (.113, .122, .023),
        (.134, .118, .022), (.147, .054, .020), (.160, .041, .017), (.180, .038, .014),
        (.573, .032, .012), (.626, .028, .011), (.674, .014, .009), (.681, .006, .006),
    ]
    sections = []
    for z, radius, depth in profile:
        if z > .18:
            z = .18 + (z - .18) * stretch
        if z < 0:
            z -= tail
        if z > .10:
            radius *= width
        sections.append([z, radius, -depth, depth])
    obj = loft(name, sections, exponent=3)

    def bands(p):
        if -.08 - tail < p.z < .08:
            return .29
        if name != 'sword' and p.z > .18 and int(p.z * 28) in (6, 8, 9):
            return .4
        if p.z < .16:
            return .43 if .10 < p.z < .136 or p.z < -.10 else .94
        return .98 if abs(p.x) > .024 else .72

    shade(obj, bands)
    return obj


def shield():
    profile = [
        (.063, .238), (.065, .254), (.073, .264), (.090, .264), (.096, .257),
        (.0965, .240), (.097, .234), (.098, .224), (.099, .210), (.102, .199),
        (.105, .174), (.108, .075), (.109, .063), (.114, .057), (.121, .042),
        (.126, .024), (.127, .012),
    ]
    disc = loft('shield', [[z, radius, -radius, radius] for z, radius in profile], segments=96)
    # Alternating long and short rays cut into the central ring.
    for v in disc.data.vertices:
        x, y, z = v.co
        if abs(z - .105) < .0001:
            factor = .64 + .36 * math.cos(12 * math.atan2(y, x))
            v.co.x *= factor
            v.co.y *= factor
    disc.data.update()

    def bands(p):
        if p.z < .096:
            return .30
        if p.z < .099:
            return .95 if .0965 < p.z < .097 else .39
        if p.z < .104:
            return .74
        if p.z < .109:
            return .36
        return .97 if p.z < .114 else .63

    shade(disc, bands)
    disc.data.transform(Matrix.Rotation(math.pi / 2, 4, 'X'))
    loop = loft('loop', [[-.115, .019, -.0629, -.046], [-.101, .021, -.0629, .009],
                         [-.082, .018, -.020, .017], [.082, .018, -.020, .017],
                         [.101, .021, -.0629, .009], [.115, .019, -.0629, -.046]])
    shade(loop, lambda p: .34)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in (disc, loop):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = disc
    bpy.ops.object.join()
    return disc


def torch():
    # The grip sits at the origin. Raised bands of cloth wrap the head.
    profile = [(-.15, .012), (-.146, .017), (-.11, .018), (-.07, .016),
               (.08, .016), (.25, .022), (.263, .023), (.268, .033),
               (.277, .036), (.282, .032)]
    for i in range(6):
        z = .283 + .025 * i
        radius = .039 + .003 * i
        profile.extend([(z, radius), (z + .016, radius + .004), (z + .023, radius - .002)])
    profile.extend([(.437, .055), (.45, .046), (.455, .027)])
    obj = loft('torch', [[z, r, -r, r] for z, r in profile], segments=24)
    for vertex in obj.data.vertices:
        p = vertex.co
        if p.z > .25:
            angle = math.atan2(p.y, p.x)
            amount = min(1, (p.z - .25) / .065)
            p.z += amount * (.009 * math.cos(angle) + .002 * math.sin(3 * angle + p.z * 13))
    obj.data.update()

    def bands(p):
        if p.z < .26:
            return .68 + .09 * math.sin(9 * math.atan2(p.y, p.x))
        if p.z < .28 or p.z > .425:
            return .19
        return .84 if p.z % .025 < .014 else .42

    shade(obj, bands)
    return obj


def build(folder, scene=None):
    folder.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    print(bl_shape.preflight())
    props = [sword(), sword('longsword', 1.4, .9), sword('greatsword', 1.65, 1.38, .14), shield(), torch()]
    check = bl_shape.preflight()
    if check['risks']:
        raise ValueError(check)
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=str(folder / 'props.glb'), use_selection=True,
                              export_format='GLB', export_materials='NONE',
                              export_vertex_color='ACTIVE', export_animations=False)
    if scene:
        preview = painted('Finish preview')
        for obj, x in zip(props, (-.62, -.28, .08, .62, 1.05)):
            obj.location.x = x
            obj.data.materials.append(preview)
            obj.color = (.63, .31, .096, 1)
        bpy.ops.wm.save_as_mainfile(filepath=str(scene), compress=True)


if __name__ == '__main__':
    build(*(Path(arg).resolve() for arg in sys.argv[1:]))
