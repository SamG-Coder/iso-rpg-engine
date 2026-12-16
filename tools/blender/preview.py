"""Renders the model from a few sides for checking by eye. Never part of the exported files."""
import math

import bpy
from mathutils import Vector


def render(path, views=((0, 8), (40, 12), (180, 8)), centre=(0, 0, 0.92), height=2.0, size=(560, 900)):
    scene = bpy.context.scene
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    camera.data.type, camera.data.ortho_scale = 'ORTHO', height
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy, sun.data.angle = 3.2, 0.1
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    for item in (camera, sun):
        scene.collection.objects.link(item)
    scene.world = bpy.data.worlds.new('sky')
    scene.world.color = (0.35, 0.4, 0.5)
    material = bpy.data.materials.new('painted')
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    colour = nodes.new('ShaderNodeVertexColor')
    colour.layer_name = 'Col'
    links.new(colour.outputs['Color'], nodes['Principled BSDF'].inputs['Base Color'])
    links.new(colour.outputs['Alpha'], nodes['Principled BSDF'].inputs['Roughness'])
    for item in bpy.data.objects:
        if item.type == 'MESH':
            item.data.materials.clear()
            item.data.materials.append(material)
    scene.camera = camera
    scene.render.engine = 'CYCLES'
    scene.cycles.samples, scene.cycles.use_denoising = 48, False
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.view_settings.view_transform = 'AgX'
    for i, (turn, pitch) in enumerate(views):
        a, b = math.radians(turn), math.radians(pitch)
        away = Vector((math.sin(a) * math.cos(b), -math.cos(a) * math.cos(b), math.sin(b)))
        camera.location = Vector(centre) + away * 6
        camera.rotation_euler = (-away).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = f'{path}-{i}.png'
        bpy.ops.render.render(write_still=True)
