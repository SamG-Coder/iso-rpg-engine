"""The shape of the figure as a distance field, from measured cross-sections.

Every function takes points as an N x 3 array and answers how far outside the surface they are.
The body is the field itself. Clothes are the same field, grown by the thickness of the cloth, so
they fit whatever body these numbers describe. Only the left side is described, x is mirrored.
"""
import bpy
import numpy as np
from bl_shape import make_mesh
from bl_shape.implicit import surface_nets

from figure import ALONG_HAND, ELBOW, KNUCKLES, SHOULDER, THUMBWARD, WRIST

# Height, middle (x, y), half width, reach to the front and to the back. Metres.
TORSO = [
    (0.80, 0, 0.005, 0.120, 0.080, 0.085), (0.86, 0, 0.005, 0.163, 0.093, 0.108), (0.91, 0, 0.005, 0.172, 0.100, 0.114),
    (0.96, 0, 0.005, 0.167, 0.104, 0.106), (1.02, 0, 0.005, 0.155, 0.105, 0.088), (1.09, 0, 0.005, 0.146, 0.105, 0.076),
    (1.15, 0, 0.005, 0.146, 0.107, 0.078), (1.22, 0, 0.007, 0.155, 0.113, 0.088), (1.29, 0, 0.010, 0.166, 0.121, 0.099),
    (1.36, 0, 0.013, 0.172, 0.122, 0.104), (1.415, 0, 0.016, 0.166, 0.106, 0.098), (1.455, 0, 0.018, 0.130, 0.083, 0.080),
    (1.485, 0, 0.011, 0.078, 0.064, 0.064), (1.51, 0, 0.004, 0.0585, 0.058, 0.060), (1.53, 0, 0.001, 0.0520, 0.056, 0.0575),
    (1.60, 0, 0.001, 0.0515, 0.056, 0.0570),  # from here on as wide as the neck of the head study
]
LEG = [
    (0.06, 0.106, 0.018, 0.035, 0.040, 0.040), (0.10, 0.105, 0.018, 0.0345, 0.037, 0.039), (0.15, 0.104, 0.016, 0.036, 0.036, 0.040),
    (0.23, 0.103, 0.012, 0.045, 0.040, 0.050), (0.31, 0.102, 0.008, 0.056, 0.045, 0.064), (0.37, 0.101, 0.006, 0.058, 0.046, 0.065),
    (0.43, 0.099, 0.002, 0.053, 0.048, 0.054), (0.49, 0.098, 0.000, 0.055, 0.057, 0.048), (0.55, 0.097, 0.001, 0.059, 0.062, 0.054),
    (0.64, 0.095, 0.003, 0.069, 0.073, 0.066), (0.74, 0.092, 0.004, 0.079, 0.083, 0.078), (0.83, 0.090, 0.005, 0.085, 0.088, 0.087),
    (0.91, 0.086, 0.006, 0.080, 0.084, 0.084), (0.99, 0.080, 0.006, 0.050, 0.055, 0.055),
]
# Distance from the shoulder joint along the arm, and the radius there.
ARM = [(0.0, 0.020), (0.05, 0.0475), (0.11, 0.0515), (0.18, 0.0495), (0.25, 0.0425), (0.29, 0.0395), (0.335, 0.0445),
       (0.40, 0.0415), (0.47, 0.0325), (0.53, 0.0265), (0.57, 0.0255)]
# Place along the foot (y), middle x, half width, height of the instep.
FOOT = [(0.066, 0.106, 0.020, 0.045), (0.045, 0.106, 0.031, 0.075), (0.01, 0.107, 0.034, 0.098), (-0.04, 0.109, 0.037, 0.080),
        (-0.085, 0.113, 0.045, 0.056), (-0.125, 0.115, 0.047, 0.039), (-0.15, 0.115, 0.043, 0.030)]


def smooth_rows(rows, count=160):
    """Catmull-Rom through a table, so that sections flow into each other."""
    rows = np.array(sorted(rows), float)
    ends = np.vstack([2 * rows[0] - rows[1], rows, 2 * rows[-1] - rows[-2]])
    t = np.linspace(0, len(rows) - 1.0001, count)
    i, f = t.astype(int), (t % 1)[:, None]
    a, b, c, d = (ends[i + k] for k in range(4))
    return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f ** 2 + (3 * b - a - 3 * c + d) * f ** 3)


def look_up(rows, at):
    return [np.interp(at, rows[:, 0], rows[:, k]) for k in range(1, rows.shape[1])]


# Height, width and depth multipliers on the original figure. The boots, wrists
# and scalp keep their original dimensions on the shared armature.
MALE = smooth_rows([
    (0.44, 1, 1), (0.56, 1, 1), (0.72, 1.015, 1.04), (0.90, 0.99, 1.01),
    (1.04, 1.03, 1.05), (1.12, 1.055, 1.05), (1.24, 1.045, 1.025), (1.36, 1.05, 1.055),
    (1.43, 1.03, 1.04), (1.50, 1.04, 1.025), (1.56, 1, 1), (1.60, 1, 1),
])
FEMALE = smooth_rows([
    (0.44, 1, 1), (0.56, 1, 1.03), (0.72, 1.07, 1.11), (0.875, 1.105, 1.14),
    (0.955, 1.065, 1.085), (1.045, 0.923, 0.965), (1.115, 0.895, 0.895),
    (1.205, 0.92, 0.93), (1.325, 0.947, 0.976), (1.43, 0.865, 0.9),
    (1.52, 0.79, 0.86), (1.575, 0.76, 0.91), (1.605, 0.84, 0.966),
    (1.64, 0.97, 1), (1.66, 1, 1),
])


def wrap_tunic(tunic, skin):
    """Drape the fitted panels over the finished body in bind space.

    Fade out at the belt, underarm gussets and glove cuffs. These need
    room to move and can be closer to the opposite panel than their own.
    """
    for vertex in tunic.data.vertices:
        p = vertex.co
        blend = min(1, (p.z - 1.03) / 0.085, (0.46 - abs(p.x)) / 0.065)
        if blend <= 0:
            continue
        hit, normal, _, distance = skin.find_nearest(p)
        if distance > 0.03 or (p - hit).dot(normal) <= 0:
            continue
        clearance = 0.009
        blend *= min(1, (0.03 - distance) / 0.012)
        vertex.co = p.lerp(hit + (p - hit).normalized() * clearance, blend)
    tunic.data.update()


def fit_mantle(cloak, skin):
    """Follow the fitted shoulder slope without moving the clasp or train."""
    shoulder_top = skin.ray_cast((0.20, 0.01, 1.60), (0, 0, -1))[0]
    drop = max(0, 1.49 - shoulder_top.z)
    for vertex in cloak.data.vertices:
        p = vertex.co
        shoulder = max(0, min(1, (p.z - 1.16) / 0.14)) * min(1, abs(p.x) / 0.22)
        p.x *= 1 - 0.17 * shoulder
        p.z -= drop * shoulder
        if p.y < -0.07:
            p.y -= 0.027 * max(0, 1 - abs(p.z - 1.33) / 0.145)
    cloak.data.update()


def fit_brows(brows, forehead):
    """Re-seat each hair card against the new brow ridge in rest space."""
    for vertex in brows.data.vertices:
        p = vertex.co
        hit, _, _, _ = forehead.ray_cast((p.x, -0.2, p.z), (0, 1, 0))
        if hit is not None:
            p.y = hit.y - 0.0008
    brows.data.update()


EYE_INSET = 0.0035
EYE_CENTRE = 0.030
EYE_WIDTH_SCALE = 1.11


def eye_offset(side):
    """Fit the socket and globe together around the original 31.5 mm centre."""
    return (EYE_CENTRE - 0.0315) + (side - 0.0315) * (EYE_WIDTH_SCALE - 1)


def soften_face(x, y, z, brows):
    """Apply the same profile to the face and the roots of its hair cards."""
    side = np.abs(x)
    front = np.clip((-y - 0.024) / 0.05, 0, 1)
    if brows:
        # Set the arch closer to the upper lid and taper the outer ends.
        arch = np.exp(-((side - 0.042) / 0.013) ** 2)
        z[:] = 1.687 + (z - 1.695) * 0.56 + 0.004 * arch
        x *= 0.96

    # Rest-space landmarks in metres on the original head. Shape the jaw
    # independently of the neck and blend into the unchanged scalp.
    def relief(width, height, radius, span):
        return np.exp(-((side - width) / radius) ** 2 - ((z - height) / span) ** 2)

    # Recess the whole socket with the globe. Keep the movement constant
    # across the opening, then feather it out across the cheek and brow.
    socket = np.clip((0.031 - np.abs(side - 0.0315)) / 0.016, 0, 1)
    socket *= np.clip((0.022 - np.abs(z - 1.672)) / 0.014, 0, 1)
    socket = front * socket ** 2 * (3 - 2 * socket)
    y += EYE_INSET * socket
    x += np.sign(x) * eye_offset(side) * socket
    jaw = relief(0.046, 1.601, 0.033, 0.035)
    cheek = relief(0.043, 1.629, 0.023, 0.025)
    ridge = relief(0.031, 1.69, 0.032, 0.011)
    nose = relief(0, 1.631, 0.018, 0.02)
    mouth = relief(0, 1.606, 0.025, 0.012)
    chin = relief(0, 1.566, 0.053, 0.034)
    x *= 1 + front * (0.072 * jaw - 0.15 * nose - 0.04 * mouth)
    y += front * (0.003 * ridge - 0.0035 * cheek - 0.002 * mouth + 0.005 * nose)
    z += front * (0.005 * chin + 0.004 * nose + 0.001 * mouth)
    # A small lift at the corners and more volume across the lip line.
    z += front * (0.004 * relief(0.024, 1.608, 0.013, 0.010) + 0.33 * (z - 1.609) * mouth)
    # Leave more room between the nose base and the lips. Move the lip
    # contours together and fade the adjustment towards the cheeks.
    lips = np.clip((1.624 - z) / 0.009, 0, 1) * np.clip((z - 1.58) / 0.019, 0, 1)
    z -= front * 0.005 * lips * np.exp(-(side / 0.038) ** 4)


def fit(item, female):
    """Shape the skin and its fitted layers in the same rest space, before skinning."""
    mesh = item.data
    points = np.empty((len(mesh.vertices), 3), np.float32)
    mesh.vertices.foreach_get('co', points.ravel())
    x, y, z = points.T
    side = np.abs(x)
    width, depth = look_up(FEMALE if female else MALE, z)
    # Fade the trunk profile out across the shoulder, before the sleeve.
    trunk = np.interp(side, [0.21, 0.32], [1, 0])
    x *= 1 + trunk * (width - 1)
    y *= 1 + trunk * (depth - 1)
    if female:
        soften_face(x, y, z, item.name == 'brows-female')
        # Slope the tops of the shoulders, tapering to zero well before the elbow.
        shoulder = np.exp(-((side - 0.215) / 0.093) ** 2 - ((z - 1.46) / 0.10) ** 2)
        z -= 0.021 * shoulder
        seat = np.exp(-((side - 0.085) / 0.082) ** 2 - ((z - 0.905) / 0.097) ** 2)
        y += np.clip(y / 0.09, 0, 1) * 0.019 * seat
    front = np.clip(-y / 0.085, 0, 1)
    height, radius, reach = (1.302, 0.077, 0.07) if female else (1.352, 0.056, 0.013)
    chest = np.exp(-((side - 0.075) / 0.076) ** 2 - ((z - height) / radius) ** 2)
    y -= front * reach * chest

    # Change arm thickness about the bone rather than moving the elbow or wrist.
    direction = np.asarray((WRIST - SHOULDER).normalized())
    relative = np.column_stack((side, y, z)) - SHOULDER
    along = relative @ direction
    radial = relative - along[:, None] * direction
    sleeve = np.interp(side, [0.18, 0.26], [0, 1]) * np.interp(z, [0.98, 1.04], [0, 1])
    taper = np.interp(along, [0, 0.12, 0.24, 0.31, 0.39, 0.50], [0, 1, 1, 0.62, 0.92, 0])
    radial[:, 0] *= np.sign(x)
    points += radial * (sleeve * taper * (-0.215 if female else 0.075))[:, None]
    if item.name in ('tunic', 'tunic-female'):
        # Allow 15 mm over the moving thighs, fading to zero under the belt.
        fall = np.clip((0.99 - z) / 0.094, 0, 1)
        ease = 0.015 * fall ** 2 * (3 - 2 * fall)
        # Keep the side pleats close where the hands pass the hips.
        ease *= np.interp(np.abs(y), [0.035, 0.09], [0, 1])
        points[:, :2] *= (1 + ease / np.maximum(np.hypot(x, y), 1e-6))[:, None]
        # The wool hangs from the hips in vertical folds. Keep slack
        # fore and aft over the moving legs, with a narrower side profile.
        fall = np.clip((0.91 - z) / 0.31, 0, 1)
        x *= 1 - 0.105 * fall
        z -= fall * (0.005 + 0.004 * np.cos(7 * np.arctan2(x, -y)))
    mesh.vertices.foreach_set('co', points.ravel())
    mesh.update()


def oval(u, v, roundness=2.2):
    """Distance to an oval of radius one whose axes are already scaled in u = (offset, radius)."""
    (a, ra), (b, rb) = u, v
    inside = ((np.abs(a) / ra) ** roundness + (np.abs(b) / rb) ** roundness + 1e-12) ** (1 / roundness)
    slope = np.hypot(a / ra ** 2, b / rb ** 2) + 1e-9
    return np.where(inside > 0.05, inside * (inside - 1) / slope * np.maximum(1, 1 / np.maximum(inside, 0.3)), -np.minimum(ra, rb))


def capped(distance, beyond):
    """Closes a tube at its ends."""
    return np.where(beyond > 0, np.hypot(np.maximum(distance, 0), beyond), distance)


def column(table, roundness=2.2):
    rows = smooth_rows(table)

    def field(p):
        z = np.clip(p[:, 2], rows[0, 0], rows[-1, 0])
        cx, cy, half, front, back = look_up(rows, z)
        y = p[:, 1] - cy
        return capped(oval((p[:, 0] - cx, half), (y, np.where(y < 0, front, back)), roundness), np.abs(p[:, 2] - z))
    return field


def along(points):
    """Nearest place on a chain of points: distance to it and how far along it lies."""
    points = [np.array(point) for point in points]

    def field(p):
        best, place, start = np.full(len(p), 9.0), np.zeros(len(p)), 0.0
        for i, (a, b) in enumerate(zip(points, points[1:])):
            length = np.linalg.norm(b - a)
            t = (p - a) @ (b - a) / length ** 2
            t = np.clip(t, 0, 1)
            distance = np.linalg.norm(p - a - t[:, None] * (b - a), axis=1)
            closer = distance < best
            best, place = np.where(closer, distance, best), np.where(closer, start + t * length, place)
            start += length
        return best, place
    return field


def limb(points, table):
    chain, rows = along(points), smooth_rows(table)

    def field(p):
        distance, place = chain(p)
        return distance - look_up(rows, place)[0]
    return field


def ball(center, radii):
    center, radii = np.array(center), np.array(radii)

    def field(p):
        q = (p - center) / radii
        size = np.linalg.norm(q, axis=1)
        return size * (size - 1) / (np.linalg.norm(q / radii, axis=1) + 1e-9)
    return field


def sweep(start, end, radius, tip=None):
    chain = along([start, end])
    length = np.linalg.norm(np.array(end) - np.array(start))

    def field(p):
        distance, place = chain(p)
        return distance - (radius + ((radius if tip is None else tip) - radius) * np.clip(place / length, 0, 1))
    return field


def union(*fields, smooth=0.01):
    """Blends shapes where they meet, over about `smooth` metres."""
    def field(p):
        total = fields[0](p)
        for other in fields[1:]:
            distance = other(p)
            h = np.clip(0.5 + 0.5 * (distance - total) / smooth, 0, 1)
            total = distance + (total - distance) * h - smooth * h * (1 - h)
        return total
    return field


def carved(field, cutter, smooth):
    """Presses a soft groove into a shape."""
    def cut(p):
        a, b = field(p), -cutter(p)
        h = np.clip(0.5 - 0.5 * (a - b) / smooth, 0, 1)
        return a + (b - a) * h + smooth * h * (1 - h)
    return cut


def grown(field, amount):
    return lambda p: field(p) - (amount(p) if callable(amount) else amount)


def foot():
    rows = smooth_rows(FOOT)
    toes = [((0.094, -0.135, 0.016), (0.097, -0.187, 0.0145), 0.0155, 0.0135), ((0.113, -0.14, 0.013), (0.116, -0.186, 0.011), 0.0115, 0.0095),
            ((0.128, -0.136, 0.0125), (0.132, -0.177, 0.0105), 0.011, 0.009), ((0.141, -0.13, 0.012), (0.146, -0.166, 0.01), 0.0105, 0.0085),
            ((0.152, -0.12, 0.0115), (0.158, -0.151, 0.0095), 0.01, 0.008)]

    def arch(p):
        y = np.clip(p[:, 1], rows[0, 0], rows[-1, 0])
        cx, half, top = look_up(rows, y)
        z = p[:, 2] - 0.02
        return capped(oval((p[:, 0] - cx, half), (z, np.where(z > 0, top - 0.02, 0.02)), 2.4), np.abs(p[:, 1] - y))
    return union(arch, union(*[sweep(*toe) for toe in toes], smooth=0.007), smooth=0.012)


def hand():
    ahead, thumbward = ALONG_HAND, THUMBWARD
    inward = KNUCKLES.__class__((-0.28, 0, -0.1))
    palm, fingers = [sweep(WRIST - ahead * 0.03, WRIST + ahead * 0.02, 0.0265, 0.027)], []
    for i, length in enumerate((0.072, 0.08, 0.075, 0.058)):
        side = thumbward * (0.033 - i * 0.0222)
        knuckle = KNUCKLES + side - ahead * (0.004 * abs(i - 1))
        bend = knuckle + (ahead + inward * 0.3).normalized() * length * 0.5
        palm.append(sweep(WRIST + side * 0.5, knuckle, 0.0185, 0.0118))
        fingers.append(union(sweep(knuckle, bend, 0.0092, 0.0084), sweep(bend, bend + (ahead + inward).normalized() * length * 0.5, 0.0084, 0.0071), smooth=0.003))
    root = WRIST + ahead * 0.028 + thumbward * 0.022
    tip = root + (ahead * 0.75 + thumbward * 0.75).normalized() * 0.048
    thumb = union(sweep(root, tip, 0.016, 0.0112), sweep(tip, tip + (ahead + thumbward * 0.25).normalized() * 0.03, 0.0108, 0.0084), smooth=0.004)
    return union(union(*palm, smooth=0.012), union(*fingers, smooth=0.0015), thumb, smooth=0.008)


def trunk():
    """Torso and neck with the muscles that give a chest, shoulders and a seat their shape."""
    whole = union(
        column(TORSO, 2.3),
        ball((0.072, -0.076, 1.358), (0.086, 0.029, 0.052)),  # chest
        ball((0.092, 0.07, 1.365), (0.066, 0.034, 0.1)),  # shoulder blade
        sweep((0.142, 0.03, 1.36), (0.108, 0.04, 1.1), 0.042, 0.024),  # side of the back, down to the waist
        sweep((0.036, 0.06, 1.3), (0.034, 0.052, 1.02), 0.03, 0.034),  # along the spine
        sweep((0.024, 0.024, 1.492), (0.178, 0.014, 1.422), 0.037, 0.030),  # trapezius, sloping to the shoulder
        sweep((0.025, -0.052, 1.448), (0.15, -0.020, 1.458), 0.008, 0.009),  # collar bone
        sweep((0.02, -0.05, 1.462), (0.04, -0.004, 1.54), 0.01, 0.009),  # neck muscle
        ball((0.078, 0.058, 0.895), (0.076, 0.053, 0.088)),  # seat
        smooth=0.045)
    spine = union(sweep((0, 0.141, 1.43), (0, 0.133, 1.28), 0.016), sweep((0, 0.133, 1.28), (0, 0.111, 1.1), 0.016), sweep((0, 0.111, 1.1), (0, 0.122, 0.99), 0.016, 0.01))
    return carved(whole, spine, 0.03)


def arm():
    shoulder = ball((0.193, 0.012, 1.395), (0.05, 0.056, 0.062))
    biceps = ball(SHOULDER.lerp(ELBOW, 0.58) + SHOULDER.__class__((0, -0.012, 0)), (0.032, 0.031, 0.07))
    return union(limb([SHOULDER, ELBOW, WRIST], ARM), shoulder, biceps, smooth=0.03)


def leg():
    knee = ball((0.098, -0.046, 0.505), (0.026, 0.018, 0.032))
    ankles = union(ball((0.137, 0.02, 0.085), (0.011, 0.013, 0.014)), ball((0.074, 0.014, 0.09), (0.011, 0.013, 0.014)))
    return union(column(LEG), knee, ankles, smooth=0.014)


def figure_field():
    upper = union(trunk(), arm(), smooth=0.045)
    lower = union(leg(), foot(), smooth=0.025)
    return union(union(upper, lower, smooth=0.035), hand(), smooth=0.008)


def solid(name, field, low, high, voxel, mirror=True):
    """Meshes a field. A mirrored shape is sampled on its left side only. Where two surfaces nearly
    touch, a coarse grid ties them together at single edges, so it refines until none are left."""
    for _ in range(10):
        points, faces = sampled(field, low, high, voxel, mirror)
        edges = np.sort(np.stack([faces, np.roll(faces, -1, axis=1)], -1).reshape(-1, 2), axis=1)
        if np.unique(edges, axis=0, return_counts=True)[1].max() == 2:
            return make_mesh(name, points, faces)
        voxel *= 0.95
    raise ValueError(f'{name} has surfaces too close together')


def sampled(field, low, high, voxel, mirror):
    low, high = np.array(low, float), np.array(high, float)
    if mirror:
        low[0] = voxel / 2
    wide = int(np.ceil((high[0] - low[0]) / voxel)) + 2
    sizes = np.ceil((high[1:] - low[1:]) / voxel).astype(int) + 1
    ys, zs = (low[1 + k] + np.arange(sizes[k]) * voxel for k in range(2))
    flat = np.stack(np.meshgrid(ys, zs, indexing='ij'), -1).reshape(-1, 2)
    slabs = [field(np.column_stack([np.full(len(flat), low[0] + i * voxel), flat])).reshape(sizes) for i in range(wide)]
    grid = np.stack(slabs[::-1] + slabs if mirror else slabs)
    for axis in range(3):  # whatever leaves the box is closed there
        for end in (0, -1):
            np.moveaxis(grid, axis, 0)[end] = np.maximum(np.moveaxis(grid, axis, 0)[end], voxel * 0.5)
    points, faces = surface_nets(grid)
    return points * voxel + np.array([(0.5 - wide) * voxel if mirror else low[0], low[1], low[2]]), np.array(faces)
