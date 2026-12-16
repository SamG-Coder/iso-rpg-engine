"""Idle, walk and run for the shared figure, written as joint angles over one cycle.

Angles follow measured human gait. The hips are then lowered until the standing foot touches the
ground, and the speed of that foot tells the game how fast each cycle travels.
"""
import math

import bpy
from mathutils import Quaternion, Vector

FPS = 60
AXES = {'bend': Vector((-1, 0, 0)), 'roll': Vector((0, 1, 0)), 'turn': Vector((0, 0, 1))}
ARMS_DOWN = 31  # degrees from the A-pose
PALMS_IN = 62  # the forearm turns the palm toward the thigh

wave = lambda phase: math.cos(phase * math.tau)


def bump(phase, centre, width):
    """A smooth peak of height one that wraps around the cycle."""
    away = (phase - centre + 0.5) % 1 - 0.5
    return math.exp(-((away / width) ** 2))


def standing(phase):
    breath = wave(phase)
    pose = {'spine': {'bend': -1.0 - 0.6 * breath}, 'chest': {'bend': -1.0 - 1.2 * breath},
            'head': {'bend': 2 + 1.2 * breath, 'turn': 5 * math.sin(phase * math.tau)}, 'hips': {'turn': 4}}
    for side, sign in (('L', 1), ('R', -1)):
        pose[f'upperarm.{side}'] = {'roll': sign * (ARMS_DOWN - 2 - breath), 'bend': -2}
        pose[f'forearm.{side}'] = {'twist': sign * PALMS_IN, 'bend': 13 + breath}
        pose[f'thigh.{side}'] = {'bend': 3 * sign, 'roll': -2.5 * sign}
        pose[f'shin.{side}'] = {'bend': -4}
        pose[f'foot.{side}'] = {'bend': 3 - 3 * sign}
    return pose


def gait(phase, hip, knee, ankle, arm, elbow, lean, twist):
    pose = {'spine': {'bend': -lean * 0.5}, 'chest': {'bend': -lean * 0.5, 'turn': -2 * twist * wave(phase)},
            'head': {'bend': lean * 0.8, 'turn': twist * wave(phase)},
            'hips': {'turn': twist * wave(phase), 'roll': 2.5 * math.sin(phase * math.tau)}}
    for side, sign, p in (('L', 1, phase), ('R', -1, (phase + 0.5) % 1)):
        pose[f'thigh.{side}'] = {'bend': hip(p), 'roll': -1.5 * sign}
        pose[f'shin.{side}'] = {'bend': -knee(p)}
        pose[f'foot.{side}'] = {'bend': ankle(p)}
        pose[f'toe.{side}'] = {'bend': 24 * bump(p, 0.56, 0.08)}
        pose[f'upperarm.{side}'] = {'roll': sign * ARMS_DOWN, 'bend': -arm * wave(p) - 3}
        pose[f'forearm.{side}'] = {'twist': sign * PALMS_IN, 'bend': elbow - 0.35 * arm * wave(p)}
    return pose


def walking(phase):
    return gait(phase, hip=lambda p: 5 + 23 * wave(p - 0.02), knee=lambda p: 5 + 14 * bump(p, 0.14, 0.09) + 56 * bump(p, 0.72, 0.13),
                ankle=lambda p: 7 * bump(p, 0.42, 0.14) - 17 * bump(p, 0.62, 0.08) + 4 * bump(p, 0.95, 0.1),
                arm=21, elbow=20, lean=3, twist=5)


def running(phase):
    return gait(phase, hip=lambda p: 14 + 34 * wave(p + 0.03), knee=lambda p: 17 + 22 * bump(p, 0.13, 0.1) + 80 * bump(p, 0.66, 0.15),
                ankle=lambda p: 14 * bump(p, 0.18, 0.1) - 26 * bump(p, 0.38, 0.09),
                arm=34, elbow=82, lean=11, twist=8)


# name: (pose function, seconds per cycle, how far both feet leave the ground, when the left foot stands)
CLIPS = {'idle': (standing, 4.0, 0, None), 'walk': (walking, 1.0, 0, (0.1, 0.42)), 'run': (running, 0.7, 0.05, (0.08, 0.28))}


def apply(armature, pose):
    for bone in armature.pose.bones:
        bone.rotation_mode = 'QUATERNION'
        rest = bone.bone.matrix_local.to_quaternion()
        turned = Quaternion()
        for axis, degrees in pose.get(bone.name, {}).items():
            about = rest @ Vector((0, 1, 0)) if axis == 'twist' else AXES[axis]  # a twist turns a bone about itself
            turned = Quaternion(about, math.radians(degrees)) @ turned
        bone.rotation_quaternion = rest.inverted() @ turned @ rest
    armature.pose.bones['hips'].location = (0, 0, 0)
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
    for name, (pose_at, seconds, flight, stance) in CLIPS.items():
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        armature.animation_data.action = action
        frames = round(seconds * FPS)
        standing_foot = []
        for frame in range(frames + 1):
            phase = frame / frames
            apply(armature, pose_at(phase % 1))
            feet = soles(armature)
            lowest = min(point.z for side in feet.values() for point in side[:2])
            lift = flight * max(0.0, -math.cos(phase * 2 * math.tau + 0.9)) if flight else 0
            hips = armature.pose.bones['hips']
            hips.location = hips.bone.matrix_local.to_quaternion().inverted() @ Vector((0, 0, lift - lowest))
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
