"""Renders models for checking by eye. Never part of the exported files."""
import math

import bpy
import numpy as np
from mathutils import Vector

TINTS = {'skin': (0.50, 0.29, 0.19), 'hair': (0.113, 0.061, 0.033), None: (1, 1, 1)}


def tint_of(name):
    if name in ('neck', 'hands', 'arms', 'torso', 'legs', 'feet', 'head', 'body'):
        return 'skin'
    return 'hair' if name.startswith(('hair', 'beard', 'brows')) else None


def stage(size=(560, 900), samples=48):
    scene = bpy.context.scene
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    camera.data.type = 'ORTHO'
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy, sun.data.angle = 3.2, 0.1
    for item in (camera, sun):
        scene.collection.objects.link(item)
    scene.camera = camera
    scene.world = bpy.data.worlds.new('sky')
    scene.world.color = (0.16, 0.18, 0.22)
    scene.render.engine = 'CYCLES'
    scene.cycles.samples, scene.cycles.use_denoising = samples, False
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.view_settings.view_transform = 'AgX'
    skin, strands = painted('painted'), painted('strands')
    draw_hairs(strands)
    for item in bpy.data.objects:
        if item.type == 'MESH':
            item.data.materials.clear()
            item.data.materials.append(strands if 'hair' in item.data.uv_layers else skin)
            item.color = (*TINTS[tint_of(item.name)], 1)


def painted(name):
    """Vertex colour times the chosen tint."""
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    colour, chosen, mix = nodes.new('ShaderNodeVertexColor'), nodes.new('ShaderNodeObjectInfo'), nodes.new('ShaderNodeVectorMath')
    colour.layer_name, mix.operation = 'Col', 'MULTIPLY'
    links.new(colour.outputs['Color'], mix.inputs[0])
    links.new(chosen.outputs['Color'], mix.inputs[1])
    links.new(mix.outputs[0], nodes['Principled BSDF'].inputs['Base Color'])
    links.new(colour.outputs['Alpha'], nodes['Principled BSDF'].inputs['Roughness'])
    return material


def draw_hairs(material):
    """The same single hairs the game draws: round, each with its own tone, gap and length."""
    nodes, links = material.node_tree.nodes, material.node_tree.links

    def maths(operation, a, b=None, c=None):
        node = nodes.new('ShaderNodeMath')
        node.operation = operation
        for socket, value in zip(node.inputs, (a, b, c)):
            if value is not None:
                links.new(value, socket) if hasattr(value, 'links') else setattr(socket, 'default_value', value)
        return node.outputs[0]
    place = nodes.new('ShaderNodeSeparateXYZ')
    uv = nodes.new('ShaderNodeUVMap')
    uv.uv_map = 'hair'
    links.new(uv.outputs[0], place.inputs[0])
    across, reach = place.outputs[0], place.outputs[1]
    noise = nodes.new('ShaderNodeTexWhiteNoise')
    noise.noise_dimensions = '1D'
    links.new(maths('FLOOR', across), noise.inputs['W'])
    luck = nodes.new('ShaderNodeSeparateColor')
    links.new(noise.outputs['Color'], luck.inputs[0])
    off_centre = maths('ABSOLUTE', maths('SUBTRACT', maths('FRACT', across), 0.5))
    # Cards thin out toward their sides and tips, where fewer and fewer hairs go on.
    side = maths('DIVIDE', maths('MULTIPLY', maths('FRACT', maths('DIVIDE', across, 64.0)), 64.0), 24.0)
    middle = maths('SUBTRACT', 1.0, maths('ABSOLUTE', maths('MULTIPLY_ADD', side, 2.0, -1.0)))
    ends = maths('MULTIPLY_ADD', luck.outputs[0], 0.5, maths('MINIMUM', maths('MULTIPLY_ADD', middle, 1.1, 0.12), 0.6))
    thick = maths('MULTIPLY', maths('SUBTRACT', 1.0, maths('POWER', maths('DIVIDE', reach, ends), 3.0)), 0.47)
    there = maths('LESS_THAN', off_centre, thick)
    solid = maths('LESS_THAN', across, 0.0)
    surface = nodes['Principled BSDF']
    links.new(maths('MAXIMUM', there, solid), surface.inputs['Alpha'])
    # Each hair is a little cylinder, so its normal turns from one side to the other.
    sideways, lean, normal, geometry = nodes.new('ShaderNodeTangent'), nodes.new('ShaderNodeVectorMath'), nodes.new('ShaderNodeVectorMath'), nodes.new('ShaderNodeNewGeometry')
    sideways.direction_type, sideways.uv_map, lean.operation = 'UV_MAP', 'hair', 'SCALE'
    links.new(sideways.outputs[0], lean.inputs[0])
    links.new(maths('MULTIPLY', maths('SUBTRACT', maths('FRACT', across), 0.5), 3.0), lean.inputs['Scale'])
    links.new(geometry.outputs['Normal'], normal.inputs[0])
    links.new(lean.outputs[0], normal.inputs[1])
    links.new(normal.outputs[0], surface.inputs['Normal'])
    tone = nodes.new('ShaderNodeVectorMath')
    tone.operation = 'SCALE'
    links.new(surface.inputs['Base Color'].links[0].from_socket, tone.inputs[0])
    groups = nodes.new('ShaderNodeTexWhiteNoise')
    groups.noise_dimensions = '1D'
    links.new(maths('FLOOR', maths('DIVIDE', across, 4.0)), groups.inputs['W'])
    links.new(maths('MULTIPLY', maths('MULTIPLY_ADD', luck.outputs[1], 0.9, 0.55), maths('MULTIPLY_ADD', groups.outputs['Value'], 0.8, 0.6)), tone.inputs['Scale'])
    links.new(tone.outputs[0], surface.inputs['Base Color'])


def look(turn, pitch, centre=(0, 0, 0.92), height=2.0, light=-40):
    """Points the camera. The sun stays at the viewer's upper left."""
    a, b = math.radians(turn), math.radians(pitch)
    away = Vector((math.sin(a) * math.cos(b), -math.cos(a) * math.cos(b), math.sin(b)))
    camera = bpy.context.scene.camera
    camera.data.ortho_scale = height
    camera.location = Vector(centre) + away * 6
    camera.rotation_euler = (-away).to_track_quat('-Z', 'Y').to_euler()
    bpy.data.objects['sun'].rotation_euler = (math.radians(50), 0, a + math.radians(light))


def picture(scratch):
    """Renders and returns the pixels, bottom row first as Blender keeps them."""
    shoot(scratch)
    image = bpy.data.images.load(str(scratch), check_existing=False)
    pixels = np.empty(image.size[0] * image.size[1] * 4, np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(image.size[1], image.size[0], 4).copy()
    bpy.data.images.remove(image)
    scratch.unlink()
    return pixels


def grid(pictures, columns):
    """Lays pictures out in reading order."""
    rows = [np.concatenate(pictures[i:i + columns], axis=1) for i in range(0, len(pictures), columns)]
    return np.concatenate(rows[::-1], axis=0)


def save(path, pixels):
    height, width = pixels.shape[:2]
    image = bpy.data.images.new(path.stem, width, height, alpha=True)
    image.pixels.foreach_set(pixels.astype(np.float32).ravel())
    image.filepath_raw, image.file_format = str(path), 'PNG'
    image.save()


def shoot(path):
    bpy.context.scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
