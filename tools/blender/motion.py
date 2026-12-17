"""Idle, walk, run, ground rest and swimming for the shared figure.

Both gaits solve the knees from foot contacts and a moving pelvis.
Idle uses joint angles and lowers the hips to the floor.
"""
import math

import bpy
from mathutils import Quaternion, Vector

import rest
import swim
from figure import BONES

FPS = 60
AXES = {'bend': Vector((-1, 0, 0)), 'roll': Vector((0, 1, 0)), 'turn': Vector((0, 0, 1))}
ARMS_DOWN = 31  # degrees from the A-pose
PALMS_IN = 62  # the forearm turns the palm toward the thigh

wave = lambda phase: math.cos(phase * math.tau)


def bump(phase, centre, width):
    """A smooth peak of height one that wraps around the cycle."""
    away = (phase - centre + 0.5) % 1 - 0.5
    return math.exp(-((away / width) ** 2))


def standing(phase, female=False):
    breath = wave(phase)
    pose = {'spine': {'bend': -1.0 - 0.6 * breath}, 'chest': {'bend': -1.0 - 1.2 * breath},
            'head': {'bend': 2 + 1.2 * breath, 'turn': 5 * math.sin(phase * math.tau)}, 'hips': {'turn': 4}}
    for side, sign in (('L', 1), ('R', -1)):
        pose[f'upperarm.{side}'] = {'roll': sign * (ARMS_DOWN - 2 - breath), 'bend': -2}
        pose[f'forearm.{side}'] = {'twist': sign * PALMS_IN, 'bend': 13 + breath}
        pose[f'thigh.{side}'] = {'bend': 3 * sign, 'roll': -2.5 * sign}
        pose[f'shin.{side}'] = {'bend': -4}
        pose[f'foot.{side}'] = {'bend': 3 - 3 * sign}
        if female:
            # A narrower stance with relaxed shoulders and softly bent wrists.
            pose[f'thigh.{side}']['roll'] = 1.4 * sign
            pose[f'foot.{side}']['roll'] = -1.4 * sign
            pose[f'shoulder.{side}'] = {'roll': 2 * sign}
            pose[f'upperarm.{side}'] = {'roll': sign * (ARMS_DOWN - 2 - 0.4 * breath), 'bend': -4}
            pose[f'forearm.{side}']['bend'] = 19 + breath
            pose[f'hand.{side}'] = {'bend': -7}
    if female:
        pose['spine']['roll'] = -2
        pose['chest']['roll'] = 3
        pose['head']['roll'] = -1
    return pose


STRIDE = 1.36  # metres between successive left heel strikes
HEEL_RISE = 0.30
TOE_OFF = 0.575


def ease(t):
    t = max(0, min(1, t))
    return t * t * (3 - 2 * t)


def step(p, sign):
    """Roll about the heel on landing and the ball on departure. Only advance during swing."""
    swing = max(0, (p - TOE_OFF) / (1 - TOE_OFF))
    progress = ease(swing)
    heel = 14 * (1 - ease(p / 0.11) + ease((p - 0.84) / 0.16))
    push = 56 * (ease((p - HEEL_RISE) / (0.68 - HEEL_RISE)) - ease((p - 0.68) / 0.16))
    pitch = Quaternion(AXES['bend'], math.radians(heel - push))
    # Both pivots use rest coordinates. Keep the toe pad horizontal as the heel rises.
    pivot = Vector((0, 0.075, -0.006)) if heel else Vector((0, -0.115, 0.022))
    ankle = Vector((sign * 0.075, 0.019, 0.085))
    target = pivot + pitch @ (ankle - pivot)
    # Leave a little flex in the knee as the swinging foot brakes before contact.
    target.y += STRIDE * (p - 0.235 - progress)
    clearance = 0.038 + 0.040 * bump(p, 0.68, 0.07) + 0.050 * bump(p, 0.96, 0.07)
    target.z += 0.006 + math.sin(math.pi * swing) ** 2 * clearance
    # Clear the toe as the sole uncurls, before the main swing reaches its peak.
    target.z += 0.010 * (ease((p - TOE_OFF) / 0.06) - ease((p - TOE_OFF - 0.06) / 0.11))
    toe = push * (1 - ease((p - TOE_OFF) / 0.24))
    return target, pitch, toe


def place_leg(pose, side, pelvis, offset, target, pitch, toe):
    """Two links of fixed length, with the knee pointing forward in the plane of the stride."""
    thigh, shin = f'thigh.{side}', f'shin.{side}'
    hip, knee, ankle = (Vector(BONES[name][1]) for name in (thigh, shin, f'foot.{side}'))
    upper, lower = knee - hip, ankle - knee
    root = Vector(BONES['hips'][1])
    start = root + offset + pelvis @ (hip - root)
    axis = target - start
    distance = axis.length
    axis.normalize()
    forward = Vector((0, -1, 0))
    towards = (forward - axis * forward.dot(axis)).normalized()
    along = (upper.length_squared - lower.length_squared + distance ** 2) / (2 * distance)
    joint = start + axis * along + towards * math.sqrt(max(0, upper.length_squared - along ** 2))
    thigh_turn = upper.rotation_difference(joint - start)
    shin_turn = lower.rotation_difference(target - joint)
    pose[thigh] = pelvis.inverted() @ thigh_turn
    pose[shin] = thigh_turn.inverted() @ shin_turn
    pose[f'foot.{side}'] = shin_turn.inverted() @ pitch
    pose[f'toe.{side}'] = {'bend': toe}


def walking(phase, *, female=False):
    weight = wave(phase - 0.25)
    twist = wave(phase - 0.025)
    # Load the new leg during double support, then rise over it as the trailing toes release.
    load = (TOE_OFF - 0.5) / 2
    height = -0.026 - 0.020 * wave(2 * (phase - load))
    offset = Vector((0.032 * weight, 0, height))
    pelvis = Quaternion(AXES['turn'], math.radians(-6 * twist)) @ Quaternion(AXES['roll'], math.radians(-2 * weight))
    pose = {'hips': pelvis, 'offset': offset,
            'spine': {'bend': -2, 'turn': 5 * twist, 'roll': 1.2 * weight},
            'chest': {'bend': -2, 'turn': 6 * twist, 'roll': 1.5 * weight},
            'head': {'bend': 3 + 0.7 * wave(2 * phase), 'turn': -4 * twist, 'roll': -0.7 * weight}}
    if not female:
        pose['chest']['roll'] += 1.8 * weight
        pose['head']['roll'] -= 1.8 * weight
    for side, sign in (('L', 1), ('R', -1)):
        p = phase if sign == 1 else (phase + 0.5) % 1
        place_leg(pose, side, pelvis, offset, *step(p, sign))
        swing = wave(p - 0.035)
        if female:
            pose[f'upperarm.{side}'] = {'roll': sign * (ARMS_DOWN - 1.5 * swing), 'bend': -17 * swing - 8}
            pose[f'forearm.{side}'] = {'twist': sign * PALMS_IN, 'bend': 22 - 13 * wave(p - 0.085)}
            pose[f'hand.{side}'] = {'bend': -6 + 5 * wave(p - 0.12)}
        else:
            # Lead with the elbow, then bring the hand inward and up at the front of its arc.
            reach = bump(p, 0.56, 0.14)
            pose[f'shoulder.{side}'] = {'roll': -sign * (1 + 3 * reach)}
            pose[f'upperarm.{side}'] = {'roll': sign * (ARMS_DOWN - 6 + 9 * reach), 'bend': -12.5 * swing - 7}
            pose[f'forearm.{side}'] = {'twist': sign * 12, 'roll': sign * (5 + 7 * reach),
                                      'bend': 17 - 9 * wave(p - 0.08) + 5 * reach}
            pose[f'hand.{side}'] = {'roll': sign * (2 + 4 * reach), 'bend': -2 + 1.5 * wave(p - 0.12)}
            pose[f'fingers.{side}'] = {'roll': sign * 20}
            pose[f'tips.{side}'] = {'roll': sign * 32}
    return pose


RUN_SECONDS = 40 / FPS  # 180 steps per minute at the game's 4.6 m/s
RUN_STRIDE = 4.6 * RUN_SECONDS
RUN_RISE = 6 / 40
RUN_RELEASE = 12 / 40


def run_contact(p, sign):
    """Keep the ball of the foot fixed in world space until toe-off."""
    roll = max(0, (p - RUN_RISE) / (RUN_RELEASE - RUN_RISE))
    push = 74 * roll ** 2 * (2 - roll)
    pitch = Quaternion(AXES['bend'], math.radians(-push))
    ball = Vector((sign * 0.032, RUN_STRIDE * p - 0.434, 0.028))
    return ball + pitch @ Vector((0, 0.134, 0.063)), pitch, push


def swing_target(p, keys):
    """Cubic Hermite interpolation. Each key gives phase, position and velocity per cycle."""
    for (a, first, v), (b, last, w) in zip(keys, keys[1:]):
        if p <= b:
            t = (p - a) / (b - a)
            tangent = (1 - t) * v - t * w
            return first.lerp(last, ease(t)) + (b - a) * t * (1 - t) * tangent
    raise ValueError('Swing phase past the end of the stride')


def run_step(p, sign):
    if p <= RUN_RELEASE:
        return run_contact(p, sign)

    # Lift the heel, pass under the hip and sweep back at ground speed on landing.
    start, _, push = run_contact(RUN_RELEASE, sign)
    end, _, _ = run_contact(0, sign)

    outside = sign * 0.055
    target = swing_target(p, [
        (RUN_RELEASE, start, Vector((0, 1.50, 0.66))),
        (0.425, Vector((outside, 0.518, 0.350)), Vector((0, -0.22, 2.20))),
        (0.55, Vector((outside, 0.330, 0.410)), Vector((0, -2.4, 0))),
        (0.75, Vector((outside, -0.170, 0.217)), Vector((0, -2.75, -0.85))),
        (0.915, Vector((end.x, -0.383, 0.156)), Vector((0, 0.12, -0.7))),
        (1, end, Vector((0, RUN_STRIDE, -0.78))),
    ])
    # The ankle keeps extending briefly, then levels the foot before contact.
    release = min(1, (p - RUN_RELEASE) / 0.06)
    down = push + 13 * release * (2 - release) - 87 * ease((p - 0.44) / 0.43)
    toe = push * (1 - ease((p - RUN_RELEASE) / 0.16))
    return target, Quaternion(AXES['bend'], math.radians(-down)), toe


def running(phase, female=False):
    # Lowest during loading, highest between toe-off and the opposite strike.
    load = wave(2 * (phase - 0.145))
    weight = wave(phase - 0.145)
    twist = wave(phase + 0.085)
    offset = Vector((0.014 * weight, 0, -0.082 - 0.031 * load))
    pelvis = Quaternion(AXES['turn'], math.radians(-8 * twist)) @ Quaternion(AXES['roll'], math.radians(-3 * weight))
    pose = {'hips': pelvis, 'offset': offset,
            'spine': {'bend': -5 - load, 'turn': 7 * twist, 'roll': 2 * weight},
            'chest': {'bend': -5, 'turn': 9 * twist, 'roll': 3 * weight},
            'head': {'bend': 9 + load, 'turn': -7 * twist, 'roll': -2 * weight}}
    for side, sign in (('L', 1), ('R', -1)):
        p = phase if sign == 1 else (phase + 0.5) % 1
        place_leg(pose, side, pelvis, offset, *run_step(p, sign))
        # The opposite arm leads the strike. Let the elbow follow the shoulder
        # and bring the loosely curled hand inward only at the front of the arc.
        drive = wave(p - 0.43)
        reach = (1 + drive) / 2
        swing = -9 + 33 * drive if female else -12 + 32 * drive
        # Allow for the wider fitted skirt as the wrist passes the hip.
        elbow_out = (15 if female else 12) * (1 - reach)
        pose[f'shoulder.{side}'] = {'roll': -sign * (1 + 3 * reach)}
        pose[f'upperarm.{side}'] = {'roll': sign * (ARMS_DOWN - elbow_out - reach), 'bend': swing}
        pose[f'forearm.{side}'] = {'twist': sign * 42, 'roll': sign * 40,
                                   'bend': (77 if female else 85) + 12 * wave(p - 0.47),
                                   'turn': sign * (14 - (35 if female else 38) * reach ** 2)}
        pose[f'hand.{side}'] = {'bend': -4 + 3 * wave(p - 0.5), 'roll': sign * (3 + 4 * reach)}
        pose[f'fingers.{side}'] = {'roll': sign * (25 if female else 43)}
        pose[f'tips.{side}'] = {'roll': sign * (38 if female else 53)}
    return pose


# name: (pose function, seconds per cycle, interval with the left ankle planted)
CLIPS = {
    'idle': (standing, 4.0, None),
    'idle-female': (lambda phase: standing(phase, female=True), 4.0, None),
    'walk': (walking, 1.0, (0.11, HEEL_RISE)),
    'walk-female': (lambda phase: walking(phase, female=True), 1.0, (0.11, HEEL_RISE)),
    'run': (running, RUN_SECONDS, (0, RUN_RISE)),
    'run-female': (lambda phase: running(phase, female=True), RUN_SECONDS, (0, RUN_RISE)),
    'lie-down': (lambda phase: rest.transfer(phase * rest.DOWN), rest.DOWN / FPS, None),
    'sleep': (rest.sleep, rest.BREATH / FPS, None),
    'rise': (rest.rise, rest.UP / FPS, None),
    'lie-down-female': (lambda phase: rest.transfer(phase * rest.DOWN, female=True), rest.DOWN / FPS, None),
    'sleep-female': (lambda phase: rest.sleep(phase, female=True), rest.BREATH / FPS, None),
    'rise-female': (lambda phase: rest.rise(phase, female=True), rest.UP / FPS, None),
    'kneel-left': (lambda phase: rest.kneel(phase, 1), 90 / FPS, None),
    'kneel-right': (lambda phase: rest.kneel(phase, -1), 90 / FPS, None),
    'launch': (swim.launch, 48 / FPS, None),
    'swim': (swim.stroke, 108 / FPS, None),
    'tread': (swim.tread, 90 / FPS, None),
    'tread-deep': (lambda phase: swim.tread(phase, 1), 90 / FPS, None),
}


def apply(armature, pose):
    for bone in armature.pose.bones:
        bone.rotation_mode = 'QUATERNION'
        rest = bone.bone.matrix_local.to_quaternion()
        turned = pose.get(bone.name, {})
        if isinstance(turned, dict):
            angles, turned = turned, Quaternion()
            for axis, degrees in angles.items():
                about = rest @ Vector((0, 1, 0)) if axis == 'twist' else AXES[axis]
                turned = Quaternion(about, math.radians(degrees)) @ turned
        bone.rotation_quaternion = rest.inverted() @ turned @ rest
    hips = armature.pose.bones['hips']
    hips.location = hips.bone.matrix_local.to_quaternion().inverted() @ pose.get('offset', Vector())
    bpy.context.view_layer.update()


def soles(armature):
    """Heel and toe tip of each foot, as points under the bones."""
    points = {}
    for side in 'LR':
        foot, toe = armature.pose.bones[f'foot.{side}'], armature.pose.bones[f'toe.{side}']
        heel = foot.matrix @ foot.bone.matrix_local.inverted() @ Vector((0.105 * (1 if side == 'L' else -1), 0.07, 0.0))
        tip = toe.matrix @ toe.bone.matrix_local.inverted() @ Vector((0.12 * (1 if side == 'L' else -1), -0.2, 0.0))
        points[side] = (heel, tip, foot.head.copy())
    return points


def animate(armature):
    """Keys every clip as its own action. Returns the ground speed of each in metres per second, and
    how many metres the standing foot slides when the figure moves at that speed."""
    speeds, slides = {}, {}
    armature.animation_data_create()
    bpy.context.scene.render.fps = FPS
    for name, (pose_at, seconds, stance) in CLIPS.items():
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        armature.animation_data.action = action
        frames = round(seconds * FPS)
        standing_foot = []
        for frame in range(frames + 1):
            phase = frame / frames
            pose = pose_at(phase if name.startswith(('lie-down', 'rise', 'launch')) else phase % 1)
            apply(armature, pose)
            hips = armature.pose.bones['hips']
            if 'offset' not in pose:
                lowest = min(point.z for side in soles(armature).values() for point in side[:2])
                hips.location = hips.bone.matrix_local.to_quaternion().inverted() @ Vector((0, 0, -lowest))
            for bone in armature.pose.bones:
                bone.keyframe_insert('rotation_quaternion', frame=frame)
            hips.keyframe_insert('location', frame=frame)
            if stance and stance[0] <= phase <= stance[1]:
                standing_foot.append(armature.pose.bones['foot.L'].head.y)
        travelled = len(standing_foot) - 1
        speeds[name] = round((standing_foot[-1] - standing_foot[0]) / travelled * FPS, 3) if stance else 0
        path = [y - i * speeds[name] / FPS for i, y in enumerate(standing_foot)]
        slides[name] = round(max(path) - min(path), 3) if stance else 0
    return speeds, slides
