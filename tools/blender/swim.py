"""Surface swimming on the shared rig. Z up, -Y forward, water at Z=.95.

Keep the head up for navigation. Targets are in metres, so the feet can
stay on the bed until the last push and hands can skim just under the surface.
"""
import math

from mathutils import Vector

from rest import pivot, reach, rotate, sample


def surface(body, hands, feet):
    """Aim the trunk and solve both chains from the moving sockets."""
    height, lean, pitch, nod, glide = body
    root = Vector((0, .012, height))
    pelvis = rotate('X', lean)
    spine = rotate('X', (lean + pitch) / 2)
    chest = rotate('X', pitch)
    pose = {'offset': root - pivot('hips'), 'hips': pelvis, 'spine': pelvis.inverted() @ spine,
            'chest': spine.inverted() @ chest, 'neck': rotate('X', (nod - pitch) * .65),
            'head': rotate('X', (nod - pitch) * .35)}
    ribs = root + pelvis @ (pivot('spine') - pivot('hips')) + spine @ (pivot('chest') - pivot('spine'))
    for side, sign in [('L', 1), ('R', -1)]:
        leg = [name + '.' + side for name in ('thigh', 'shin', 'foot')]
        hip = root + pelvis @ (pivot(leg[0]) - pivot('hips'))
        width, back, up, point, turn, spread = feet(sign)
        ankle = Vector((sign * width, back, up))
        knee = pelvis @ Vector((sign * spread, -1, 0))
        shin = reach(pose, leg, pelvis, hip, ankle, knee, pelvis, .075)
        pose[leg[2]] = shin.inverted() @ rotate('Z', sign * turn) @ rotate('X', point)

        arm = [name + '.' + side for name in ('upperarm', 'forearm', 'hand')]
        collar = 'shoulder.' + side
        pose[collar] = rotate('Z', -sign * glide)
        shoulder = ribs + chest @ (pivot(collar) - pivot('chest'))
        shoulder += chest @ pose[collar] @ (pivot(arm[0]) - pivot(collar))
        out, ahead, level, roll = hands
        wrist = Vector((sign * out, shoulder.y - ahead, level))
        pole = Vector((sign, .65, -.25))
        reach(pose, arm, chest @ pose[collar], shoulder, wrist, pole, rotate('X', -60), .05)
        axis = pivot(arm[2]) - pivot(arm[1])
        pose[arm[1]] @= rotate(axis, sign * roll)
        pose[arm[2]] = rotate('X', -6)
    return pose


# Pelvis height and pitch, chest pitch, head pitch, collar protraction.
# Wrists: half-span, reach ahead of shoulder, height, forearm pronation.
# Ankles: half-span, distance behind, height, plantar flexion, turnout, knee spread.
def stroke(phase):
    """Pull and breathe, recover the heels, kick as the hands shoot forward, glide."""
    body = sample([
        (0, .738, 78, 66, 10, 13),
        (.18, .713, 73, 59, 8, 6),
        (.36, .645, 61, 40, -3, 0),
        (.61, .717, 73, 61, 10, 12),
        (.77, .738, 78, 66, 10, 13),
    ], phase)
    hands = sample([
        (0, .095, .505, .87, 20),
        (.19, .51, .385, .82, 45),
        (.30, .42, .215, .705, 62),
        (.41, .115, .245, .8, 38),
        (.61, .085, .495, .875, 20),
        (.76, .095, .505, .87, 20),
    ], phase)
    ankles = sample([
        (0, .078, .866, .686, 132, 0, .15),
        (.22, .09, .838, .668, 129, 2, .2),
        (.47, .18, .46, .842, 63, 45, .42),
        (.56, .36, .55, .761, 79, 48, .35),
        (.68, .325, .79, .61, 114, 18, .2),
        (.81, .078, .866, .686, 132, 0, .15),
    ], phase)
    return surface(body, hands, lambda sign: ankles)


def tread(phase, clearance=0):
    """Scull with changing palm pitch above an alternating circular kick."""
    angle = math.tau * phase
    beat = math.sin(angle)
    body = (.433 + .018 * math.cos(2 * angle), 4, 9, -4 + 2 * beat, 6)
    hands = (.405 + .21 * beat, .304 - .08 * beat, .793 + .036 * math.cos(2 * angle), 42 + 22 * math.cos(angle))

    def feet(sign):
        sweep = math.cos(angle) * sign
        # Keep the same rhythm near a bank but fold up the lower leg.
        lift = .215 + .032 * sign * beat - clearance * (.42 - .074 * sign * beat)
        return (.205 + .091 * sweep, .113 - sign * .064 * beat, lift,
                10 - 8 * sweep + 18 * clearance, 22 + 15 * sweep, .72)

    return surface(body, hands, feet)


def launch(phase):
    """Compress over the feet, lift the heels, pull the knees up and reach.
    On return the knees lead, hands press down and the feet take the weight."""
    body = sample([
        (0, .91, 7, 12, 2, 1),
        (.4, .724, 24, 34, 6, 5),
        (.72, .595, 38, 43, 2, 8),
        (1, .612, 59, 54, 6, 11),
    ], phase)
    hands = sample([
        (0, .345, .16, 1.015, 58),
        (.36, .388, .234, .81, 42),
        (.69, .343, .375, .813, 30),
        (1, .195, .465, .866, 20),
    ], phase)
    ankles = sample([
        (0, .13, .019, .09, 0, 0, .12),
        (.37, .13, .019, .09, 0, 0, .12),
        (.52, .134, .071, .14, 16, 0, .18),
        (.76, .153, .212, .28, 36, 8, .55),
        (1, .172, .5, .454, 78, 16, .56),
    ], phase)
    return surface(body, hands, lambda sign: ankles)
