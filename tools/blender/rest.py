"""Ground transfer for the shared rig. Metres, Z up, looking down -Y.

The right knee takes weight first, then the right palm, hip and forearm.
On the way up, press off the elbow before driving over the flat left foot.
"""
import math

from mathutils import Quaternion, Vector

from figure import BONES

DOWN = 210
UP = 180
BREATH = 240


def sample(keys, frame):
    """Cubic curves with flat tangents at reversals and during planted holds."""
    def slope(index, column):
        if index == 0 or index == len(keys) - 1:
            return 0
        a, b, c = keys[index - 1:index + 2]
        left = (b[column] - a[column]) / (b[0] - a[0])
        right = (c[column] - b[column]) / (c[0] - b[0])
        return 2 * left * right / (left + right) if left * right > 0 else 0

    for i, (a, b) in enumerate(zip(keys, keys[1:])):
        if frame <= b[0]:
            span = b[0] - a[0]
            t = (frame - a[0]) / span
            smooth = t * t * (3 - 2 * t)
            return tuple(a[k] + (b[k] - a[k]) * smooth
                         + span * t * (1 - t) * ((1 - t) * slope(i, k) - t * slope(i + 1, k))
                         for k in range(1, len(a)))
    return keys[-1][1:]


def rotate(axis, degrees):
    if isinstance(axis, str):
        axis = {'X': (1, 0, 0), 'Y': (0, 1, 0), 'Z': (0, 0, 1)}[axis]
    return Quaternion(axis, math.radians(degrees))


def pivot(name):
    return Vector(BONES[name][1])


def reach(pose, chain, parent, start, target, pole, basis, floor):
    """Solve a knee or elbow with fixed bone lengths, in the plane of the pole."""
    first, second, end = chain
    upper = pivot(second) - pivot(first)
    lower = pivot(end) - pivot(second)
    axis = target - start
    distance = min(axis.length, upper.length + lower.length - 0.0001)
    axis.normalize()
    along = (upper.length_squared - lower.length_squared + distance**2) / (2 * distance)
    across = (pole - axis * pole.dot(axis)).normalized()
    radius = math.sqrt(max(0, upper.length_squared - along**2))
    centre = start + axis * along
    if centre.z + across.z * radius < floor:
        # Intersect the joint's circle of reach with the support plane.
        horizontal = Vector((-axis.y, axis.x, 0)).normalized()
        up = axis.cross(horizontal)
        height = min(1, max(-1, (floor - centre.z) / (radius * up.z)))
        lateral = math.copysign(math.sqrt(1 - height**2), across.dot(horizontal))
        across = up * height + horizontal * lateral
    joint = axis * along + across * radius
    top = (basis @ upper).rotation_difference(joint) @ basis
    bottom = (basis @ lower).rotation_difference(axis * distance - joint) @ basis
    pose[first] = parent.inverted() @ top
    pose[second] = top.inverted() @ bottom
    return bottom


# Frame, pelvis XYZ, pelvis roll, ribcage roll and forward lean.
BODY = [
    (0, 0, .012, .95, 0, 0, 0),
    (18, .065, .025, .903, 2, 3, 12),
    (40, .035, .16, .741, 0, 1, 22),
    (66, 0, .231, .526, 0, -5, 24),
    (86, -.056, .214, .505, -4, -17, 36),
    (106, -.089, .149, .434, -9, -34, 47),
    (124, -.148, .119, .302, -27, -47, 28),
    (146, -.16, .075, .182, -63, -57, 14),
    (170, -.117, .042, .178, -85, -68, 6),
    (192, -.076, .025, .174, -90, -81, 2),
    (210, -.071, .025, .174, -90, -84, 1),
]

# The back foot rolls onto the toes, then both insteps fold back.
# Frame, ankle XYZ, angle of the sole, bend at the toe.
ANKLES = {
    'R': [
        (0, -.105, .019, .085, 0, 0),
        (15, -.105, .019, .085, 0, 0),
        (27, -.122, .25, .195, 43, 18),
        (42, -.129, .55, .242, 67, 45),
        (66, -.125, .514, .207, 86, 58),
        (83, -.108, .504, .198, 97, 57),
        (106, -.081, .32, .127, 133, 11),
        (124, -.015, .197, .098, 141, 0),
        (146, .187, .269, .086, 110, 0),
        (170, .512, .128, .067, 48, 0),
        (210, .706, .055, .056, 19, 0),
    ],
    'L': [
        (0, .105, .019, .085, 0, 0),
        (75, .105, .019, .085, 0, 0),
        (87, .157, .131, .205, 56, 33),
        (101, .189, .384, .216, 96, 40),
        (116, .217, .30, .116, 136, 4),
        (132, .263, .224, .124, 138, 0),
        (150, .357, .208, .202, 87, 0),
        (177, .555, .034, .204, 40, 0),
        (210, .609, -.061, .172, 14, 0),
    ],
}

# The free hand finds the leading thigh while the trailing arm hangs back.
# Only the right palm takes the body's weight. As the hip settles the elbow
# comes forward and the hand folds back under the cheek.
HANDS = {
    'R': [
        (0, -.282, -.082, .926), (20, -.189, -.061, .871), (46, -.27, .062, .665),
        (69, -.32, .067, .471), (88, -.53, -.038, .436), (108, -.722, -.194, .312),
        (133, -.795, -.235, .029), (158, -.795, -.235, .029),
        (184, -.812, -.186, .063), (210, -.801, -.112, .083),
    ],
    'L': [
        (0, .282, -.082, .926), (19, .342, -.19, .904), (40, .213, -.225, .758),
        (65, .133, -.215, .592), (76, .119, -.213, .583), (92, .129, -.23, .556),
        (115, .042, -.222, .53), (141, -.17, -.163, .413),
        (171, -.392, -.196, .249), (210, -.465, -.21, .168),
    ],
}


def transfer(frame, breath=0, push=0, female=False):
    x, y, z, roll, side, lean = sample(BODY, frame)
    root = Vector((x, y, z))
    pelvis = rotate('Y', roll)
    # While the left foot comes back, pivot over one planted knee.
    contact, = sample([(0, 0), (48, 0), (68, 1), (100, 1), (129, 0)], frame)
    knee = Vector((-.12, .13, .069))
    hip_offset = pelvis @ (pivot('thigh.R') - pivot('hips'))
    thigh = (pivot('shin.R') - pivot('thigh.R')).length
    seated = knee + (root + hip_offset - knee).normalized() * thigh
    root = root.lerp(seated - hip_offset, contact)
    chest = rotate('X', lean + push) @ rotate('Y', side + breath)
    # Roll slightly onto the back to share the load between shoulder and ribs.
    turn, = sample([(0, 0), (130, 0), (175, 11), (210, 16)], frame)
    chest @= rotate('Z', turn)
    spine = pelvis.slerp(chest, 0.54)
    neck_roll, nod = sample([(0, 0, 0), (75, 0, 6), (136, 19, 3), (172, -4, 0), (210, -41, 6)], frame)
    # Keep the free arm closer to the narrower shoulder and draw up the top
    # leg slightly once the knee and palm have taken the weight.
    curl, = sample([(0, 0), (135, 0), (195, 1)], frame) if female else (0,)
    # Bend at the neck, then level the head as the cheek meets the hand.
    head_roll = neck_roll * 0.42 + turn * 1.85
    pose = {'offset': root - pivot('hips'), 'hips': pelvis, 'spine': pelvis.inverted() @ spine,
            'chest': spine.inverted() @ chest, 'neck': rotate('Y', neck_roll * 0.58),
            'head': rotate('Y', head_roll) @ rotate('X', nod)}
    ribs = root + pelvis @ (pivot('spine') - pivot('hips')) + spine @ (pivot('chest') - pivot('spine'))
    # The rig has one collar per side. Combine shoulder blade glide and
    # clavicle elevation there, then solve the arm from the moved socket.
    glide, lift = sample([(0, 0, 0), (65, 0, 0), (110, 14, 6), (139, 12, 1),
                          (175, 23, 9), (DOWN, 30, 15)], frame)
    for limb, sign in [('R', -1), ('L', 1)]:
        leg = [name + '.' + limb for name in ('thigh', 'shin', 'foot')]
        hip = root + pelvis @ (pivot(leg[0]) - pivot('hips'))
        ax, ay, az, pitch, toes = sample(ANKLES[limb], frame)
        ankle = Vector((ax, ay, az))
        if limb == 'L':
            ankle.x -= 0.055 * curl
            ankle.y -= 0.023 * curl
        pole = Vector((0, -1, 0))
        if limb == 'R':
            radius = (pivot(leg[2]) - pivot(leg[1])).length
            planted = knee + (ankle - knee).normalized() * radius
            ankle = ankle.lerp(planted, contact)
            pole = pole.lerp((knee - hip).normalized(), contact)
        shin = reach(pose, leg, pelvis, hip, ankle, pole, pelvis, 0.055)
        pose[leg[2]] = shin.inverted() @ pelvis @ rotate('X', pitch)
        pose['toe.' + limb] = rotate('X', -toes)

        arm = [name + '.' + limb for name in ('upperarm', 'forearm', 'hand')]
        collar = 'shoulder.' + limb
        pose[collar] = rotate('Z', -sign * glide)
        if limb == 'R':
            pose[collar] @= rotate('Y', lift)
        joint = ribs + chest @ (pivot(collar) - pivot('chest'))
        shoulder = joint + chest @ pose[collar] @ (pivot(arm[0]) - pivot(collar))
        target = Vector(sample(HANDS[limb], frame))
        if limb == 'R':
            # Let the fingers follow the head through the small breathing motion.
            target.z += 0.008 * breath
        elif female:
            target.x -= 0.018 + 0.012 * curl
            target.y += 0.012 * curl
        support, = sample([(0, 0), (70, 0), (111, 1), (DOWN, 1)], frame)
        pole = Vector((sign * (0.35 + support), 1, -support))
        if limb == 'R':
            fold, = sample([(0, 0), (80, 0), (128, 1)], frame)
            pole = pole.lerp(Vector((1, -0.6, -1)), fold)
        else:
            # Bring the upper elbow round the ribcage as the hand relaxes.
            fold, = sample([(0, 0), (80, 0), (115, 0.6), (145, 1)], frame)
            pole = pole.lerp(Vector((1, -0.65, 0.6)), fold)
        forearm = reach(pose, arm, chest, shoulder, target, pole, chest, 0.049)
        pose[arm[0]] = pose[collar].inverted() @ pose[arm[0]]
        twist = rotate(pivot(arm[2]) - pivot(arm[1]), sign * 62)
        pose[arm[1]] @= twist
        palm = forearm @ twist
        if limb == 'R':
            flat, aim = sample([(0, 0, 0), (95, 0, 0), (128, 1, 33), (153, 1, 72),
                                (180, 1, 110), (DOWN, 1, 184)], frame)
        else:
            flat, aim = sample([(0, 0, 0), (115, 0, 0), (151, 0.25, 52), (DOWN, 0.4, 85)], frame)
        hand = rotate('Z', -aim) @ rotate('X', -89) @ rotate('Z', -sign * 93) @ rotate('Y', sign * 40)
        pose[arm[2]] = palm.inverted() @ palm.slerp(hand, flat)
    return pose


def kneel(phase, side):
    """From frame 95 of the descent, settle on both knees and hinge to one side.

    The legs are identical for both reaches, so switching hands keeps both
    shins planted. Reverse the entry to return to the ordinary Rest sequence.
    """
    frame = min(phase, 1 - phase) * 90
    pose = transfer(95)
    plant, sit, lean = sample([(0, 0, 0, 0), (18, 1, 0, .16),
                               (32, 1, .66, .72), (42, 1, 1, 1)], frame)
    pelvis = pose['hips'].slerp(rotate('X', 12 + 37 * sit), plant)
    spine = pose['spine'].slerp(rotate('X', 9 + 6 * sit), plant)
    ribs = rotate('Y', side * 25 * lean) @ rotate('X', 31 + 44 * sit)
    chest = pose['chest'].slerp((pelvis @ spine).inverted() @ ribs, plant)
    pose.update(hips=pelvis, spine=spine, chest=chest)
    pose['neck'] = pose['neck'].slerp(rotate('X', -10 * lean), plant)
    pose['head'] = pose['head'].slerp(rotate('X', -6 * lean), plant)

    for limb, sign in [('R', -1), ('L', 1)]:
        thigh, shin, foot, toe = [part + '.' + limb for part in ('thigh', 'shin', 'foot', 'toe')]
        # The thigh swings around the knee. Keep the shin independent of the
        # pelvic tilt and uncurl the toes as the instep settles.
        knee = Vector((sign * .12, .13, .069))
        upper = pivot(shin) - pivot(thigh)
        lower = pivot(foot) - pivot(shin)
        axis = Vector((knee.x - pivot(thigh).x, -.045 - .25 * sit, 0))
        axis.z = -math.sqrt(upper.length_squared - axis.length_squared)
        top = (pelvis @ pose[thigh]).slerp(upper.rotation_difference(axis), plant)
        bottom = (top @ pose[shin]).slerp(lower.rotation_difference(Vector((sign * .03, .4, .054))), plant)
        sole = (bottom @ pose[foot]).slerp(rotate('X', 126), plant)
        pose[thigh] = pelvis.inverted() @ top
        pose[shin] = top.inverted() @ bottom
        pose[foot] = bottom.inverted() @ sole
        pose[toe] = pose[toe].slerp(Quaternion(), plant)
        if limb == 'R':
            root = knee - top @ upper - pelvis @ (pivot(thigh) - pivot('hips'))
            pose['offset'] = root - pivot('hips')

        collar = 'shoulder.' + limb
        glide = 24 if side == sign else 4
        pose[collar] = pose[collar].slerp(rotate('Z', -sign * glide) @ rotate('Y', -sign * 10), lean)
        # Let the free hand hang beside the thigh while the other reaches.
        arm = [part + '.' + limb for part in ('upperarm', 'forearm', 'hand')]
        socket = Vector((sign * .20, -.03, .55))
        wrist = Vector((sign * .34, -.04, .23))
        relaxed = {}
        forearm = reach(relaxed, arm, ribs @ pose[collar], socket, wrist, Vector((sign, 1, 0)), Quaternion(), .05)
        relaxed[arm[2]] = forearm.inverted() @ rotate('Z', -sign * 48)
        for bone in arm:
            pose[bone] = pose[bone].slerp(relaxed[bone], lean)
    return pose


def rise(phase, female=False):
    frame, lean = sample([(0, DOWN, 0), (30, 164, 6), (61, 134, 4), (96, 95, 2),
                          (118, 68, 7), (149, 35, 6), (180, 0, 0)], phase * UP)
    return transfer(frame, push=lean, female=female)


def sleep(phase, female=False):
    return transfer(DOWN, breath=0.45 * (1 - math.cos(math.tau * phase)) / 2, female=female)
