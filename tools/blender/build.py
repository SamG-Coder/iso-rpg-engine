"""Builds the hero with BlenderCLI:  blender.exe tools/blender/build.py game/assets/hero

Writes human.glb (body zones, skeleton, motions), one .glb per garment, and wardrobe.json.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))

import bpy

from clothes import WARDROBE
from figure import bind, build_armature
from human import build_human
from motion import animate


def export(path, armature, meshes, motions):
    bpy.ops.object.select_all(action='DESELECT')
    for item in (armature, *meshes):
        item.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', use_selection=True, export_yup=True,
                              export_animations=motions, export_animation_mode='ACTIONS', export_materials='NONE',
                              export_vertex_color='ACTIVE', export_texcoords=False, export_tangents=False,
                              export_skins=True, export_all_influences=False, export_optimize_animation_size=True)


def build(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    armature = build_armature()
    body = build_human()
    for zone in body:
        bind(zone, armature)
    wardrobe = {}
    for make, hides, bones in WARDROBE:
        garment = make()
        bind(garment, armature, bones)
        export(folder / f'{garment.name}.glb', armature, [garment], False)
        wardrobe[garment.name] = {'hides': hides}
    speeds = animate(armature)
    export(folder / 'human.glb', armature, body, True)
    (folder / 'wardrobe.json').write_text(json.dumps({'garments': wardrobe, 'speeds': speeds}, indent=2) + '\n')
    return armature, body


if __name__ == '__main__':
    build(pathlib.Path(sys.argv[-1]).resolve())
