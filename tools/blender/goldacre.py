"""blendercli goldacre.py <output directory>. Metres, local +z faces the street."""
import json
import math
from pathlib import Path
import random
import sys

import bl_shape
import bmesh
import bpy

rng = random.Random(120)
# The first UV coordinate identifies the finish for the game's procedural relief.
PLASTER, STONE, TILE, TIMBER, PAVING, WATER, CLOTH, MOSAIC, COVER = range(1, 10)
cream = ('e5cfaa', PLASTER)
lime = ('f1e2bc', STONE)
ashlar = ('c7ad87', STONE)
base = ('968165', STONE)
marble = ('f6ebd4', PLASTER)
red = ('9b4029', PLASTER)
oxblood = ('742d22', PLASTER)
ocher = ('d99b4a', PLASTER)
bronze = ('538478', PLASTER)
gold = ('e8ae57', PLASTER)
oak = ('855138', TIMBER)
cedar = ('603826', TIMBER)
dark = ('34221c', TIMBER)
shadow = ('251c19', PLASTER)
tiles = [('bb532e', TILE), ('a7452b', TILE), ('cf673b', TILE), ('98432c', TILE)]
ridge = ('db7845', PLASTER)
linen = ('fee5b2', CLOTH)
fabric = [('bf452c', CLOTH), ('39817f', CLOTH), ('e4a03f', CLOTH), ('954332', CLOTH)]


def basin(depth):
    # The second UV coordinate gives the optical depth in metres below the
    # waterline. The colour is the tile before absorption and reflection.
    return ('84c2bb', WATER, depth)


def linear(hex_value):
    return tuple((v / 255) ** 2.2 for v in bytes.fromhex(hex_value))


def sequence(start, stop, count):
    return [start + (stop - start) * i / (count - 1) for i in range(count)]


class Model:
    """Batch independent closed solids into a single instanced architectural module."""

    def __init__(self, name):
        self.name = name
        self.vertices = []
        self.faces = []
        self.finishes = []
        self.solids = []

    def block(self, x, z, width, depth, height):
        self.solids.append([x, z, width, depth, height])

    def add(self, points, faces, finish):
        start = len(self.vertices)
        self.vertices.extend((x, -z, y) for x, z, y in points)
        self.faces.extend(tuple(start + i for i in face) for face in faces)
        self.finishes.extend([finish] * len(faces))

    # Variable polygons accommodate sloping eaves, pediments and radial arch stones.
    def bridge(self, a, b, finish):
        n = len(a)
        faces = [list(range(n)), list(reversed(range(n, 2 * n)))]
        for i in range(n):
            j = (i + 1) % n
            faces.append((i, i + n, j + n, j))
        self.add(a + b, faces, finish)

    def span(self, x, width, section, finish):
        self.bridge(*[[(u, v, h) for v, h in section] for u in (x - width/2, x + width/2)], finish)

    def facade(self, z, depth, section, finish):
        self.bridge(*[[(u, v, h) for u, h in section] for v in (z - depth/2, z + depth/2)], finish)

    def box(self, x, z, width, depth, low, high, finish):
        a, b = z - depth/2, z + depth/2
        self.span(x, width, [(a, low), (b, low), (b, high), (a, high)], finish)

    def round(self, x, z, radius, low, high, finish, top=None, n=12):
        ring = [(math.cos(i * math.tau/n), math.sin(i * math.tau/n)) for i in range(n)]
        self.bridge(*[[(x + a*r, z + b*r, y) for a, b in ring]
                      for y, r in [(low, radius), (high, top if top is not None else radius)]], finish)

    def turned(self, x, z, profile, finish, segments=16):
        # BlenderCLI loft supplies the flared foot, neck and lip of a turned object.
        bl_shape.command('shape', 'loft', {
            'name': 'Lathe', 'sections': [[y, r, -r, r] for y, r in profile],
            'steps': 1, 'segments': segments, 'exponent': 2, 'cap': 'auto',
        })
        obj = bpy.data.objects['Lathe']
        mesh = obj.data
        self.add([(x + v.co.x, z - v.co.y, v.co.z) for v in mesh.vertices],
                 [p.vertices[:] for p in mesh.polygons], finish)
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)

    def build(self):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.vertices, [], self.faces)
        if mesh.validate():
            raise ValueError(self.name)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        assert all(e.is_manifold for e in bm.edges)
        bm.to_mesh(mesh)
        bm.free()
        colours = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        uv = mesh.uv_layers.new(name='Finish')
        for face, material in zip(mesh.polygons, self.finishes):
            tone, finish = material[:2]
            depth = material[2] if len(material) == 3 else 0
            colour = (*linear(tone), 1)
            for index in face.loop_indices:
                colours.data[index].color = colour
                uv.data[index].uv = (finish, depth)
        return mesh


def column(m, x, z, low, high, r, fancy=False):
    m.box(x, z, r*2.9, r*2.9, low, low + r*.42, ashlar)
    m.round(x, z, r*1.34, low + r*.42, low + r*.77, marble)
    m.round(x, z, r*1.15, low + r*.77, low + r, lime)
    if fancy:
        # Twenty flutes cut into the tapered shaft, with a narrow fillet between cuts.
        rings = []
        for y, radius in [(low + r, r), (high - r, r*.84)]:
            ring = []
            for i in range(20):
                for offset, scale in [(0, 1), (.21, .956), (.46, .941), (.71, .956), (.92, 1)]:
                    a = (i + offset)*math.pi/10
                    ring.append((x + math.cos(a)*radius*scale, z + math.sin(a)*radius*scale, y))
            rings.append(ring)
        m.bridge(*rings, marble)
    else:
        m.round(x, z, r, low + r, low + r*2.6, red, r*.98, 20)
        m.round(x, z, r*.98, low + r*2.6, high - r, marble, r*.84, 20)
    m.round(x, z, r, high - r, high - r*.82, gold if fancy else lime)
    m.round(x, z, r*.95, high - r*.82, high - r*.29, marble, r*1.35)
    m.box(x, z, r*2.85, r*2.85, high - r*.29, high, marble)


def ridge_caps(m, width, height, along_z=False):
    # Each fired cap flares out over the narrow end of the next.
    count = round(width/.56)
    for i in range(count):
        rings = []
        for end, radius in [(i, .165), (i+1, .198)]:
            u = width*(end/count - .5)
            ring = []
            for angle in sequence(0, math.pi, 9):
                v = math.cos(angle)*radius
                h = height + math.sin(angle)*radius
                ring.append((v, u, h) if along_z else (u, v, h))
            rings.append(ring)
        m.bridge(*rings, ridge if i%4 else ('bf5d36', PLASTER))


def roof(m, width, depth, eave, rise, tile):
    half = depth/2
    peak = eave + rise
    channels = math.floor((width/2 - .11)/.38)
    for side in [-1, 1]:
        edge = side*half
        m.span(0, width, [(edge, eave), (0, peak), (0, peak + .16), (edge, eave + .16)], tile)
        m.box(0, edge, width + .05, .12, eave - .09, eave + .015, cedar)
        # Half-round imbrices cover the joints between the flat tiles. The
        # material supplies the overlapping courses down each continuous run.
        for i in range(-channels, channels+1):
            profile = [(i*.38 + .098*math.cos(a), .104*math.sin(a))
                       for a in sequence(0, math.pi, 6)]
            m.bridge([(x, side*.07, peak + .12 + h) for x, h in profile],
                     [(x, edge + side*.08, eave + .13 + h) for x, h in profile],
                     (tile[0], COVER))
    ridge_caps(m, width + .16, peak + .12)


def doorway(m, x, z, width=1.35):
    m.box(x, z, width + .32, .22, 0, 2.39, ashlar)
    m.box(x, z + .11, width, .055, .03, 2.22, shadow)
    for u in sequence(x - width*.41, x + width*.41, 8):
        m.box(u, z + .153, width*.108, .055, .06, 2.16, oak)
    for side in [-1, 1]:
        for y in [.38, 1.83]:
            m.box(x + side*width*.25, z + .188, width*.45, .034, y, y + .1, cedar)
        m.round(x + side*.105, z + .214, .048, .99, 1.08, gold, n=8)
    m.box(x, z + .06, width + .53, .34, 2.3, 2.49, lime)


def window(m, x, z, sill, side=1, width=.96):
    m.box(x, z, width + .18, .14, sill - .09, sill + 1.24, cedar)
    m.box(x, z + side*.08, width, .05, sill, sill + 1.11, shadow)
    m.box(x, z + side*.065, width + .36, .28, sill - .12, sill, lime)
    for t in [-.32, 0, .32]:
        m.box(x + t*width, z + side*.12, .045, .04, sill, sill + 1.12, oak)
    m.box(x, z + side*.12, width, .04, sill + .62, sill + .68, oak)


def house(name, width, depth, stories, band, tile, balcony=False):
    m = Model(name)
    h = 3.25 + (stories - 1)*2.84
    m.block(0, 0, width + .22, depth + .34, h + 1.2)
    m.box(0, 0, width, depth, -.1, h, cream)
    m.box(0, 0, width + .14, depth + .14, -.12, .46, base)
    m.box(0, 0, width + .04, depth + .04, .46, 1.04, band)
    m.box(0, 0, width + .08, depth + .08, 1.05, 1.12, ocher)
    for y in [3.06 + floor*2.84 for floor in range(stories)]:
        m.box(0, 0, width + .24, depth + .24, y, y + .16, cedar)
    doorway(m, 0, depth/2)
    for side in [-1, 1]:
        for floor in range(stories):
            for u in sequence(-width/2 + 1.45, width/2 - 1.45, 3 if width < 10 else 5):
                if floor == 0 and abs(u) < .5 and side > 0:
                    continue
                window(m, u, side*depth/2, 1.34 + 2.67*floor, side)
            for v in [-depth*.23, depth*.23]:
                x = side*width/2
                y = floor*2.75 + 1.5
                m.box(x, v, .12, .76, y, y + .94, shadow)
                for d in [-.19, .19]:
                    m.box(x + side*.07, v + d, .04, .04, y, y + .94, cedar)
                m.box(x, v, .24, .96, y - .11, y, ashlar)
    if balcony:
        front = depth/2
        m.box(0, front + .5, width - .6, 1.05, 3.12, 3.28, oak)
        for u in sequence(-width/2 + .4, width/2 - .4, round(width/.35)):
            m.box(u, front + .98, .065, .065, 3.27, 4.12, cedar)
        m.box(0, front + .98, width - .55, .11, 4.1, 4.2, oak)
        for u in sequence(-width/2 + .6, width/2 - .6, 5):
            m.box(u, front + .48, .16, .95, 2.9, 3.12, cedar)
    rise = depth*.215
    m.span(0, width, [(-depth/2, h), (0, h + rise), (depth/2, h)], cream)
    roof(m, width + .74, depth + .88, h - .12, rise + .16, tile)
    return m


def curtain():
    m = Model('Curtain')
    m.block(0, 0, 10, 1.74, 4.6)
    m.box(0, 0, 10, 1.64, -.32, 4, ashlar)
    m.box(0, 0, 10, 1.84, -.36, .72, base)
    m.box(0, 0, 10, 1.84, 3.85, 4.08, lime)
    for side in [-1, 1]:
        m.box(0, side*.61, 10, .4, 4.08, 4.65, ashlar)
        m.box(0, side*.61, 10, .5, 4.65, 4.78, lime)
    for x in [-2.5, 2.5]:
        m.box(x, 0, .68, 2.04, -.2, 3.84, base)
    return m


def tower():
    m = Model('Tower')
    m.block(0, 0, 4.42, 4.42, 8)
    m.solids.append([0, 0, 5.28, 5.28, 9.9, 7.94])
    m.box(0, 0, 4, 4, -.35, 7.9, ashlar)
    for y, w, h, tone in [(-.37, 4.42, 1.2, base), (4.82, 4.23, .23, lime),
                          (5.05, 4.14, .25, red), (7.62, 4.38, .32, lime)]:
        m.box(0, 0, w, w, y, y + h, tone)
    for side in [-1, 1]:
        for p in [-.96, 0, .96]:
            m.box(p, side*2, .45, .05, 5.9, 7.14, shadow)
            m.box(side*2, p, .05, .45, 5.9, 7.14, shadow)
        m.box(0, side*2, .26, .05, 2.34, 3.5, shadow)
        m.box(side*2, 0, .05, .26, 2.34, 3.5, shadow)
    m.bridge([(x*2.64, z*2.64, 7.94) for x, z in CORNERS],
             [(x*.15, z*.15, 9.55) for x, z in CORNERS], tiles[1])
    m.round(0, 0, .23, 9.55, 9.9, ridge, .09)
    return m


CORNERS = [(-1, -1), (1, -1), (1, 1), (-1, 1)]


def gate():
    m = Model('Porta')
    # Overhead spans interrupt sight lines while leaving the ground free.
    m.solids.append([0, 0, 8, 3.8, 7.84, 5.23])
    for sign in [-1, 1]:
        m.block(sign*3.5, 0, 1.16, 3.34, 6)
        m.box(sign*3.45, 0, 1.1, 3.1, -.18, 2.46, ashlar)
        m.box(sign*3.45, 0, 1.36, 3.52, 2.24, 2.48, lime)
    # Solid spandrels over a six-metre opening and individually keyed voussoirs.
    for i in range(22):
        a, b = i*math.pi/22, (i+1)*math.pi/22
        x1, x2 = 2.9*math.cos(a), 2.9*math.cos(b)
        m.facade(0, 3.1, [(x1, 2.46 + 2.9*math.sin(a)), (x2, 2.46 + 2.9*math.sin(b)),
                          (x2, 5.7), (x1, 5.7)], ashlar)
        m.facade(0, 3.36, [(r*math.cos(t), 2.46 + r*math.sin(t))
                           for r, t in [(2.87,a), (2.87,b), (3.34,b), (3.34,a)]], lime if i%2 else cream)
    for side in [-1, 1]:
        m.box(side*3.45, 0, 1.1, 3.1, 2.46, 5.7, ashlar)
    m.box(0, 0, 8, 3.16, 5.7, 6.65, cream)
    m.box(0, 0, 8, 3.54, 6.59, 6.86, lime)
    roof(m, 8, 3.9, 6.86, .84, tiles[0])
    for sign in [-1, 1]:
        m.box(0, sign*1.61, 4.3, .16, 5.86, 6.42, red)
        for x in sequence(-1.86, 1.86, 9):
            m.round(x, sign*1.71, .08, 6.04, 6.24, gold, n=8)
    return m


def temple():
    m = Model('Capitolium')
    m.block(0, 0, 13.6, 16, 11.96)
    m.block(0, 9.42, 9.5, 3.06, 1.78)
    for w, d, low, high, tone in [(13.6, 16, -.12, .32, base), (13, 15.6, .32, 1.28, ashlar),
                                  (13.5, 16, 1.28, 1.6, marble)]:
        m.box(0, 0, w, d, low, high, tone)
    for step in range(9):
        m.box(0, 8.16 + .32*step, 8.5, .32, -.04, (9-step)*.16, marble)
    for side in [-1, 1]:
        m.box(side*4.45, 9.42, .5, 2.88, 0, 1.62, ashlar)
        m.box(side*4.45, 9.42, .6, 3.06, 1.62, 1.78, marble)
        m.turned(side*4.45, 10.39, [(1.78,.23), (1.87,.22), (1.98,.12), (2.13,.15),
                                      (2.39,.39), (2.44,.41), (2.51,.41)], bronze)
        m.round(side*4.45, 10.39, .34, 2.51, 2.53, dark)
    m.box(0, -1.6, 9.4, 10.6, 1.6, 8, cream)
    m.box(0, 3.74, 3.95, .28, 1.6, 6.61, red)
    m.box(0, 3.9, 3.3, .14, 1.6, 6.22, dark)
    for x in [-.79, .79]:
        for y in [2.08, 4.06]:
            m.box(x, 4, 1.35, .08, y, y + 1.74, oak)
            m.box(x, 4.06, 1.12, .05, y + .12, y + 1.62, cedar)
    for side in [-1, 1]:
        for z in sequence(-6.86, 6.86, 7):
            column(m, side*5.76, z, 1.6, 8, .51, True)
    for x in sequence(-3.456, 3.456, 4):
        column(m, x, 6.86, 1.6, 8, .51, True)
    for width, depth, low, high, tone in [(12.98, 15.3, 8, 8.33, marble), (12.84, 15.15, 8.33, 8.83, red),
                                          (13.24, 15.6, 8.83, 9.03, marble)]:
        m.box(0, 0, width, depth, low, high, tone)
    for x in sequence(-6.2, 6.2, 29):
        m.box(x, 0, .19, 15.41, 8.37, 8.79, lime)
    m.facade(0, 15.43, [(-6.5, 9.03), (0, 11.47), (6.5, 9.03)], marble)
    m.facade(0, 15.5, [(-5.45, 9.2), (0, 11.23), (5.45, 9.2)], oxblood)
    for i in range(16):
        a, b = i*math.pi/8, (i+1)*math.pi/8
        m.facade(7.81, .12, [(0, 10.02), (.85*math.cos(a), 10.02 + .71*math.sin(a)),
                            (.32*math.cos(b), 10.02 + .27*math.sin(b))], gold)
    for s in [-1, 1]:
        m.facade(0, 16, [(s*6.92, 8.96), (0, 11.47), (0, 11.8), (s*6.92, 9.31)], tiles[0])
        m.facade(0, 16.18, [(s*6.94, 8.91), (0, 11.46), (0, 11.69), (s*6.94, 9.14)], marble)
        m.round(s*6.65, 7.84, .21, 9.39, 9.94, gold, .035)
    ridge_caps(m, 16.3, 11.762, along_z=True)
    return m


def portico():
    m = Model('Porticus')
    m.solids.append([0, 0, 11, 3.72, 4.71, 3.62])
    m.box(0, -1.32, 11, .34, -.06, 3.72, cream)
    m.box(0, -1.32, 11, .39, 0, 1.1, red)
    m.block(0, -1.32, 11, .39, 4)
    for x in sequence(-4.4, 4.4, 5):
        column(m, x, 1.13, 0, 3.58, .235)
        m.block(x, 1.13, .53, .53, 3.58)
    m.box(0, 1.13, 11, .65, 3.58, 3.88, lime)
    m.box(0, 0, 11, 3.06, 3.72, 3.89, oak)
    m.span(0, 11, [(-1.55, 3.89), (0, 4.6), (1.55, 3.89)], cream)
    roof(m, 10.94, 3.72, 3.82, .78, tiles[2])
    return m


def fountain():
    m = Model('Nymphaeum')
    # A lozenge border interrupts the square meander at the basin.
    m.round(0, 0, 3.32, -.02, .026, oxblood, n=64)
    m.round(0, 0, 3.24, .026, .032, dark, n=64)
    m.round(0, 0, 3.12, .032, .038, marble, n=64)
    for i in range(32):
        a = i*math.pi/16
        diamond = [(r*math.cos(t), r*math.sin(t)) for r, t in
                   [(2.55,a), (2.8,a-.084), (3.05,a), (2.8,a+.084)]]
        m.bridge(*[[(x,z,y) for x,z in diamond] for y in [.038, .043]], oxblood if i%4 == 0 else dark)
    # A stepped footprint follows the round basin into its four corners.
    for width, depth in [(4.88, 1.6), (4.28, 2.8), (3.56, 3.56), (2.8, 4.28), (1.6, 4.88)]:
        m.block(0, 0, width, depth, .69)
    m.block(0, 0, 1.5, 1.5, 2.7)
    m.round(0, 0, 2.47, -.04, .21, ashlar, n=32)
    m.round(0, 0, 2.33, .21, .52, bronze, n=32)
    m.round(0, 0, 2.1, .52, .58, basin(.39), n=32)
    for i in range(32):
        a, b = i*math.pi/16, (i+1)*math.pi/16
        rim = [(r*math.cos(t), r*math.sin(t)) for r, t in [(2.07,a), (2.07,b), (2.38,b), (2.38,a)]]
        m.bridge(*[[(x,z,y) for x,z in rim] for y in [.52, .69]], marble if i%2 else lime)
    m.turned(0, 0, [(.58,.47), (.8,.47), (.88,.32), (1.28,.22), (1.42,.41),
                    (1.66,1.04), (1.75,1.08), (1.81,1.08)], marble, 24)
    m.round(0, 0, .96, 1.81, 1.83, basin(.18), n=24)
    m.turned(0, 0, [(1.83,.24), (2.09,.14), (2.22,.26), (2.45,.19), (2.7,.035)], bronze)
    for i in range(8):
        angle = i*math.pi/4
        m.round(math.cos(angle)*1.08, math.sin(angle)*1.08, .028, .58, 1.78, ('8bc4bd', WATER), n=6)
    return m


def baths():
    m = Model('Thermae')
    m.block(0, 0, 22.36, 9.5, 6)
    m.solids.append([0, 0, 22.22, 8.5, 8.4, 6])
    m.solids.append([0, 0, 22.22, 6, 9.82, 8.4])
    m.box(0, 0, 22, 8.8, -.08, 6, ashlar)
    for y, h, tone in [(0, .6, base), (1.3, .26, red), (4.68, .24, red), (5.77, .28, marble)]:
        m.box(0, 0, 22.36, 9.04, y, y + h, tone)
    for s in [-1, 1]:
        for x in [-9, -6, -3, 3, 6, 9]:
            window(m, x, s*4.4, 2.98, s, 1.6)
            m.box(x + 1.41, s*4.4, .37, .7, 0, 5.76, lime)
    doorway(m, 0, 4.4, 2.4)
    for i in range(20):
        a, b = math.pi*i/20, math.pi*(i+1)/20
        m.span(0, 21.98, [(0, 6), (4.4*math.cos(a), 6 + 3.5*math.sin(a)),
                           (4.4*math.cos(b), 6 + 3.5*math.sin(b))], cream)
        segment = [(r*math.cos(t), 6 + r*.8*math.sin(t))
                   for r,t in [(4.39,a), (4.39,b), (4.57,b), (4.57,a)]]
        m.span(0, 22.22, segment, ('867363', STONE))
        for u in sequence(-11, 11, 7):
            m.span(u, .22, [(z*1.045, 6 + (h-6)*1.045) for z,h in segment], ridge)
    for s in [-1, 1]:
        for i in range(16):
            a, b = i*math.pi/16, (i+1)*math.pi/16
            m.span(11*s, .084, [(0, 6.24), (3.5*math.cos(a), 6.24 + 2.52*math.sin(a)),
                                (3.5*math.cos(b), 6.24 + 2.52*math.sin(b))], dark if i%2 else bronze)
    return m


def bath_pool():
    m = Model('Natatio')
    m.block(0, 0, 12.5, 5.5, .44)
    m.box(0, 0, 12.5, 5.5, -.01, .32, ashlar)
    m.box(0, 0, 11.92, 4.92, .32, .36, basin(.92))
    for s in [-1, 1]:
        m.box(0, s*2.6, 12.5, .3, .32, .47, marble)
        m.box(s*6.1, 0, .3, 4.9, .32, .47, marble)
    return m


def produce(m):
    for x, tint in zip([-1.14, 0, 1.14], ['b33721', 'ebb33c', '879537']):
        m.box(x, .65, 1.06, .75, 1.02, 1.1, cedar)
        for side in [-1, 1]:
            m.box(x, .65 + side*.35, 1.06, .05, 1.1, 1.19, oak)
            m.box(x + side*.51, .65, .04, .65, 1.1, 1.19, oak)
        # A loose second layer breaks the straight rows of each fruit crate.
        for i in range(5):
            for j in range(3):
                u = x + (i-2)*.19
                v = .45 + j*.20
                radius = rng.uniform(.079, .096)
                lift = rng.uniform(.16, .205)
                m.round(u, v, radius, 1.1, 1.1 + lift, (tint, PLASTER), .061, n=8)
                if i < 4 and j < 2:
                    m.round(u+.092, v+.10, .092, 1.24, 1.37, (tint, PLASTER), .05, n=8)


def pottery(m, glazed):
    clay = [('ba5a30', PLASTER), ('85432a', PLASTER), ('d07a48', PLASTER)]
    for i, x in enumerate(sequence(-1.39, 1.39, 5)):
        hue = bronze if glazed and i%2 else clay[i%3]
        size = [1, .76, 1.17, .82, .98][i]
        m.turned(x, .49, [(1.02 + y*size, r*size) for y, r in [
            (0,.11), (.08,.13), (.27,.21), (.38,.20), (.48,.09),
            (.62,.088), (.64,.116), (.68,.116)]], hue, 12)
        m.round(x, .49, .09*size, 1.02 + .68*size, 1.02 + .69*size, shadow)
        for y in [.276, .337]:
            m.round(x, .49, .212*size, 1.02 + y*size, 1.02 + (y+.026)*size,
                    ocher if glazed else dark)
        for side in [-1, 1]:
            handle = [(.08,.55), (.19,.61), (.25,.57), (.26,.48), (.19,.36),
                      (.165,.39), (.22,.49), (.21,.55), (.18,.56), (.08,.51)]
            m.facade(.49, .052*size, [(x + side*u*size, 1.02 + y*size) for u, y in handle], hue)
    for i, x in enumerate(sequence(-1.18, 1.18, 4)):
        for layer in range(1 + i%3):
            y = 1.02 + layer*.057
            m.round(x, .883, .10, y, y+.125, bronze if glazed else cream, .174)
            m.round(x, .883, .174, y+.125, y+.148, gold if glazed else oxblood)
            m.round(x, .883, .139, y+.148, y+.152, cedar)


def textiles(m):
    for i, tone in enumerate([linen, fabric[1], fabric[3], fabric[2], linen, fabric[0]]):
        x = (i - 2.5)*.548
        for layer in range(2 + i%3):
            y = 1.024 + layer*.116
            m.span(x, .51, [(.29,y), (.99,y), (1.045,y+.04), (1.045,y+.08),
                            (.99,y+.116), (.29,y+.116)], tone)
            for side in [-1, 1]:
                m.box(x + side*.182, 1.046, .034, .01, y+.026, y+.094, gold)
        for v in [.39, .66, .93]:
            m.round(x, v, .094, y+.116, y+.38, tone)
            m.round(x, v, .096, y+.27, y+.302, ocher)
            m.round(x, v, .045, y+.38, y+.384, cedar)


def stall(index):
    m = Model('Taberna' + str(index))
    m.block(0, 0, 3.84, 2.28, 2.8)
    for a, b in CORNERS:
        m.box(a*1.81, b*1.04, .12, .12, -.04, 2.84 - b*.24, oak)
        for y in [1.09, 2.42 - b*.24]:
            m.round(a*1.81, b*1.04, .088, y, y+.083, ocher)
    m.box(0, .64, 3.52, .76, .08, .97, cedar)
    m.box(0, .64, 3.64, .86, .94, 1.02, oak)
    for u in sequence(-1.6, 1.6, 11):
        m.box(u, 1.03, .267, .05, .14, .92, oak)
    # A dyed runner folded over the counter, hemmed with a diamond band.
    centre = .84 if index < 2 else -.84
    m.box(centre, 1.09, .79, .038, .38, 1.02, linen)
    for y in [.414, .7]:
        m.box(centre, 1.11, .79, .016, y, y + .031, fabric[index])
    for i in range(-2, 3):
        x = centre + .15*i
        m.facade(1.11, .016, [(x-.068,.57), (x,.47), (x+.068,.57), (x,.67)], fabric[index])
    for v, h in [(-1.04, 3.00), (1.04, 2.53)]:
        m.box(0, v, 4.24, .086, h-.07, h+.055, cedar)
    for i in range(9):
        u = .46*(i-4)
        tone = fabric[index] if i%2 == 0 else linen
        cloth = [(v, 2.68 - .22*v + .102*v*v) for v in sequence(-1.27, 1.28, 9)]
        m.span(u, .46, cloth + [(v, y+.044) for v, y in reversed(cloth)], tone)
        for v, y in [cloth[0], cloth[-1]]:
            hem = [(u + .226*math.cos(a), y - .09 - .163*math.sin(a)) for a in sequence(0, math.pi, 9)]
            m.facade(v, .04, [(u+.23,y+.02), *hem, (u-.23,y+.02)], tone)
    if index == 0:
        produce(m)
    elif index == 2:
        textiles(m)
    else:
        pottery(m, glazed=index == 1)
    return m


def dolia():
    m = Model('Dolia')
    m.block(0, 0, 1.94, 1.04, 1.25)
    for x, size in [(-.55, 1), (.42, .78)]:
        m.turned(x, 0, [(y*size, r*size) for y, r in [
            (0,.24), (.19,.34), (.69,.48), (.82,.46), (1.02,.28), (1.04,.23),
            (1.18,.23), (1.2,.28), (1.26,.28)]], ('b05934', PLASTER))
        m.round(x, 0, .219*size, 1.26*size, 1.268*size, dark)
        m.round(x, 0, .483*size, .64*size, .71*size, oxblood)
    return m


def garden():
    m = Model('Hortus')
    m.block(0, 0, 2.6, 2.6, .45)
    m.box(0, 0, 2.6, 2.6, 0, .34, ashlar)
    m.box(0, 0, 2.28, 2.28, .34, .39, ('574832', PLASTER))
    for s in [-1, 1]:
        m.box(0, s*1.22, 2.68, .24, .34, .49, lime)
        m.box(s*1.22, 0, .24, 2.2, .34, .49, lime)
    # Keep the trunk socket clear for the tree supplied by the game.
    flowers = random.Random(74)
    for i in range(24):
        angle = math.tau*i/24
        radius = flowers.uniform(.76, .93)/max(abs(math.cos(angle)), abs(math.sin(angle)))
        x, z = radius*math.cos(angle), radius*math.sin(angle)
        height = flowers.uniform(.61, .82)
        for j in range(8):
            a = j*math.pi/4 + angle
            dx, dz = math.cos(a), math.sin(a)
            reach = flowers.uniform(.14, .32)
            tip = height - reach*.45
            leaf = [(x, z, .385), (x+.12*dx-.076*dz, z+.12*dz+.076*dx, tip),
                    (x+reach*dx, z+reach*dz, tip+.05),
                    (x+.12*dx+.076*dz, z+.12*dz-.076*dx, tip)]
            m.bridge(leaf, [(u,v,h+.021) for u,v,h in leaf],
                     (flowers.choice(['45602c','728333','42572b','788f4a']), PLASTER))
        m.round(x, z, .021, .39, height, ('556438', PLASTER), n=6)
        bloom = [fabric[0], marble, ocher][(i//3)%3]
        for j in range(5):
            a = j*math.tau/5
            m.round(x+.052*math.cos(a), z+.052*math.sin(a), .023, height-.022, height+.045, bloom, .05, n=5)
        m.round(x, z, .036, height-.02, height+.06, gold, n=6)
    return m


def paving(name, width, depth, colour):
    m = Model(name)
    m.box(0, 0, width, depth, -.14, .006, (colour, MOSAIC if name == 'Forum' else PAVING))
    return m


def build(folder):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    print('Preflight', bl_shape.preflight())
    folder.mkdir(exist_ok=True, parents=True)
    models = [curtain(), gate(), tower(), temple(), portico(), baths(), bath_pool(), fountain(), dolia(), garden(),
              paving('Street', 140, 120, 'b8a48a'), paving('Forum', 58, 17, 'e4d4b7')]
    models.extend(stall(i) for i in range(4))
    for i, band in enumerate([red, ocher, bronze, oxblood, red, base]):
        models.append(house('Domus' + str(i), 7.58, 5.9, 2 if i%3 == 0 else 1,
                            band, tiles[i%4], i == 3))
    models.append(house('Wing', 6.34, 5.75, 1, red, tiles[2]))
    models.append(house('Insula', 11.6, 6.26, 2, ocher, tiles[1], True))
    meshes = {m.name: m.build() for m in models}
    placements, trees = [], []

    def place(name, x, z, turns=0):
        placements.append([name, x, z, turns])

    def tree(x, z, kind='cypress'):
        place('Hortus', x, z)
        trees.append([kind, x, z, round(rng.uniform(.56, .77), 2)])

    place('Street', 0, 0)
    place('Forum', 0, 0)
    for a, b in CORNERS:
        place('Tower', a*70, b*60)
        place('Tower', a*6, b*60)
        place('Tower', a*70, b*6)
        for i in range(6):
            place('Curtain', a*(13+i*10), b*60)
        for i in range(5):
            place('Curtain', a*70, b*(13+i*10), 1)
    for s in [-1, 1]:
        place('Porta', 0, s*60)
        place('Porta', s*70, 0, 1)
    # The stepped podium faces the decumanus. Leave the central cross open.
    place('Capitolium', -16, -15)
    for x in [-27, -5]:
        place('Porticus', x, -16, 1 if x == -27 else 3)
        tree(x, -7)
    place('Nymphaeum', 12, -5.8)
    for x in [9.8, 21.2]:
        place('Porticus', x, -11.5)
        place('Insula', x + (1 if x > 20 else -1), -20)
    place('Thermae', 51, -20)
    place('Natatio', 51, -9.5)
    for x in [41, 61]:
        place('Porticus', x, -9, 1 if x == 41 else 3)
    for x in [9.8, 21.2]:
        place('Porticus', x, 9, 2)
        place('Insula', x + (1 if x > 20 else -1), 19, 2)
    for x in [-26, -20, -14, -8]:
        for j, z in enumerate([7, 14, 21]):
            place('Taberna' + str((j + x//6) % 4), x, z, 2 if j == 0 else 0)
    for z in [7, 14, 21]:
        place('Dolia', -30, z, 1)
    for x in [-28, -5, 6, 26]:
        tree(x, 24)
    # Courtyard blocks. Small trades occupy the missing wings on busier streets.
    for x in [-51, -17, 17, 51]:
        for z in [-43, -15, 15, 43]:
            if abs(z) == 15 and (abs(x) == 17 or (x == 51 and z < 0)):
                continue
            for s in [-1, 1]:
                for offset in [-8.6, 0, 8.6]:
                    if offset == 0 and s*z < 0:
                        continue
                    place('Domus' + str(rng.randrange(6)), round(x + offset, 2), z + s*7.1, 0 if s == 1 else 2)
                if rng.random() < .72:
                    place('Wing', x + s*9.4, z, 3 if s == 1 else 1)
                else:
                    place('Taberna' + str(rng.randrange(4)), x + s*10, z, 1 if s == 1 else 3)
            place('Dolia', x + 2.86, z + (8 if z < 0 else -8), 1)
            tree(x-3, z, 'olive')
            tree(x+3.5, z+1)
    plan = {'placements': placements, 'trees': trees, 'solids': {m.name: m.solids for m in models}}
    (folder / 'goldacre.json').write_text(json.dumps(plan, separators=(',', ':')) + '\n')
    # Export a library of local meshes. The scene and runtime share these instances.
    prototypes = []
    for name, mesh in meshes.items():
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        prototypes.append(obj)
    print('Library', len(meshes), 'meshes', len(placements), 'instances', 'Preflight', bl_shape.preflight())
    bpy.ops.export_scene.gltf(filepath=str(folder / 'goldacre.glb'), export_format='GLB',
                              export_materials='NONE', export_vertex_color='ACTIVE', export_animations=False)
    for obj in prototypes:
        bpy.data.objects.remove(obj, do_unlink=True)
    mat = bpy.data.materials.new('Goldacre')
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    tint = nodes.new('ShaderNodeVertexColor')
    tint.layer_name = 'Col'
    mat.node_tree.links.new(tint.outputs[0], nodes.get('Principled BSDF').inputs['Base Color'])
    for mesh in meshes.values():
        mesh.materials.append(mat)
    for name, x, z, turns in placements:
        obj = bpy.data.objects.new(name, meshes[name])
        obj.location = (x, -z, .006 if name == 'Forum' else 0)
        obj.rotation_euler.z = turns*math.pi/2
        bpy.context.collection.objects.link(obj)
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / 'Goldacre.blend'), compress=True)


if __name__ == '__main__':
    build(Path(sys.argv[1]).resolve())
