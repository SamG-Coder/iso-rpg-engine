"""Builds the character template with BlenderCLI:

    blender.exe tools/blender/build.py game/assets/hero

Writes the shared rig and motions, two bodies and their interchangeable parts. The manifest
lists the walk, fitted replacements, hidden zones and tints for each look.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))

import bpy
from mathutils.bvhtree import BVHTree

import form
import hair
import human
import period
from clothes import WARDROBE, belt
from figure import bind, build_armature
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


def fit_body(armature, skin, female):
    form.fit(skin, female)
    if female:
        human.tint_face(skin)
    surface = BVHTree.FromPolygons([v.co for v in skin.data.vertices], [p.vertices[:] for p in skin.data.polygons])
    body = human.split_into_zones(skin)
    for part in body:
        bind(part, armature, HEAD if part.name == 'head' else None)
    return body, surface


def build(folder):
    """Returns the armature, the body, and all choosable parts by name."""
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob('*'):
        old.unlink()
    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    armature = build_armature()
    skin, eyes, styles = human.build_template()
    # Only the main model carries the animations. Both bodies use its skeleton.
    eyes.name = 'male-eyes'
    female_eyes = human.copy_of(eyes, 'eyes')
    human.fit_eyes(female_eyes)
    bind(female_eyes, armature, HEAD)
    female, female_skin = fit_body(armature, human.copy_of(skin, 'base'), True)
    female.append(female_eyes)
    export(folder / 'human-female.glb', armature, female, False)
    female_arms = bpy.data.objects['arms']
    female_arms.name = 'arms-female'
    female.remove(female_arms)
    for part in female:
        bpy.data.objects.remove(part)
    eyes.name = 'eyes'
    bind(eyes, armature, HEAD)
    body, male_skin = fit_body(armature, skin, False)
    body.append(eyes)
    garments, hides = {}, {}
    bindings = {name: HEAD for name in styles}
    for make, hidden, bones in WARDROBE:
        garment = make()
        bindings[garment.name] = bones
        garments[garment.name], hides[garment.name] = garment, hidden
    choosable = {**styles, **garments}
    outfits = {'male': {}, 'female': {}}

    def cut_outfits(block, body_type, arms):
        for race, parts, info in period.variants(block, armature, body_type, arms):
            export(folder / f"{info['model']}.glb", armature, parts, False)
            outfits[body_type][race] = info
            for item in parts:
                bpy.data.objects.remove(item)

    fitted = dict(hair.FEMALE_CUTS)
    for name in hair.FEMALE_CUTS.values():
        style = hair.haircut(name)
        bind(style, armature, HEAD)
        export(folder / f'{name}.glb', armature, [style], False)
        bpy.data.objects.remove(style)
    for name, part in choosable.items():
        # Beard roots follow the narrower jaw. Scalp, wrists and feet are shared.
        if name in ('linen', 'hose', 'tunic', 'belt', 'brows', 'cloak') or name.startswith('beard-'):
            fitted[name] = name + '-female'
            other = belt(female=True) if name == 'belt' else human.copy_of(part, fitted[name])
            if name == 'cloak':
                form.fit_mantle(other, female_skin)
            else:
                form.fit(other, female=True)
            if name == 'brows':
                form.fit_brows(other, female_skin)
            if name == 'tunic':
                form.wrap_tunic(other, female_skin)
                cut_outfits(other, 'female', female_arms)
                bpy.data.objects.remove(female_arms)
            bind(other, armature, bindings[name])
            export(folder / f'{other.name}.glb', armature, [other], False)
            bpy.data.objects.remove(other)
            if name in garments and name != 'cloak':
                form.fit(part, female=False)
            if name == 'tunic':
                form.wrap_tunic(part, male_skin)
                cut_outfits(part, 'male', bpy.data.objects['arms'])
        bind(part, armature, bindings[name])
        export(folder / f'{name}.glb', armature, [part], False)
    speeds, slides = animate(armature)
    print('foot slides while standing, metres:', slides)
    export(folder / 'human.glb', armature, body, True)
    (folder / 'parts.json').write_text(json.dumps({
        'bodies': {
            'male': {'model': 'human', 'walk': 'walk', 'fitted': {}, 'outfits': outfits['male']},
            'female': {'model': 'human-female', 'walk': 'walk-female', 'fitted': fitted, 'outfits': outfits['female']},
        },
        'body': {part.name: tint_of(part.name) for part in body},
        'garments': {name: {'hides': hides[name]} for name in garments},
        'hair': [name for name in styles if name.startswith('hair')],
        'beards': [name for name in styles if name.startswith('beard')],
        'motions': {name: {'seconds': CLIPS[name][1], 'speed': speed} for name, speed in speeds.items()},
    }, indent=2) + '\n', newline='\n')
    return armature, body, choosable, hides


if __name__ == '__main__':
    build(pathlib.Path(sys.argv[-1]).resolve())
