#!/usr/bin/env python3
"""Build realistic, cleanly posed & anatomically rigged BerryStudio GLB mannequins.

Run with Blender 5.2+ in background mode:
  blender --background --python scripts/rig-bundled-avatars.py

Generates both:
  - avatars/<id>.glb         (static posed couture studio GLB)
  - avatars/rigged/<id>.glb  (BerryStudioHumanoid armature + partitioned skinning + Walk clip)

Clean A-pose sources live in the gitignored `Manniquin/` folder:
  - women / girls: `Manniquin/W2.glb`
  - men / boys:    `Manniquin/boy.glb` & `Manniquin/FatMan.glb`
"""

import argparse
import math
import sys
from collections import deque
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Quaternion, Vector


ASSETS = (
    "woman2",
    "woman_curvy",
    "man",
    "fatman",
    "girl",
    "girl2",
    "girl3",
    "boy",
    "boy2",
)


def srgb_to_linear(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgb(hex_str):
    s = hex_str.lstrip("#")
    r, g, b = (int(s[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


PRESET_SPECS = {
    "woman2": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.67,
        "family": "w2_female",
        "skin_hex": "#dca98e",
        "basewear_rgb": (0.036, 0.042, 0.058),
        "modest_youth": False,
        "curvy": False,
        "head_scale": 1.00,
        "head_width_mult": 0.84,
        "head_depth_mult": 0.90,
        "bust_y_scale": 0.92,
        "waist_x_scale": 0.85,
        "waist_y_scale": 0.89,
        "hip_x_scale": 0.83,
        "hip_y_scale": 0.88,
        "calf_scale": 0.84,
        "ankle_x_frac": 0.054,
        "arm_out": 0.34,
        "decimate": 0.34,
    },
    "woman_curvy": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.70,
        "family": "w2_female",
        "skin_hex": "#c88f70",
        "basewear_rgb": (0.036, 0.042, 0.058),
        "modest_youth": False,
        "curvy": True,
        "head_scale": 1.00,
        "head_width_mult": 0.85,
        "head_depth_mult": 0.91,
        "bust_y_scale": 1.03,
        "waist_x_scale": 0.89,
        "waist_y_scale": 0.94,
        "hip_x_scale": 0.94,
        "hip_y_scale": 0.97,
        "calf_scale": 0.91,
        "ankle_x_frac": 0.056,
        "arm_out": 0.35,
        "decimate": 0.34,
    },
    "girl": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.34,
        "family": "w2_girl",
        "skin_hex": "#e3b59b",
        "basewear_rgb": (0.034, 0.046, 0.078),
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.10,
        "head_width_mult": 0.85,
        "head_depth_mult": 0.90,
        "bust_flatten": 0.72,
        "waist_x_scale": 0.83,
        "waist_y_scale": 0.86,
        "hip_x_scale": 0.76,
        "hip_y_scale": 0.80,
        "calf_scale": 0.80,
        "ankle_x_frac": 0.052,
        "arm_out": 0.34,
        "decimate": 0.34,
    },
    "girl2": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.18,
        "family": "w2_girl",
        "skin_hex": "#d7a287",
        "basewear_rgb": (0.040, 0.052, 0.086),
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.16,
        "head_width_mult": 0.86,
        "head_depth_mult": 0.91,
        "bust_flatten": 0.78,
        "waist_x_scale": 0.84,
        "waist_y_scale": 0.88,
        "hip_x_scale": 0.74,
        "hip_y_scale": 0.79,
        "calf_scale": 0.79,
        "ankle_x_frac": 0.052,
        "arm_out": 0.34,
        "decimate": 0.34,
    },
    "girl3": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.52,
        "family": "w2_girl",
        "skin_hex": "#c98f72",
        "basewear_rgb": (0.032, 0.042, 0.070),
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.05,
        "head_width_mult": 0.85,
        "head_depth_mult": 0.90,
        "bust_flatten": 0.62,
        "waist_x_scale": 0.83,
        "waist_y_scale": 0.87,
        "hip_x_scale": 0.79,
        "hip_y_scale": 0.83,
        "calf_scale": 0.82,
        "ankle_x_frac": 0.053,
        "arm_out": 0.34,
        "decimate": 0.34,
    },
    "man": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.78,
        "family": "male_boy_base",
        "skin_hex": "#cb9578",
        "basewear_rgb": (0.032, 0.038, 0.054),
        "modest_youth": False,
        "head_scale": 0.96,
        "chest_flare": 1.05,
        "ankle_x_frac": 0.052,
        "arm_out": 0.32,
        "decimate": 0.30,
    },
    "fatman": {
        "source": "FatMan.glb",
        "rot_deg": 0.0,
        "height": 1.78,
        "family": "male_fatman_base",
        "skin_hex": "#ba8366",
        "basewear_rgb": (0.032, 0.038, 0.054),
        "modest_youth": False,
        "head_scale": 1.10,
        "chest_flare": 1.0,
        "ankle_x_frac": 0.064,
        "arm_out": 0.33,
        "decimate": 0.28,
    },
    "boy": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.36,
        "family": "male_boy_base",
        "skin_hex": "#d5a286",
        "basewear_rgb": (0.038, 0.046, 0.068),
        "modest_youth": False,
        "head_scale": 1.10,
        "chest_flare": 0.94,
        "ankle_x_frac": 0.054,
        "arm_out": 0.32,
        "decimate": 0.30,
    },
    "boy2": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.54,
        "family": "male_boy_base",
        "skin_hex": "#c38d70",
        "basewear_rgb": (0.035, 0.042, 0.062),
        "modest_youth": False,
        "head_scale": 1.04,
        "chest_flare": 0.97,
        "ankle_x_frac": 0.052,
        "arm_out": 0.32,
        "decimate": 0.30,
    },
}


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default="avatars/rigged")
    parser.add_argument("--static-dir", default="avatars")
    parser.add_argument("--skip-static", action="store_true")
    parser.add_argument("--only", default="", help="Comma-separated subset of assets to build")
    return parser.parse_args(argv)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def smoothstep(e0, e1, x):
    if isinstance(x, np.ndarray):
        t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def strip_stand_and_keep_largest(mesh_obj, strip_frac=0.0):
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    if strip_frac > 0.0:
        zs = [v.co.z for v in bm.verts]
        z_min, z_max = min(zs), max(zs)
        cutoff = z_min + strip_frac * (z_max - z_min)
        to_del = [v for v in bm.verts if v.co.z < cutoff]
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="VERTS")
            bm.verts.ensure_lookup_table()

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)
    bm.verts.ensure_lookup_table()

    visited = set()
    comps = []
    for v in bm.verts:
        if v.index in visited:
            continue
        stack = [v]
        visited.add(v.index)
        comp = []
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                nb = e.other_vert(cur)
                if nb.index not in visited:
                    visited.add(nb.index)
                    stack.append(nb)
        comps.append(comp)
    comps.sort(key=len, reverse=True)
    to_del = []
    for c in comps[1:]:
        to_del.extend(c)
    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="VERTS")

    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()


def normalize_mesh_to_height(mesh_obj, target_h, extra_points=None):
    pts = [v.co.copy() for v in mesh_obj.data.vertices]
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    sc = target_h / max(1e-4, bmax.z - bmin.z)
    cx = (bmin.x + bmax.x) * 0.5
    cy = (bmin.y + bmax.y) * 0.5
    for v in mesh_obj.data.vertices:
        v.co.x = (v.co.x - cx) * sc
        v.co.y = (v.co.y - cy) * sc
        v.co.z = (v.co.z - bmin.z) * sc
    mesh_obj.data.update()
    if extra_points:
        for p in extra_points:
            p.x = (p.x - cx) * sc
            p.y = (p.y - cy) * sc
            p.z = (p.z - bmin.z) * sc
    return target_h


def apply_smooth_region(mesh_obj, weight_fn, iterations=5, factor=0.25):
    """Smooth mesh positions inside weight_fn while keeping UV-seam duplicate vertices locked together."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    n = len(bm.verts)
    pts = [v.co.copy() for v in bm.verts]
    clusters = {}
    vid_to_cid = [0] * n
    cluster_verts = []
    for i, p in enumerate(pts):
        key = (int(round(p.x * 8000)), int(round(p.y * 8000)), int(round(p.z * 8000)))
        cid = clusters.get(key)
        if cid is None:
            cid = len(cluster_verts)
            clusters[key] = cid
            cluster_verts.append([])
        vid_to_cid[i] = cid
        cluster_verts[cid].append(i)

    cid_nbrs = [set() for _ in range(len(cluster_verts))]
    for e in bm.edges:
        ca = vid_to_cid[e.verts[0].index]
        cb = vid_to_cid[e.verts[1].index]
        if ca != cb:
            cid_nbrs[ca].add(cb)
            cid_nbrs[cb].add(ca)
    cid_nbrs = [list(s) for s in cid_nbrs]
    cid_weights = [weight_fn(pts[grp[0]]) for grp in cluster_verts]
    cid_pos = [pts[grp[0]].copy() for grp in cluster_verts]

    for _ in range(iterations):
        next_pos = [p.copy() for p in cid_pos]
        for cid, w in enumerate(cid_weights):
            nbrs = cid_nbrs[cid]
            if w <= 0.01 or not nbrs:
                continue
            avg = Vector((0.0, 0.0, 0.0))
            for nb in nbrs:
                avg += cid_pos[nb]
            avg /= len(nbrs)
            next_pos[cid] = cid_pos[cid].lerp(avg, factor * w)
        cid_pos = next_pos

    for v in bm.verts:
        v.co = cid_pos[vid_to_cid[v.index]]
    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()


def topological_arm_partition(mesh_obj, shoulders, norm_h, is_w2=False, is_fatman=False):
    """Flood-fill arms from distal forearm/hand seeds stopping strictly at the glenoid/axilla crease."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    n = len(bm.verts)
    pts = [v.co.copy() for v in bm.verts]
    adj = [[e.other_vert(v).index for e in v.link_edges] for v in bm.verts]
    bm.free()

    arm_side = [None] * n
    seed_x_min = 0.28 if is_w2 else (0.34 if is_fatman else 0.30)
    wall_x_lo = 0.165 if is_w2 else (0.215 if is_fatman else 0.185)

    for side, sign in (("Left", -1.0), ("Right", 1.0)):
        sh = shoulders[side]
        # True anatomical glenoid/axilla plane anchored closely around sh.x so pectorals/lats stay torso
        p_collar = Vector((sign * max(0.142, abs(sh.x) * 0.88), sh.y, 0.812 * norm_h))
        p_axilla = Vector((sign * max(0.152, abs(sh.x) * 0.94), sh.y, 0.722 * norm_h))
        p_mid = (p_collar + p_axilla) * 0.5
        edge = p_collar - p_axilla
        n_plane = Vector((sign * edge.z, 0.0, -edge.x * sign)).normalized()
        cut_limit = -0.010 * norm_h

        seeds = [
            i for i, p in enumerate(pts)
            if p.z >= 0.44 * norm_h and sign * p.x > seed_x_min
        ]
        visited = set(seeds)
        q = deque(seeds)
        while q:
            u = q.popleft()
            arm_side[u] = side
            for nb in adj[u]:
                if nb in visited:
                    continue
                pn = pts[nb]
                zf = pn.z / norm_h
                if zf < 0.43:
                    continue
                if zf < 0.715 and sign * pn.x < wall_x_lo:
                    continue
                if zf >= 0.710 and (pn - p_mid).dot(n_plane) < cut_limit:
                    continue
                visited.add(nb)
                q.append(nb)

    return arm_side


# ---------------------------------------------------------------------------
# Stance & Proportion Refinement for A-Pose Studio Sculpts (W2, boy, FatMan)
# ---------------------------------------------------------------------------

def measure_stance_points(mesh_obj, height, is_w2=False, is_fatman=False):
    pts = [v.co.copy() for v in mesh_obj.data.vertices]

    def mean_band(pred, fallback):
        sel = [p for p in pts if pred(p)]
        return sum(sel, Vector((0, 0, 0))) / len(sel) if sel else Vector(fallback)

    if is_w2:
        sh_x, el_x, wr_x = 0.168, 0.360, 0.515
        el_z_min, wr_z_min = 0.62 * height, 0.54 * height
        sh_z_lo, sh_z_hi = 0.745 * height, 0.805 * height
    elif is_fatman:
        sh_x, el_x, wr_x = 0.222, 0.430, 0.610
        el_z_min, wr_z_min = 0.64 * height, 0.56 * height
        sh_z_lo, sh_z_hi = 0.74 * height, 0.805 * height
    else:
        sh_x, el_x, wr_x = 0.184, 0.355, 0.505
        el_z_min, wr_z_min = 0.60 * height, 0.50 * height
        sh_z_lo, sh_z_hi = 0.74 * height, 0.805 * height

    res = {}
    for side, sign in (("Left", -1), ("Right", 1)):
        hip = mean_band(
            lambda p, s=sign: 0.43 * height <= p.z <= 0.48 * height and 0.03 <= s * p.x <= 0.25,
            (sign * 0.10, 0.02, 0.45 * height),
        )
        knee = mean_band(
            lambda p, s=sign: 0.26 * height <= p.z <= 0.30 * height and s * p.x > 0.03,
            (sign * 0.12, 0.02, 0.28 * height),
        )
        ankle = mean_band(
            lambda p, s=sign: 0.045 * height <= p.z <= 0.075 * height and s * p.x > 0.03,
            (sign * 0.13, 0.05, 0.06 * height),
        )
        sh_band = mean_band(
            lambda p, s=sign, sx=sh_x, lo=sh_z_lo, hi=sh_z_hi: lo <= p.z <= hi and abs(s * p.x - sx) < 0.028,
            (sign * sh_x, 0.02, 0.778 * height),
        )
        sh_band.x = sign * min(abs(sh_band.x), sh_x)
        sh_band.z = 0.774 * height
        el_band = mean_band(
            lambda p, s=sign, ex=el_x, ez=el_z_min: p.z >= ez and abs(s * p.x - ex) < 0.032,
            (sign * el_x, 0.05, 0.685 * height),
        )
        wr_band = mean_band(
            lambda p, s=sign, wx=wr_x, wz=wr_z_min: p.z >= wz and abs(s * p.x - wx) < 0.032,
            (sign * wr_x, 0.00, 0.595 * height),
        )
        res[side] = {
            "hip": hip,
            "knee": knee,
            "ankle": ankle,
            "shoulder": sh_band,
            "elbow": el_band,
            "wrist": wr_band,
        }
    return res


def normalize_apose_and_proportions(mesh_obj, spec):
    """Sculpt preset proportions and pose arms/legs cleanly into ~20-deg studio A-pose."""
    family = spec["family"]
    is_w2 = family in ("w2_female", "w2_girl")
    is_girl = family == "w2_girl"
    is_fatman = family == "male_fatman_base"

    norm_h = 1.67 if is_w2 else 1.78
    normalize_mesh_to_height(mesh_obj, norm_h)

    st_pre = measure_stance_points(mesh_obj, norm_h, is_w2=is_w2, is_fatman=is_fatman)
    pre_arm_side = topological_arm_partition(
        mesh_obj,
        {"Left": st_pre["Left"]["shoulder"], "Right": st_pre["Right"]["shoulder"]},
        norm_h,
        is_w2=is_w2,
        is_fatman=is_fatman,
    )

    head_z = 0.855 * norm_h
    head_pts = [v.co for v in mesh_obj.data.vertices if v.co.z > head_z]
    head_cy = sum(p.y for p in head_pts) / max(1, len(head_pts))
    h_sc = spec.get("head_scale", 1.0)
    h_w_mult = spec.get("head_width_mult", 1.0)
    h_d_mult = spec.get("head_depth_mult", 1.0)

    # Measure torso Y center per band so Y scaling preserves upright alignment
    torso_mid_pts = [v.co for v in mesh_obj.data.vertices if 0.55 * norm_h <= v.co.z <= 0.72 * norm_h and abs(v.co.x) < 0.10]
    torso_cy = sum(p.y for p in torso_mid_pts) / max(1, len(torso_mid_pts))
    hip_mid_pts = [v.co for v in mesh_obj.data.vertices if 0.44 * norm_h <= v.co.z <= 0.54 * norm_h and abs(v.co.x) < 0.14]
    hip_cy = sum(p.y for p in hip_mid_pts) / max(1, len(hip_mid_pts))

    # Measure actual W2 front sternum plane (`|x| < 0.025`) so youth bust flattening never hollows chest
    sternum_y_64 = min((v.co.y for v in mesh_obj.data.vertices if abs(v.co.z - 0.64 * norm_h) < 0.015 and abs(v.co.x) < 0.025), default=-0.128)
    sternum_y_76 = min((v.co.y for v in mesh_obj.data.vertices if abs(v.co.z - 0.76 * norm_h) < 0.015 and abs(v.co.x) < 0.025), default=-0.138)

    for v in mesh_obj.data.vertices:
        idx = v.index
        x, y, z = v.co.x, v.co.y, v.co.z
        zf = z / norm_h
        is_arm = pre_arm_side[idx] is not None

        if zf > 0.845:
            hf = smoothstep(0.845, 0.892, zf)
            sx = 1.0 + (h_w_mult * h_sc - 1.0) * hf
            sy = 1.0 + (h_d_mult * h_sc - 1.0) * hf
            sz = 1.0 + (h_sc - 1.0) * hf
            x *= sx
            y = head_cy + (y - head_cy) * sy
            z = head_z + (z - head_z) * sz

        if is_w2 and not is_arm:
            if 0.625 < zf < 0.815 and y < torso_cy:
                bust_w = smoothstep(0.630, 0.695, zf) * (1.0 - smoothstep(0.755, 0.810, zf))
                lat_w = 1.0 - smoothstep(0.06, 0.165, abs(x))
                bw = bust_w * lat_w
                if is_girl:
                    t_st = max(0.0, min(1.0, (zf - 0.64) / 0.12))
                    rib_y = sternum_y_64 * (1.0 - t_st) + sternum_y_76 * t_st + 0.008
                    if y < rib_y:
                        flat = spec.get("bust_flatten", 0.72) * bw
                        y = y + (rib_y - y) * flat
                else:
                    by_sc = spec.get("bust_y_scale", 1.0)
                    y = torso_cy + (y - torso_cy) * (1.0 + (by_sc - 1.0) * bw)

            wx_sc = spec.get("waist_x_scale", 1.0)
            wy_sc = spec.get("waist_y_scale", 1.0)
            waist_w = smoothstep(0.555, 0.615, zf) * (1.0 - smoothstep(0.655, 0.715, zf))
            x *= 1.0 + (wx_sc - 1.0) * waist_w
            y = torso_cy + (y - torso_cy) * (1.0 + (wy_sc - 1.0) * waist_w)

            hx_sc = spec.get("hip_x_scale", 1.0)
            hy_sc = spec.get("hip_y_scale", 1.0)
            hip_w = smoothstep(0.275, 0.440, zf) * (1.0 - smoothstep(0.545, 0.625, zf))
            x *= 1.0 + (hx_sc - 1.0) * hip_w
            y = hip_cy + (y - hip_cy) * (1.0 + (hy_sc - 1.0) * hip_w)

            c_sc = spec.get("calf_scale", 1.0)
            calf_w = smoothstep(0.065, 0.185, zf) * (1.0 - smoothstep(0.265, 0.345, zf))
            if calf_w > 1e-4 and abs(x) > 0.025:
                leg_cx = 0.095 if x >= 0 else -0.095
                x = leg_cx + (x - leg_cx) * (1.0 + (c_sc - 1.0) * calf_w)
                y = hip_cy + (y - hip_cy) * (1.0 + (c_sc - 1.0) * calf_w * 0.75)

        elif not is_w2 and not is_arm:
            chest_flare = spec.get("chest_flare", 1.0)
            if abs(chest_flare - 1.0) > 1e-3 and 0.54 < zf < 0.84 and abs(x) < 0.25:
                cw = smoothstep(0.54, 0.72, zf) * (1.0 - smoothstep(0.79, 0.85, zf))
                x *= 1.0 + (chest_flare - 1.0) * cw * 0.65
                y = torso_cy + (y - torso_cy) * (1.0 + (chest_flare - 1.0) * cw * 0.45)

        v.co = Vector((x, y, z))

    mesh_obj.data.update()

    if is_w2:
        apply_smooth_region(
            mesh_obj,
            lambda p: max(
                0.70 * smoothstep(0.875 * norm_h, 0.905 * norm_h, p.z)
                * (1.0 - smoothstep(0.955 * norm_h, 0.980 * norm_h, p.z))
                * (1.0 if p.y < head_cy - 0.015 else 0.0),
                smoothstep(0.625 * norm_h, 0.675 * norm_h, p.z)
                * (1.0 - smoothstep(0.775 * norm_h, 0.815 * norm_h, p.z))
                * (1.0 - smoothstep(0.115, 0.155, abs(p.x)))
                * (1.0 if p.y < torso_cy else 0.0)
                * (0.85 if is_girl else 0.38),
            ),
            iterations=9 if is_girl else 4,
            factor=0.38 if is_girl else 0.24,
        )
    elif not is_fatman:
        apply_smooth_region(
            mesh_obj,
            lambda p: smoothstep(0.915 * norm_h, 0.940 * norm_h, p.z),
            iterations=4,
            factor=0.35,
        )

    # Rotate topological arm vertices cleanly into ~20-deg studio A-pose & align ankles
    st = measure_stance_points(mesh_obj, norm_h, is_w2=is_w2, is_fatman=is_fatman)
    arm_side = topological_arm_partition(
        mesh_obj,
        {"Left": st["Left"]["shoulder"], "Right": st["Right"]["shoulder"]},
        norm_h,
        is_w2=is_w2,
        is_fatman=is_fatman,
    )

    target_ankle_x = spec.get("ankle_x_frac", 0.054) * norm_h
    arm_out = spec.get("arm_out", 0.34)
    fore_out = max(0.22, arm_out - 0.04)
    q_id = Quaternion((1.0, 0.0, 0.0, 0.0))

    rig_side = {}
    for side, sign in (("Left", -1), ("Right", 1)):
        s = st[side]
        sh, el, wr = s["shoulder"], s["elbow"], s["wrist"]
        cur_arm = (el - sh).normalized()
        des_arm = Vector((sign * arm_out, -0.01, -math.sqrt(max(0.01, 1.0 - arm_out * arm_out)))).normalized()
        q_arm = cur_arm.rotation_difference(des_arm)
        el_new = sh + q_arm @ (el - sh)
        cur_fore_rot = (q_arm @ (wr - el)).normalized()
        des_fore = Vector((sign * fore_out, -0.045, -math.sqrt(max(0.01, 1.0 - fore_out * fore_out)))).normalized()
        q_fore = cur_fore_rot.rotation_difference(des_fore)
        wr_new = el_new + q_fore @ (q_arm @ (wr - el))
        hand_new = wr_new + (wr_new - el_new) * 0.42

        hp, ak = s["hip"], s["ankle"]
        des_ak = Vector((sign * target_ankle_x, ak.y, ak.z))
        q_leg = (ak - hp).normalized().rotation_difference((des_ak - hp).normalized())
        ak_new = hp + q_leg @ (ak - hp)

        p_collar = Vector((sign * max(0.142, abs(sh.x) * 0.88), sh.y, 0.812 * norm_h))
        p_axilla = Vector((sign * max(0.152, abs(sh.x) * 0.94), sh.y, 0.722 * norm_h))
        p_mid = (p_collar + p_axilla) * 0.5
        edge = p_collar - p_axilla
        n_plane = Vector((sign * edge.z, 0.0, -edge.x * sign)).normalized()

        rig_side[side] = {
            "sh": sh.copy(),
            "cur_arm": cur_arm,
            "d_arm": (el - sh).length,
            "q_arm": q_arm,
            "el_new": el_new,
            "q_fore": q_fore,
            "wr_new": wr_new,
            "hand_new": hand_new,
            "p_mid": p_mid,
            "n_plane": n_plane,
            "hp": hp,
            "q_leg": q_leg,
            "ak_new": ak_new,
            "q_foot_fix": q_leg.inverted(),
        }

    sh_weights = [0.0] * len(mesh_obj.data.vertices)
    for v in mesh_obj.data.vertices:
        idx = v.index
        p = v.co.copy()
        zf = p.z / norm_h
        a_side = arm_side[idx]
        if a_side is not None:
            rs = rig_side[a_side]
            sd = (p - rs["p_mid"]).dot(rs["n_plane"])
            w_arm = smoothstep(-0.018 * norm_h, 0.058 * norm_h, sd)
            if p.z < 0.722 * norm_h:
                w_arm = max(w_arm, smoothstep(0.722 * norm_h, 0.698 * norm_h, p.z))
            sh_weights[idx] = w_arm
            if w_arm > 1e-4:
                proj = (p - rs["sh"]).dot(rs["cur_arm"])
                q_a = q_id.slerp(rs["q_arm"], w_arm)
                p_rot = rs["sh"] + q_a @ (p - rs["sh"])
                if proj > 0.75 * rs["d_arm"]:
                    f_el = smoothstep(0.75 * rs["d_arm"], 1.12 * rs["d_arm"], proj) * w_arm
                    q_f = q_id.slerp(rs["q_fore"], f_el)
                    p_rot = rs["el_new"] + q_f @ (p_rot - rs["el_new"])
                p = p_rot
        elif zf < 0.495 and abs(p.x) > 0.002:
            l_side = "Left" if p.x < 0.0 else "Right"
            rs = rig_side[l_side]
            med = smoothstep(0.0, 0.035, abs(p.x))
            w_leg = smoothstep(0.495, 0.405, zf) * med
            if w_leg > 1e-4:
                q_l = q_id.slerp(rs["q_leg"], w_leg)
                p = rs["hp"] + q_l @ (p - rs["hp"])
                if zf < 0.085:
                    w_ft = smoothstep(0.085, 0.035, zf) * w_leg
                    q_f = q_id.slerp(rs["q_foot_fix"], w_ft)
                    p = rs["ak_new"] + q_f @ (p - rs["ak_new"])
        v.co = p
    mesh_obj.data.update()

    apply_smooth_region(
        mesh_obj,
        lambda p: max(
            smoothstep(0.68 * norm_h, 0.74 * norm_h, p.z)
            * (1.0 - smoothstep(0.79 * norm_h, 0.84 * norm_h, p.z))
            * smoothstep(0.10, 0.15, abs(p.x))
            * (1.0 - smoothstep(0.20, 0.27, abs(p.x))),
            smoothstep(0.39 * norm_h, 0.44 * norm_h, p.z)
            * (1.0 - smoothstep(0.48 * norm_h, 0.53 * norm_h, p.z))
            * (1.0 - smoothstep(0.09, 0.17, abs(p.x))),
        ),
        iterations=5,
        factor=0.24,
    )

    arm_joints = {}
    extra_pts = []
    for side in ("Left", "Right"):
        rs = rig_side[side]
        sh_p = rs["sh"].copy()
        el_p = rs["el_new"].copy()
        wr_p = rs["wr_new"].copy()
        hd_p = rs["hand_new"].copy()
        arm_joints[side] = {"shoulder": sh_p, "elbow": el_p, "wrist": wr_p, "hand_tip": hd_p}
        extra_pts.extend((sh_p, el_p, wr_p, hd_p))

    normalize_mesh_to_height(mesh_obj, spec["height"], extra_points=extra_pts)
    return arm_side, sh_weights, arm_joints


# ---------------------------------------------------------------------------
# UV Rasterizer & Two-Material Couture Studio PBR Pipeline
# ---------------------------------------------------------------------------

def dilate_float_map(arr_f, valid_mask, passes=6):
    out = arr_f.copy()
    mask = valid_mask.copy()
    is_2d = (out.ndim == 2)
    for _ in range(passes):
        padded = np.pad(out, 1, mode="edge") if is_2d else np.pad(out, ((1, 1), (1, 1), (0, 0)), mode="edge")
        acc = np.zeros_like(out)
        mpad = np.pad(mask, 1, mode="constant", constant_values=False)
        cnt = np.zeros(mask.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sy = slice(1 + dy, 1 + dy + mask.shape[0])
            sx = slice(1 + dx, 1 + dx + mask.shape[1])
            nm = mpad[sy, sx]
            acc += padded[sy, sx] * (nm if is_2d else nm[..., None])
            cnt += nm.astype(np.float32)
        fill = (~mask) & (cnt > 0)
        if not np.any(fill):
            break
        if is_2d:
            out[fill] = acc[fill] / cnt[fill]
        else:
            out[fill] = acc[fill] / cnt[fill, None]
        mask[fill] = True
    return out, mask


def rasterize_uv_attributes(mesh_obj, tex_size):
    me = mesh_obj.data
    me.update()
    uv_layer = me.uv_layers.active
    if not uv_layer:
        raise RuntimeError("Mesh has no active UV layer")

    pos_map = np.zeros((tex_size, tex_size, 3), dtype=np.float32)
    valid_map = np.zeros((tex_size, tex_size), dtype=bool)
    nrm_map = np.zeros((tex_size, tex_size, 3), dtype=np.float32)
    cav_map = np.zeros((tex_size, tex_size), dtype=np.float32)

    pts = [v.co.copy() for v in me.vertices]
    nrms = [v.normal.copy() for v in me.vertices]

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    cav_vert = np.zeros(len(pts), dtype=np.float32)
    for v in bm.verts:
        if not v.link_edges:
            continue
        avg = Vector((0.0, 0.0, 0.0))
        for e in v.link_edges:
            avg += e.other_vert(v).co
        avg /= len(v.link_edges)
        cav_vert[v.index] = max(-1.0, min(1.0, (avg - v.co).dot(v.normal) * 140.0))
    bm.free()

    uvs = uv_layer.data
    scale = tex_size - 1
    for poly in me.polygons:
        ls = poly.loop_indices
        vi = poly.vertices
        n_v = len(ls)
        if n_v < 3:
            continue
        for k in range(1, n_v - 1):
            i0, i1, i2 = vi[0], vi[k], vi[k + 1]
            l0, l1, l2 = ls[0], ls[k], ls[k + 1]
            p0, p1, p2 = pts[i0], pts[i1], pts[i2]
            u0, v0 = uvs[l0].uv.x * scale, uvs[l0].uv.y * scale
            u1, v1 = uvs[l1].uv.x * scale, uvs[l1].uv.y * scale
            u2, v2 = uvs[l2].uv.x * scale, uvs[l2].uv.y * scale

            umin = max(0, int(math.floor(min(u0, u1, u2))))
            umax = min(tex_size - 1, int(math.ceil(max(u0, u1, u2))))
            vmin = max(0, int(math.floor(min(v0, v1, v2))))
            vmax = min(tex_size - 1, int(math.ceil(max(v0, v1, v2))))
            if umax < umin or vmax < vmin:
                continue

            denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2)
            if abs(denom) < 1e-6:
                continue

            xs = np.arange(umin, umax + 1, dtype=np.float32)[None, :]
            ys = np.arange(vmin, vmax + 1, dtype=np.float32)[:, None]
            w0 = ((v1 - v2) * (xs - u2) + (u2 - u1) * (ys - v2)) / denom
            w1 = ((v2 - v0) * (xs - u2) + (u0 - u2) * (ys - v2)) / denom
            w2 = 1.0 - w0 - w1
            inside = (w0 >= -0.05) & (w1 >= -0.05) & (w2 >= -0.05)
            if not np.any(inside):
                continue

            ww0, ww1, ww2 = w0[inside], w1[inside], w2[inside]
            vy_idx, vx_idx = np.nonzero(inside)
            vy_idx += vmin
            vx_idx += umin
            pos_map[vy_idx, vx_idx, 0] = ww0 * p0.x + ww1 * p1.x + ww2 * p2.x
            pos_map[vy_idx, vx_idx, 1] = ww0 * p0.y + ww1 * p1.y + ww2 * p2.y
            pos_map[vy_idx, vx_idx, 2] = ww0 * p0.z + ww1 * p1.z + ww2 * p2.z
            n0, n1, n2 = nrms[i0], nrms[i1], nrms[i2]
            nrm_map[vy_idx, vx_idx, 0] = ww0 * n0.x + ww1 * n1.x + ww2 * n2.x
            nrm_map[vy_idx, vx_idx, 1] = ww0 * n0.y + ww1 * n1.y + ww2 * n2.y
            nrm_map[vy_idx, vx_idx, 2] = ww0 * n0.z + ww1 * n1.z + ww2 * n2.z
            cav_map[vy_idx, vx_idx] = ww0 * cav_vert[i0] + ww1 * cav_vert[i1] + ww2 * cav_vert[i2]
            valid_map[vy_idx, vx_idx] = True

    pos_map, valid_d = dilate_float_map(pos_map, valid_map, passes=12)
    nrm_map, _ = dilate_float_map(nrm_map, valid_map, passes=12)
    cav_map, _ = dilate_float_map(cav_map, valid_map, passes=12)
    return pos_map, valid_map, valid_d, nrm_map, cav_map


def cut_basewear_and_assign_materials(mesh_obj, spec, arm_side, arm_joints):
    """Cut razor-sharp planar basewear seams on non-arm geometry & assign StudioSkin + StudioBasewear."""
    h = spec["height"]
    family = spec["family"]
    is_w2 = family in ("w2_female", "w2_girl")
    is_girl = family == "w2_girl"
    is_fatman = family == "male_fatman_base"
    scale_h = h / (1.67 if is_w2 else 1.78)
    s_ref = h / 1.67

    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    arm_layer = bm.verts.layers.int.new("arm_tag")
    sh_layer = bm.verts.layers.float.new("sh_weight")
    for v in bm.verts:
        idx = v.index
        side = arm_side[idx] if idx < len(arm_side) else None
        v[arm_layer] = 1 if side == "Left" else (2 if side == "Right" else 0)
        v[sh_layer] = arm_joints["sh_weights"][idx] if idx < len(arm_joints.get("sh_weights", [])) else 0.0

    sh_l = arm_joints["Left"]["shoulder"]
    sh_r = arm_joints["Right"]["shoulder"]
    arm_half_x = 0.5 * (abs(sh_l.x) + abs(sh_r.x))

    def slice_torso(plane_co, plane_no, face_pred):
        faces = [
            f for f in bm.faces
            if all(v[arm_layer] == 0 for v in f.verts) and face_pred(f.calc_center_median())
        ]
        if not faces:
            return
        edges = list({e for f in faces for e in f.edges})
        verts = list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(
            bm,
            geom=faces + edges + verts,
            dist=1e-5,
            plane_co=Vector(plane_co),
            plane_no=Vector(plane_no).normalized(),
        )
        bm.verts.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

    crotch_z_bot = 0.404 * h
    shorts_top_z = 0.556 * h if is_w2 else (0.532 * h if is_fatman else 0.538 * h)
    slice_torso((0.0, 0.0, crotch_z_bot), (0.0, 0.0, 1.0), lambda c: 0.36 * h <= c.z <= 0.46 * h)
    slice_torso(
        (0.0, 0.0, shorts_top_z),
        (0.0, -0.05 if not is_w2 else -0.02, 1.0),
        lambda c: 0.50 * h <= c.z <= 0.60 * h,
    )

    inner_strap_x = 0.056 * s_ref
    outer_strap_top_x = min(arm_half_x * 0.66, 0.104 * s_ref)
    outer_strap_mid_x = min(arm_half_x * 0.84, 0.122 * s_ref)
    top_cap_z = 0.810 * h if is_girl else 0.804 * h
    neck_cut_z = 0.774 * h if is_girl else 0.766 * h

    if is_w2:
        if not is_girl:
            # Sleek, 100%-bust-covering studio bandeau sports top with horizontal under-collarbone & rib hems
            slice_torso((0.0, 0.0, 0.642 * h), (0.0, 0.0, 1.0), lambda c: 0.60 * h <= c.z <= 0.68 * h)
            slice_torso((0.0, 0.0, 0.772 * h), (0.0, 0.0, 1.0), lambda c: 0.73 * h <= c.z <= 0.81 * h)
        else:
            # Modest youth one-piece athletic tank unitard covering chest up to collarbone + sleek clavicle straps
            slice_torso((0.0, 0.0, top_cap_z), (0.0, 0.0, 1.0), lambda c: 0.77 * h <= c.z <= 0.85 * h)
            slice_torso(
                (0.0, 0.0, neck_cut_z),
                (0.0, 0.0, 1.0),
                lambda c: 0.74 * h <= c.z <= 0.81 * h,
            )
            for sign in (-1.0, 1.0):
                slice_torso(
                    (sign * inner_strap_x, 0.0, top_cap_z),
                    (sign, 0.0, 0.0),
                    lambda c, sg=sign: 0.762 * h <= c.z <= 0.830 * h and sg * c.x > 0.015 * s_ref,
                )
                p_top = Vector((sign * outer_strap_top_x, 0.0, top_cap_z))
                p_bot = Vector((sign * outer_strap_mid_x, 0.0, neck_cut_z))
                d = p_top - p_bot
                n_out = Vector((sign * d.z, 0.0, -d.x * sign)).normalized()
                slice_torso(
                    p_top,
                    n_out,
                    lambda c, sg=sign: 0.760 * h <= c.z <= 0.830 * h and sg * c.x > 0.075 * s_ref,
                )

    def is_basewear_face(c):
        if not is_w2:
            above_shorts_top = (-0.05 * c.y + (c.z - shorts_top_z)) > 0.0
            return c.z >= crotch_z_bot and not above_shorts_top
        above_shorts_top = (-0.02 * c.y + (c.z - shorts_top_z)) > 0.0
        in_shorts = c.z >= crotch_z_bot and not above_shorts_top
        if not is_girl:
            return in_shorts or (0.642 * h <= c.z <= 0.772 * h)

        # Girl modest one-piece covers full torso/chest up to 0.774*h + sleek clavicle straps
        if crotch_z_bot <= c.z <= neck_cut_z:
            return True
        if neck_cut_z < c.z <= top_cap_z:
            t = max(0.0, min(1.0, (c.z - neck_cut_z) / max(1e-4, top_cap_z - neck_cut_z)))
            max_x = outer_strap_mid_x * (1.0 - t) + outer_strap_top_x * t
            return inner_strap_x <= abs(c.x) <= max_x
        return False

    for f in bm.faces:
        if any(v[arm_layer] != 0 and v[sh_layer] > 0.35 for v in f.verts):
            f.material_index = 0
        elif is_basewear_face(f.calc_center_median()):
            f.material_index = 1
        else:
            f.material_index = 0
        f.smooth = True

    bm.normal_update()
    offset_m = 0.00045 * s_ref
    for v in bm.verts:
        if v.link_faces and all(f.material_index == 1 for f in v.link_faces):
            v.co += v.normal * offset_m

    # Extract per-face material index & vertex layers BEFORE writing back to mesh
    face_mats = [f.material_index for f in bm.faces]
    bm.verts.ensure_lookup_table()
    new_arm_side = []
    new_sh_w = []
    for v in bm.verts:
        tag = v[arm_layer]
        new_arm_side.append("Left" if tag == 1 else ("Right" if tag == 2 else None))
        new_sh_w.append(float(v[sh_layer]))

    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()

    # Smart UV project once on final topology
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = mesh_obj
    mesh_obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.015)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Bake white-normalized anatomical dermal shading map for StudioSkin
    tex_size = 512
    pos_map, valid_map, valid_d, nrm_map, cav_map = rasterize_uv_attributes(mesh_obj, tex_size)
    px = pos_map[..., 0] / scale_h
    py = pos_map[..., 1] / scale_h
    pz = pos_map[..., 2] / h
    nz = nrm_map[..., 2]

    img_rgb = np.full((tex_size, tex_size, 3), 0.965, dtype=np.float32)
    ao_term = np.clip(cav_map, 0.0, 1.0) * 0.055
    top_fill = np.clip(nz, -0.3, 1.0) * 0.020
    tone_mod = (1.0 - ao_term + top_fill)[..., None]
    img_rgb[valid_d] = np.clip(img_rgb[valid_d] * tone_mod[valid_d], 0.0, 1.0)

    head_pts = [v.co for v in mesh_obj.data.vertices if v.co.z > 0.87 * h]
    head_cy = (sum(p.y for p in head_pts) / max(1, len(head_pts))) / scale_h
    front_face = valid_d & (pz >= 0.86) & (py < head_cy - 0.010)
    ff = front_face.astype(np.float32)

    cheek_m = ff * np.exp(-((pz - 0.922) / 0.018) ** 2) * np.exp(-((abs(px) - 0.032) / 0.022) ** 2)
    img_rgb[..., 0] = np.clip(img_rgb[..., 0] + 0.022 * cheek_m, 0.0, 1.0)
    img_rgb[..., 1] = np.clip(img_rgb[..., 1] - 0.014 * cheek_m, 0.0, 1.0)
    img_rgb[..., 2] = np.clip(img_rgb[..., 2] - 0.020 * cheek_m, 0.0, 1.0)

    brow_z = 0.946 if is_fatman else (0.942 if is_w2 else 0.944)
    eye_z = 0.933 if is_w2 else 0.934
    eye_x = 0.026 if is_w2 else (0.031 if is_fatman else 0.028)
    mouth_z = 0.896 if is_fatman else (0.895 if is_w2 else 0.894)

    brow_m = ff * np.exp(-((pz - brow_z) / 0.0045) ** 2) * np.exp(-((abs(px) - eye_x) / 0.015) ** 2) * 0.22
    eye_m = ff * np.exp(-((pz - eye_z) / 0.0040) ** 2) * np.exp(-((abs(px) - eye_x) / 0.011) ** 2) * 0.16
    lip_m = ff * np.exp(-((pz - mouth_z) / 0.0055) ** 2) * np.exp(-(px / 0.020) ** 2) * 0.24

    img_rgb[..., 0] *= (1.0 - brow_m * 0.9 - eye_m * 0.85 - lip_m * 0.35)
    img_rgb[..., 1] *= (1.0 - brow_m * 1.0 - eye_m * 0.95 - lip_m * 1.00)
    img_rgb[..., 2] *= (1.0 - brow_m * 1.05 - eye_m * 1.00 - lip_m * 1.05)

    img_rgb, _ = dilate_float_map(img_rgb, valid_d, passes=8)

    # IMPORTANT: Set colorspace BEFORE writing pixels in Blender 5.2!
    cimg = bpy.data.images.new(f"{spec['source']}_StudioDermal", width=tex_size, height=tex_size, alpha=False)
    cimg.colorspace_settings.name = "sRGB"
    rgba = np.ones((tex_size, tex_size, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(img_rgb, 0.0, 1.0)
    cimg.pixels.foreach_set(rgba.ravel())
    cimg.update()
    cimg.pack()

    skin_lin = hex_to_linear_rgb(spec["skin_hex"])
    mat_skin = bpy.data.materials.new("StudioSkin")
    mat_skin.use_nodes = True
    mat_skin.use_backface_culling = True
    nt = mat_skin.node_tree
    nt.nodes.clear()
    out_s = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf_s = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf_s.inputs["Roughness"].default_value = 0.64
    bsdf_s.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf_s.inputs:
        bsdf_s.inputs["Specular IOR Level"].default_value = 0.28
    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = cimg
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    mix.inputs["B"].default_value = (skin_lin[0], skin_lin[1], skin_lin[2], 1.0)
    nt.links.new(tex_col.outputs["Color"], mix.inputs["A"])
    nt.links.new(mix.outputs["Result"], bsdf_s.inputs["Base Color"])
    nt.links.new(bsdf_s.outputs["BSDF"], out_s.inputs["Surface"])

    mat_wear = bpy.data.materials.new("StudioBasewear")
    mat_wear.use_nodes = True
    mat_wear.use_backface_culling = True
    ntw = mat_wear.node_tree
    ntw.nodes.clear()
    out_w = ntw.nodes.new("ShaderNodeOutputMaterial")
    bsdf_w = ntw.nodes.new("ShaderNodeBsdfPrincipled")
    wr_col = spec["basewear_rgb"]
    bsdf_w.inputs["Base Color"].default_value = (wr_col[0], wr_col[1], wr_col[2], 1.0)
    bsdf_w.inputs["Roughness"].default_value = 0.86
    bsdf_w.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf_w.inputs:
        bsdf_w.inputs["Specular IOR Level"].default_value = 0.18
    ntw.links.new(bsdf_w.outputs["BSDF"], out_w.inputs["Surface"])

    mesh_obj.data.materials.clear()
    mesh_obj.data.materials.append(mat_skin)
    mesh_obj.data.materials.append(mat_wear)
    # Assign face material indices AFTER materials slots are created (clear() wipes indices!)
    for poly, mi in zip(mesh_obj.data.polygons, face_mats):
        poly.material_index = mi
        poly.use_smooth = True
    mesh_obj.data.update()

    return new_arm_side, new_sh_w


# ---------------------------------------------------------------------------
# Anatomical Landmark Armature & Smooth Wide-Blend Skinning
# ---------------------------------------------------------------------------

def measure_posed_landmarks(mesh_obj, pts, spec):
    h = spec["height"]
    family = spec["family"]
    is_w2 = family in ("w2_female", "w2_girl")
    is_fatman = family == "male_fatman_base"
    scale_h = h / (1.67 if is_w2 else 1.78)
    s_fem = h / 1.67
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    cx = (bmin.x + bmax.x) * 0.5

    def centroid(pred, fallback):
        sel = [p for p in pts if pred(p)]
        return sum(sel, Vector((0, 0, 0))) / len(sel) if sel else Vector(fallback)

    torso_mid = centroid(lambda p: 0.55 * h <= p.z <= 0.72 * h and abs(p.x) < 0.10 * s_fem, (cx, 0.0, 0.64 * h))
    cy_torso = torso_mid.y

    pelvis_c = centroid(lambda p: 0.46 * h <= p.z <= 0.52 * h and abs(p.x) < 0.12 * s_fem, (cx, cy_torso, 0.49 * h))
    spine_c = centroid(lambda p: 0.58 * h <= p.z <= 0.64 * h and abs(p.x) < 0.10 * s_fem, (cx, cy_torso, 0.61 * h))
    chest_c = centroid(lambda p: 0.72 * h <= p.z <= 0.77 * h and abs(p.x) < 0.10 * s_fem, (cx, cy_torso, 0.75 * h))
    neck_c = centroid(lambda p: 0.81 * h <= p.z <= 0.85 * h and abs(p.x) < 0.08 * s_fem, (cx, cy_torso, 0.83 * h))
    head_c = centroid(lambda p: p.z >= 0.89 * h, (cx, cy_torso, 0.93 * h))

    joints = {
        "torso_cy": cy_torso,
        "hips": Vector((0.0, pelvis_c.y, 0.48 * h)),
        "spine": Vector((0.0, spine_c.y, 0.59 * h)),
        "chest": Vector((0.0, chest_c.y, 0.71 * h)),
        "neck": Vector((0.0, neck_c.y, 0.81 * h)),
        "head": Vector((0.0, head_c.y, 0.875 * h)),
        "head_top": Vector((0.0, head_c.y, 0.975 * h)),
    }

    max_axilla = 0.175 * s_fem if is_w2 else (0.228 * scale_h if is_fatman else 0.192 * scale_h)
    for side, sign in (("Left", -1), ("Right", 1)):
        hip_j = centroid(
            lambda p, s=sign, ax=max_axilla: 0.44 * h <= p.z <= 0.48 * h and 0.02 * h <= s * p.x <= ax,
            (sign * 0.08 * scale_h, pelvis_c.y, 0.465 * h),
        )
        knee_j = centroid(
            lambda p, s=sign: 0.26 * h <= p.z <= 0.30 * h and 0.008 * s_fem < s * p.x < 0.18 * s_fem,
            (hip_j.x * 0.92, hip_j.y, 0.28 * h),
        )
        ankle_j = centroid(
            lambda p, s=sign: 0.04 * h <= p.z <= 0.075 * h and 0.006 * s_fem < s * p.x < 0.15 * s_fem,
            (knee_j.x * 0.92, knee_j.y, 0.055 * h),
        )
        foot_front = centroid(
            lambda p, s=sign: p.z < 0.03 * h and p.y < ankle_j.y - 0.05 * s_fem and s * p.x > 0.004,
            (ankle_j.x, ankle_j.y - 0.11 * s_fem, 0.015 * h),
        )
        toe_end = Vector((foot_front.x, foot_front.y - 0.045 * s_fem, 0.012 * h))

        joints[side] = {
            "hip": hip_j,
            "knee": knee_j,
            "ankle": ankle_j,
            "foot": foot_front,
            "toe": toe_end,
            "axilla_x": max_axilla,
        }

    return joints


def make_armature_from_landmarks(joints):
    bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0))
    armature = bpy.context.object
    armature.name = "BerryStudioHumanoid"
    armature.data.name = "BerryStudioHumanoid"
    eb = armature.data.edit_bones
    eb.remove(eb[0])

    def add_b(name, head, tail, parent=None):
        b = eb.new(name)
        b.head = head
        b.tail = tail
        b.parent = parent
        b.align_roll(Vector((0.0, -1.0, 0.0)))
        return b

    hips = add_b("Hips", joints["hips"], joints["spine"])
    spine = add_b("Spine", hips.tail, joints["chest"], hips)
    chest = add_b("Chest", spine.tail, joints["neck"], spine)
    neck = add_b("Neck", chest.tail, joints["head"], chest)
    add_b("Head", neck.tail, joints["head_top"], neck)

    for side in ("Left", "Right"):
        j = joints[side]
        arm = add_b(f"{side}Arm", j["shoulder"], j["elbow"], chest)
        fore = add_b(f"{side}ForeArm", j["elbow"], j["wrist"], arm)
        add_b(f"{side}Hand", j["wrist"], j["hand_tip"], fore)

        upleg = add_b(f"{side}UpLeg", j["hip"], j["knee"], hips)
        leg = add_b(f"{side}Leg", j["knee"], j["ankle"], upleg)
        foot = add_b(f"{side}Foot", j["ankle"], j["foot"], leg)
        add_b(f"{side}ToeBase", j["foot"], j["toe"], foot)

    bpy.ops.object.mode_set(mode="OBJECT")
    return armature


def bind_mesh_partitioned(mesh_obj, armature, pts, arm_side, joints, spec, sh_weights):
    """Assign smooth A-pose vertex skin weights with wide deltoid/axilla smoothing."""
    for poly in mesh_obj.data.polygons:
        poly.use_smooth = True

    mesh_obj.parent = armature
    mod = mesh_obj.modifiers.new(name="BerryStudio Armature", type="ARMATURE")
    mod.object = armature

    h = spec["height"]
    groups = {bone.name: mesh_obj.vertex_groups.new(name=bone.name) for bone in armature.data.bones}
    bone_names = list(groups.keys())
    bone_idx = {b: i for i, b in enumerate(bone_names)}

    jL, jR = joints["Left"], joints["Right"]
    z_hips = joints["hips"].z
    z_spine = joints["spine"].z
    z_chest = joints["chest"].z
    z_neck = joints["neck"].z
    z_head = joints["head"].z

    arm_axes = {}
    for side in ("Left", "Right"):
        js = joints[side]
        sh, el, wr = js["shoulder"], js["elbow"], js["wrist"]
        u_arm = (el - sh).normalized()
        u_fore = (wr - el).normalized()
        arm_axes[side] = (sh, el, wr, u_arm, u_fore, max(0.028, (el - sh).length * 0.16), max(0.022, (wr - el).length * 0.16))

    n_verts = len(pts)
    weights = np.zeros((n_verts, len(bone_names)), dtype=np.float32)

    for idx, p in enumerate(pts):
        w_map = {}
        side = arm_side[idx]
        if side is not None:
            sh, el, wr, u_arm, u_fore, b_el, b_wr = arm_axes[side]
            w_sh = sh_weights[idx]
            d_elbow = (p - el).dot(u_arm)
            d_wrist = (p - wr).dot(u_fore)
            w_hand = smoothstep(-b_wr, b_wr, d_wrist)
            w_fore = smoothstep(-b_el, b_el, d_elbow) * (1.0 - w_hand)
            w_arm = max(0.0, 1.0 - w_fore - w_hand)

            w_map["Chest"] = 1.0 - w_sh
            w_map[f"{side}Arm"] = w_sh * w_arm
            w_map[f"{side}ForeArm"] = w_sh * w_fore
            w_map[f"{side}Hand"] = w_sh * w_hand
        elif p.z < z_hips + 0.03 * h:
            l_side = "Left" if p.x < 0.0 else "Right"
            js = jL if l_side == "Left" else jR
            pelv_blend = smoothstep(z_hips - 0.05 * h, z_hips + 0.03 * h, p.z)
            med_x = smoothstep(0.0, 0.035, abs(p.x))
            w_pelv = max(pelv_blend, 1.0 - med_x) if p.z > 0.42 * h else pelv_blend
            w_leg_total = 1.0 - w_pelv

            knee_z = js["knee"].z
            ankle_z = js["ankle"].z
            toe_y = js["foot"].y

            w_toe = (1.0 - smoothstep(toe_y - 0.015, toe_y + 0.025, p.y)) * (1.0 if p.z < ankle_z + 0.02 else 0.0)
            w_foot = smoothstep(ankle_z + 0.025, ankle_z - 0.025, p.z) * (1.0 - w_toe)
            w_shin = smoothstep(knee_z + 0.045, knee_z - 0.045, p.z) * (1.0 - w_foot - w_toe)
            w_thigh = max(0.0, 1.0 - w_shin - w_foot - w_toe)

            w_map["Hips"] = w_pelv
            w_map[f"{l_side}UpLeg"] = w_leg_total * w_thigh
            w_map[f"{l_side}Leg"] = w_leg_total * w_shin
            w_map[f"{l_side}Foot"] = w_leg_total * w_foot
            w_map[f"{l_side}ToeBase"] = w_leg_total * w_toe
        else:
            if p.z < z_spine:
                f = smoothstep(z_hips, z_spine, p.z)
                w_map["Hips"] = 1.0 - f
                w_map["Spine"] = f
            elif p.z < z_chest:
                f = smoothstep(z_spine, z_chest, p.z)
                w_map["Spine"] = 1.0 - f
                w_map["Chest"] = f
            elif p.z < z_neck:
                f = smoothstep(z_chest, z_neck, p.z)
                w_map["Chest"] = 1.0 - f
                w_map["Neck"] = f
            elif p.z < z_head:
                f = smoothstep(z_neck, z_head, p.z)
                w_map["Neck"] = 1.0 - f
                w_map["Head"] = f
            else:
                w_map["Head"] = 1.0

        for name, val in w_map.items():
            if val > 1e-4:
                weights[idx, bone_idx[name]] = val

    # 6 passes of topological weight smoothing across ANY joint transition boundary
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    nbrs = [[e.other_vert(v).index for e in v.link_edges] for v in bm.verts]
    bm.free()

    for _ in range(8):
        next_w = weights.copy()
        for i in range(n_verts):
            nb = nbrs[i]
            if not nb:
                continue
            avg = np.mean(weights[nb], axis=0)
            diff = float(np.max(np.abs(avg - weights[i])))
            if diff > 0.006:
                next_w[i] = weights[i] * 0.50 + avg * 0.50
        weights = next_w

    for idx in range(n_verts):
        row = weights[idx]
        top_ids = np.argsort(row)[::-1][:4]
        vals = [(int(bi), float(row[bi])) for bi in top_ids if row[bi] > 1e-4]
        tot = sum(v for _, v in vals) or 1.0
        for bi, val in vals:
            groups[bone_names[bi]].add([idx], val / tot, "REPLACE")


def add_walk_action(armature):
    bpy.context.view_layer.objects.active = armature
    armature.select_set(True)
    bpy.ops.object.mode_set(mode="POSE")
    action = bpy.data.actions.new("Walk")
    armature.animation_data_create()
    armature.animation_data.action = action

    keyframes = ((1, 0.0), (8, 1.0), (15, 0.0), (23, -1.0), (30, 0.0))
    for frame, s in keyframes:
        leg_amp = math.radians(15.0)
        arm_amp = math.radians(12.0)
        for name, angle in (
            ("LeftUpLeg", s * leg_amp),
            ("RightUpLeg", -s * leg_amp),
            ("LeftLeg", max(0.0, -s) * math.radians(18.0)),
            ("RightLeg", max(0.0, s) * math.radians(18.0)),
            ("LeftArm", -s * arm_amp),
            ("RightArm", s * arm_amp),
            ("LeftForeArm", max(0.0, -s) * math.radians(8.0)),
            ("RightForeArm", max(0.0, s) * math.radians(8.0)),
        ):
            pb = armature.pose.bones[name]
            pb.rotation_mode = "XYZ"
            pb.rotation_euler.x = angle
            pb.keyframe_insert(data_path="rotation_euler", frame=frame)

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.scene.frame_start = 1
    bpy.context.scene.frame_end = 30
    bpy.context.scene.frame_set(1)


def prepare_asset(root, asset_id):
    spec = PRESET_SPECS[asset_id]
    src_path = root / "Manniquin" / spec["source"]
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(src_path))
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"{asset_id}: no mesh in {src_path}")

    mesh_obj = meshes[0]
    mesh_obj.name = f"Body_{asset_id}"
    bpy.context.view_layer.objects.active = mesh_obj
    mesh_obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    rot_deg = spec.get("rot_deg", 0.0)
    if abs(rot_deg) > 1e-4:
        mesh_obj.rotation_mode = "XYZ"
        mesh_obj.rotation_euler = (0.0, 0.0, math.radians(rot_deg))
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    strip_frac = 0.025 if spec["source"] == "W2.glb" else 0.0
    strip_stand_and_keep_largest(mesh_obj, strip_frac=strip_frac)

    dec_ratio = spec["decimate"]
    if dec_ratio < 0.99:
        dec = mesh_obj.modifiers.new("Decimate", "DECIMATE")
        dec.ratio = dec_ratio
        bpy.ops.object.modifier_apply(modifier=dec.name)

    mesh_obj.select_set(False)

    arm_side, sh_weights, arm_joints = normalize_apose_and_proportions(mesh_obj, spec)
    arm_joints["sh_weights"] = sh_weights
    arm_side, sh_weights = cut_basewear_and_assign_materials(mesh_obj, spec, arm_side, arm_joints)

    pts = [v.co.copy() for v in mesh_obj.data.vertices]
    joints = measure_posed_landmarks(mesh_obj, pts, spec)
    for side in ("Left", "Right"):
        for k, pt in arm_joints[side].items():
            joints[side][k] = pt

    for poly in mesh_obj.data.polygons:
        poly.use_smooth = True

    return mesh_obj, spec, pts, arm_side, joints, sh_weights


def export_glb(filepath, with_animations=False):
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        export_image_format="JPEG",
        export_jpeg_quality=92,
        export_animations=with_animations,
        export_nla_strips=False,
        export_all_influences=True,
        export_shared_accessors=True,
        export_yup=True,
    )


def build_asset(root, rigged_dir, static_dir, asset_id, skip_static=False):
    mesh_obj, spec, pts, arm_side, joints, sh_weights = prepare_asset(root, asset_id)

    if not skip_static and static_dir is not None:
        static_path = static_dir / f"{asset_id}.glb"
        export_glb(static_path, with_animations=False)
        print(f"STATIC  {asset_id} -> {static_path} ({static_path.stat().st_size // 1024} KB)")

    armature = make_armature_from_landmarks(joints)
    bind_mesh_partitioned(mesh_obj, armature, pts, arm_side, joints, spec, sh_weights)
    add_walk_action(armature)

    rigged_path = rigged_dir / f"{asset_id}.glb"
    export_glb(rigged_path, with_animations=True)
    size_kb = rigged_path.stat().st_size // 1024
    arm_verts = sum(1 for s in arm_side if s is not None)
    wear_polys = sum(1 for p in mesh_obj.data.polygons if p.material_index == 1)
    print(f"RIGGED  {asset_id} -> {rigged_path} ({size_kb} KB, verts={len(pts)}, armVerts={arm_verts}, wearPolys={wear_polys}, shX=[{joints['Left']['shoulder'].x:.3f},{joints['Right']['shoulder'].x:.3f}])")


def main():
    args = parse_args()
    root = Path(__file__).resolve().parents[1]
    rigged_dir = root / args.output
    static_dir = root / args.static_dir if args.static_dir else None
    subset = [s.strip() for s in args.only.split(",") if s.strip()] if args.only else list(ASSETS)
    for asset_id in subset:
        if asset_id not in PRESET_SPECS:
            raise KeyError(f"Unknown asset preset: {asset_id}")
        build_asset(root, rigged_dir, static_dir, asset_id, skip_static=args.skip_static)


if __name__ == "__main__":
    main()
