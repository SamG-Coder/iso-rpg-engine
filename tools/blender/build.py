"""Builds the character template with BlenderCLI:

    blender.exe tools/blender/build.py game/assets/hero

Writes human.glb (body, skeleton, motions), one .glb for every garment, hairstyle and beard, and
parts.json, which tells the game what there is, what hides what, and what may be tinted.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))

import bpy

from clothes import WARDROBE
from figure import bind, build_armature
from human import build_human
from motion import CLIPS, animate
from preview import tint_of

HEAD = {'head', 'neck'}


def export(path, armature, meshes, motions):
    bpy.ops.object.select_all(action='DESELECT')
    for item in (armature, *meshes):
        item.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', use_selection=True, export_yup=True,
                              export_animations=motions, export_animation_mode='ACTIONS', export_materials='NONE',
                              export_vertex_color='ACTIVE', export_tangents=False, export_texcoords=True,
                              export_skins=True, export_all_influences=False, export_optimize_animation_size=True)


def build(folder):
    """Returns the armature, the body, and all choosable parts by name."""
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob('*'):
        old.unlink()
    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    armature = build_armature()
    body, styles = build_human()
    for part in body:
        bind(part, armature, HEAD if part.name in ('head', 'eyes') else None)
    for part in styles.values():
        bind(part, armature, HEAD)
    garments, hides = {}, {}
    for make, hidden, bones in WARDROBE:
        garment = make()
        bind(garment, armature, bones)
        garments[garment.name], hides[garment.name] = garment, hidden
    choosable = {**styles, **garments}
    for name, part in choosable.items():
        export(folder / f'{name}.glb', armature, [part], False)
    speeds, slides = animate(armature)
    print('foot slides while standing, metres:', slides)
    export(folder / 'human.glb', armature, body, True)
    (folder / 'parts.json').write_text(json.dumps({
        'body': {part.name: tint_of(part.name) for part in body},
        'garments': {name: {'hides': hides[name]} for name in garments},
        'hair': [name for name in styles if name.startswith('hair')],
        'beards': [name for name in styles if name.startswith('beard')],
        'motions': {name: {'seconds': CLIPS[name][1], 'speed': speed} for name, speed in speeds.items()},
    }, indent=2) + '\n', newline='\n')
    return armature, body, choosable, hides


if __name__ == '__main__':
    build(pathlib.Path(sys.argv[-1]).resolve())
