"""Export posed geometry for the offline period wardrobe review (Python with NumPy).

    node tools/blender/sample_period.mjs out/period
    python3 tools/blender/period_frames.py out/period stola cote

Each .bin stores consecutive frames in part order, six float32 values per vertex
(Z-up position and normal). The matching .v and .i files hold each part's packed
engine vertices and local triangle indices. The manifest gives the part order.
"""
import argparse
import json
from pathlib import Path

import numpy as np


def smooth(value):
    t = np.clip(value, 0, 1)
    return t * t * (3 - 2 * t)


def drape(points, normals, cloth, part):
    """Mirror posed() in actordraw.wgsl for the period outfits. Return the free length."""
    settings = part['drape']
    pin = settings['pin']
    length = pin - settings['edge']
    if length <= 0 or settings.get('train'):
        raise ValueError(f"Unsupported period drape for {part['file']}: {settings}")

    hair = part.get('hair', False)
    x, y, z = points.T
    if not hair and length > 0.39:
        gather = (abs(x) < 0.34) * min(1, cloth[3] * 3.9) * (length - 0.38)
        y += np.clip((0.94 - y) / (length - 0.05), 0, 1) * gather
        length = length - gather

    t = np.clip((pin - y) / length, 0, 1)
    if hair:
        # The crown stays pinned. Only the loose ends follow the hair springs.
        if part.get('hood'):
            z -= smooth(-z / 0.08) * smooth(t / 0.32) * 0.115
        swing, trail = cloth[6:8]
        bend = np.array([swing, -trail], dtype=np.float32)
        rise = 0.5 * np.dot(bend, bend) / length
    else:
        sway, flare = cloth[4:6]
        radial = points[:, ::2] + 1e-6
        bend = radial / np.linalg.norm(radial, axis=1)[:, None] * flare
        bend[:, 0] += sway
        bend[:, 1] += flare * smooth(z / 0.14)
        rise = 0.5 * (bend * bend).sum(axis=1) / length + flare * smooth(-z / 0.12)

    normals[:, 1] += (normals[:, ::2] * bend).sum(axis=1) * 2 * t / length
    y += rise * t**2
    points[:, ::2] += bend * (t**2)[:, None]
    return (0.75 if hair else 0.24) * t * t * length


def transform(vertices, matrices, cloth, part):
    # Packed layout from packMesh in engine/model.js.
    points = vertices.view(np.float32)[:, :3].copy()
    normals = vertices.view(np.int8)[:, 12:15].astype(np.float32) / 127
    if part.get('drape'):
        free = drape(points, normals, cloth, part)

    joints = vertices[:, 32:36]
    weights = vertices[:, 36:40].astype(np.float32)
    weights /= weights.sum(axis=1)[:, None]
    skin = np.einsum('nv,nvij->nij', weights, matrices[joints])
    positions = np.einsum('nji,nj->ni', skin[:, :3, :3], points) + skin[:, 3, :3]
    if part.get('drape'):
        positions += (skin[:, 1, :3] - [0, 1, 0]) * free[:, None]
    directions = np.einsum('nji,nj->ni', skin[:, :3, :3], normals)
    x, y, z = positions.T
    nx, ny, nz = directions.T
    return np.column_stack((x, -z, y, nx, -nz, ny))


def export(folder, model):
    manifest = json.loads((folder / f'{model}.json').read_text())
    parts = []
    for part in manifest['parts']:
        vertices = np.fromfile(folder / (part['file'] + '.v'), np.uint8).reshape(-1, 40)
        parts.append((vertices, part))
    stride = 12 + 16 * manifest['joints']
    for gait in ('walk', 'run'):
        clip = f'{model}-{gait}'
        rows = np.fromfile(folder / f'{clip}.skel', np.float32).reshape(-1, stride)
        target = folder / f'{clip}.bin'
        temporary = target.with_suffix('.bin.tmp')
        with temporary.open('wb') as output:
            for row in rows:
                matrices = row[12:].reshape(-1, 4, 4)
                for vertices, part in parts:
                    posed = transform(vertices, matrices, row[:12], part)
                    if not np.isfinite(posed).all():
                        raise ValueError(f"Invalid coordinates in {clip}, part {part['file']}")
                    posed.tofile(output)
        temporary.replace(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('models', nargs='+')
    args = parser.parse_args()
    for name in args.models:
        export(args.folder, name)
