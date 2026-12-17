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
PLASTER, STONE, TILE, TIMBER, PAVING, WATER, CLOTH, MOSAIC = range(1, 9)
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
pool = ('469799', WATER)
linen = ('fee5b2', CLOTH)
fabric = [('bf452c', CLOTH), ('39817f', CLOTH), ('e4a03f', CLOTH), ('954332', CLOTH)]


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
        for face, (tone, finish) in zip(mesh.polygons, self.finishes):
            colour = (*linear(tone), 1)
            for index in face.loop_indices:
                colours.data[index].color = colour
                uv.data[index].uv = (finish, 0)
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
        m.round(x, z, r, low + r, high - r, marble, r*.84, 20)
    m.round(x, z, r, high - r, high - r*.82, gold if fancy else lime)
    m.round(x, z, r*.95, high - r*.82, high - r*.29, marble, r*1.35)
    m.box(x, z, r*2.85, r*2.85, high - r*.29, high, marble)


def roof(m, width, depth, eave, rise, tile, x=0, z=0):
    half = depth/2
    for side in [-1, 1]:
        edge = z + side * half
        m.span(x, width, [(edge, eave), (z, eave + rise), (z, eave + rise + .16),
                          (edge, eave + .16)], tile)
        m.box(x, edge, width + .05, .12, eave - .09, eave + .015, cedar)
        # Half-round imbrices continue over the lip of the eaves.
        for u in sequence(x - width/2 + .1, x + width/2 - .1, round(width/.33)):
            m.box(u, edge, .092, .17, eave + .015, eave + .18, ridge)
    m.span(x, width + .16, [(z - .17, eave + rise + .09), (z, eave + rise + .32),
                            (z + .17, eave + rise + .09)], ridge)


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
    m.box(0, 0, .27, 16.3, 11.71, 11.96, ridge)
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
    # A stepped footprint follows the round basin into its four corners.
    for width, depth in [(4.88, 1.6), (4.28, 2.8), (3.56, 3.56), (2.8, 4.28), (1.6, 4.88)]:
        m.block(0, 0, width, depth, .69)
    m.block(0, 0, 1.5, 1.5, 2.7)
    m.round(0, 0, 2.47, -.04, .21, ashlar, n=32)
    m.round(0, 0, 2.33, .21, .52, bronze, n=32)
    m.round(0, 0, 2.1, .52, .58, pool, n=32)
    for i in range(32):
        a, b = i*math.pi/16, (i+1)*math.pi/16
        rim = [(r*math.cos(t), r*math.sin(t)) for r, t in [(2.07,a), (2.07,b), (2.38,b), (2.38,a)]]
        m.bridge(*[[(x,z,y) for x,z in rim] for y in [.52, .69]], marble if i%2 else lime)
    m.turned(0, 0, [(.58,.47), (.8,.47), (.88,.32), (1.28,.22), (1.42,.41),
                    (1.66,1.04), (1.75,1.08), (1.81,1.08)], marble, 24)
    m.round(0, 0, .96, 1.81, 1.83, pool, n=24)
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
    m.box(0, 0, 11.92, 4.92, .32, .36, pool)
    for s in [-1, 1]:
        m.box(0, s*2.6, 12.5, .3, .32, .47, marble)
        m.box(s*6.1, 0, .3, 4.9, .32, .47, marble)
    return m


def stall(index):
    m = Model('Taberna' + str(index))
    m.block(0, 0, 3.84, 2.28, 2.8)
    for a, b in CORNERS:
        m.box(a*1.81, b*1.04, .12, .12, -.04, 2.84 - b*.24, oak)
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
    for i in range(9):
        u = .46*(i-4)
        tone = fabric[index] if i%2 == 0 else linen
        m.span(u, .46, [(-1.27, 3.12), (0, 2.68), (1.28, 2.56),
                        (1.28, 2.61), (0, 2.73), (-1.27, 3.17)], tone)
        m.facade(1.28, .04, [(u-.23, 2.59), (u-.21, 2.37), (u, 2.29),
                            (u+.21, 2.37), (u+.23, 2.59)], tone)
    if index%2:
        for i in range(6):
            x = i*.54-1.35
            m.turned(x, .65, [(1.02,.12), (1.19,.19), (1.36,.17), (1.43,.07),
                     (1.55,.077), (1.59,.1)], tiles[(i+index)%4] if i%2 else bronze, 12)
            m.round(x, .65, .076, 1.59, 1.594, dark)
            m.round(x, .65, .187, 1.24, 1.272, ocher, .183)
    else:
        for u, tint in zip([-1.14, 0, 1.14], ['b74326', 'c59930', '8c9d43']):
            m.box(u, .65, 1.05, .74, 1.02, 1.14, ocher)
            for i in range(5):
                for j in range(3):
                    m.round(u + (i-2)*.184, .46+j*.185, .09, 1.14, rng.uniform(1.23, 1.31),
                            (tint, PLASTER), .042, n=7)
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
