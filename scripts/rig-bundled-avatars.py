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
import os
import shutil
import sys
import tempfile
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
        "skin_hex": "#e2af92",
        "basewear_rgb": (0.042, 0.048, 0.066),
        "modest_youth": False,
        "curvy": False,
        "head_scale": 1.01,
        "head_width_mult": 0.89,
        "head_depth_mult": 0.91,
        "bust_y_scale": 0.93,
        "waist_x_scale": 0.86,
        "waist_y_scale": 0.90,
        "hip_x_scale": 0.85,
        "hip_y_scale": 0.90,
        "quad_flare_scale": 0.68,
        "calf_scale": 0.94,
        "ankle_x_frac": 0.052,
        "arm_out": 0.16,
        "decimate": 0.36,
    },
    "woman_curvy": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.70,
        "family": "w2_female",
        "skin_hex": "#cf9574",
        "basewear_rgb": (0.042, 0.048, 0.066),
        "modest_youth": False,
        "curvy": True,
        "head_scale": 1.01,
        "head_width_mult": 0.90,
        "head_depth_mult": 0.92,
        "bust_y_scale": 1.03,
        "waist_x_scale": 0.90,
        "waist_y_scale": 0.95,
        "hip_x_scale": 0.95,
        "hip_y_scale": 0.97,
        "quad_flare_scale": 0.73,
        "calf_scale": 0.98,
        "ankle_x_frac": 0.055,
        "arm_out": 0.17,
        "decimate": 0.36,
    },
    "girl": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.34,
        "family": "w2_girl",
        "skin_hex": "#e8baa0",
        "basewear_rgb": (0.038, 0.052, 0.088),
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.11,
        "head_width_mult": 0.90,
        "head_depth_mult": 0.91,
        "bust_flatten": 0.72,
        "waist_x_scale": 0.84,
        "waist_y_scale": 0.87,
        "hip_x_scale": 0.78,
        "hip_y_scale": 0.82,
        "quad_flare_scale": 0.67,
        "calf_scale": 0.92,
        "ankle_x_frac": 0.050,
        "arm_out": 0.15,
        "decimate": 0.36,
    },
    "girl2": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.18,
        "family": "w2_girl",
        "skin_hex": "#dda88b",
        "basewear_rgb": (0.044, 0.058, 0.096),
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.16,
        "head_width_mult": 0.91,
        "head_depth_mult": 0.92,
        "bust_flatten": 0.78,
        "waist_x_scale": 0.85,
        "waist_y_scale": 0.89,
        "hip_x_scale": 0.76,
        "hip_y_scale": 0.81,
        "quad_flare_scale": 0.67,
        "calf_scale": 0.92,
        "ankle_x_frac": 0.050,
        "arm_out": 0.15,
        "decimate": 0.36,
    },
    "girl3": {
        "source": "W2.glb",
        "rot_deg": 0.0,
        "height": 1.52,
        "family": "w2_girl",
        "skin_hex": "#cf9477",
        "basewear_rgb": (0.036, 0.048, 0.080),
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.06,
        "head_width_mult": 0.90,
        "head_depth_mult": 0.91,
        "bust_flatten": 0.62,
        "waist_x_scale": 0.84,
        "waist_y_scale": 0.88,
        "hip_x_scale": 0.81,
        "hip_y_scale": 0.85,
        "quad_flare_scale": 0.68,
        "calf_scale": 0.94,
        "ankle_x_frac": 0.051,
        "arm_out": 0.15,
        "decimate": 0.36,
    },
    "man": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.78,
        "family": "male_boy_base",
        "adult_male": True,
        "skin_hex": "#d19a7c",
        "basewear_rgb": (0.038, 0.044, 0.062),
        "modest_youth": False,
        "head_scale": 0.97,
        "head_width_mult": 0.98,
        "head_depth_mult": 1.00,
        "chest_flare": 1.06,
        "ankle_x_frac": 0.051,
        "arm_out": 0.16,
        "decimate": 0.34,
    },
    "fatman": {
        "source": "FatMan.glb",
        "rot_deg": 0.0,
        "height": 1.78,
        "family": "male_fatman_base",
        "skin_hex": "#c28a6c",
        "basewear_rgb": (0.038, 0.044, 0.062),
        "modest_youth": False,
        "head_scale": 1.02,
        "head_width_mult": 0.93,
        "head_depth_mult": 0.98,
        "quad_flare_scale": 0.80,
        "chest_flare": 1.0,
        "ankle_x_frac": 0.062,
        "arm_out": 0.18,
        "decimate": 0.32,
    },
    "boy": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.36,
        "family": "male_boy_base",
        "skin_hex": "#dba78a",
        "basewear_rgb": (0.044, 0.052, 0.076),
        "modest_youth": False,
        "head_scale": 1.10,
        "chest_flare": 0.94,
        "ankle_x_frac": 0.052,
        "arm_out": 0.15,
        "decimate": 0.34,
    },
    "boy2": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.54,
        "family": "male_boy_base",
        "skin_hex": "#ca9374",
        "basewear_rgb": (0.040, 0.048, 0.070),
        "modest_youth": False,
        "head_scale": 1.04,
        "chest_flare": 0.97,
        "ankle_x_frac": 0.051,
        "arm_out": 0.15,
        "decimate": 0.34,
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
        # True anatomical glenoid/axilla plane strictly lateral to medial trapezius so scapula/traps stay torso
        p_collar = Vector((sign * (abs(sh.x) + 0.004), sh.y, 0.812 * norm_h))
        p_axilla = Vector((sign * (abs(sh.x) + 0.010), sh.y, 0.748 * norm_h))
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
                if zf < 0.740 and sign * pn.x < wall_x_lo:
                    continue
                if zf >= 0.732 and (pn - p_mid).dot(n_plane) < cut_limit:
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
            (sign * sh_x, 0.01, 0.800 * height),
        )
        sh_band.x = sign * min(abs(sh_band.x), sh_x)
        sh_band.z = (0.802 if is_w2 else (0.798 if is_fatman else 0.800)) * height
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


def straighten_arm_coaxially(mesh_obj, arm_side, side, sh_true, el_raw, wr_raw, norm_h):
    """Straighten bowed upper-arm/forearm cross-sections coaxially from actual proximal arm centroid."""
    pts = [v.co.copy() for v in mesh_obj.data.vertices]
    arm_idxs = [i for i, s in enumerate(arm_side) if s == side]
    if len(arm_idxs) < 20:
        return sh_true, el_raw, wr_raw

    sign = -1.0 if side == "Left" else 1.0
    u_raw = wr_raw - sh_true
    if u_raw.length < 1e-4:
        return sh_true, el_raw, wr_raw
    u_raw.normalize()

    u_clean = Vector((sign * max(0.25, abs(u_raw.x)), 0.0, u_raw.z)).normalized()

    s_vals = [(pts[i] - sh_true).dot(u_raw) for i in arm_idxs]
    d_el = max(0.10, (el_raw - sh_true).dot(u_raw))
    d_wr = max(d_el + 0.10, (wr_raw - sh_true).dot(u_raw))
    s_max = min(d_wr + 0.04, max(s_vals))

    n_bins = 22
    bin_sums = [Vector((0.0, 0.0, 0.0)) for _ in range(n_bins)]
    bin_cnts = [0] * n_bins
    for i, s in zip(arm_idxs, s_vals):
        if s < 0.015 or s > s_max:
            continue
        k = min(n_bins - 1, max(0, int((s / max(1e-4, s_max)) * n_bins)))
        bin_sums[k] += pts[i]
        bin_cnts[k] += 1

    bins = [None] * n_bins
    for k in range(n_bins):
        if bin_cnts[k] >= 2:
            bins[k] = bin_sums[k] / bin_cnts[k]
    bins[0] = sh_true.copy()

    last_k = 0
    for k in range(1, n_bins):
        if bins[k] is not None:
            for j in range(last_k + 1, k):
                t = (j - last_k) / (k - last_k)
                bins[j] = bins[last_k].lerp(bins[k], t)
            last_k = k
    for j in range(last_k + 1, n_bins):
        bins[j] = bins[last_k] + u_raw * ((j - last_k) * (s_max / n_bins))

    def sample_raw_cen(s):
        u_pos = max(0.0, min(n_bins - 1.001, (s / max(1e-4, s_max)) * (n_bins - 1)))
        k0 = int(u_pos)
        f = u_pos - k0
        return bins[k0].lerp(bins[k0 + 1], f)

    s_prox = 0.042 * norm_h
    p_prox = sample_raw_cen(s_prox)
    delta_wr = (p_prox + u_clean * (d_wr - s_prox)) - sample_raw_cen(d_wr)
    for i, s in zip(arm_idxs, s_vals):
        if s <= s_prox:
            continue
        w_str = smoothstep(s_prox, s_prox + 0.055 * norm_h, s)
        if s <= d_wr:
            raw_c = sample_raw_cen(s)
            tgt_c = p_prox + u_clean * (s - s_prox)
            shift = tgt_c - raw_c
        else:
            ext = s - d_wr
            shift = delta_wr + (u_clean - u_raw) * (ext * 0.85)
        mesh_obj.data.vertices[i].co.y += shift.y * w_str
        mesh_obj.data.vertices[i].co.z += shift.z * w_str
        mesh_obj.data.vertices[i].co.x += shift.x * w_str

    mesh_obj.data.update()
    dx_to_sh = max(0.0, (abs(p_prox.x) - abs(sh_true.x)) / max(0.25, abs(u_clean.x)))
    sh_aligned = p_prox - u_clean * dx_to_sh
    sh_aligned.z = max(0.782 * norm_h, min(0.796 * norm_h, sh_aligned.z))
    el_straight = p_prox + u_clean * (d_el - s_prox)
    wr_straight = p_prox + u_clean * (d_wr - s_prox)
    return sh_aligned, el_straight, wr_straight


def normalize_apose_and_proportions(mesh_obj, spec):
    """Sculpt human neck/shoulders/proportions, coaxially straighten arms & rig in canonical 28-deg A-pose."""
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

    torso_mid_pts = [v.co for v in mesh_obj.data.vertices if 0.55 * norm_h <= v.co.z <= 0.72 * norm_h and abs(v.co.x) < 0.10]
    torso_cy = sum(p.y for p in torso_mid_pts) / max(1, len(torso_mid_pts))
    hip_mid_pts = [v.co for v in mesh_obj.data.vertices if 0.44 * norm_h <= v.co.z <= 0.54 * norm_h and abs(v.co.x) < 0.14]
    hip_cy = sum(p.y for p in hip_mid_pts) / max(1, len(hip_mid_pts))

    sternum_y_64 = min((v.co.y for v in mesh_obj.data.vertices if abs(v.co.z - 0.64 * norm_h) < 0.015 and abs(v.co.x) < 0.025), default=-0.128)
    sternum_y_76 = min((v.co.y for v in mesh_obj.data.vertices if abs(v.co.z - 0.76 * norm_h) < 0.015 and abs(v.co.x) < 0.025), default=-0.138)

    occiput_pts = []
    for v in mesh_obj.data.vertices:
        zf0 = v.co.z / norm_h
        if 0.915 <= zf0 <= 0.960 and abs(v.co.x) < 0.055:
            hf0 = smoothstep(0.845, 0.892, zf0)
            sy0 = 1.0 + (h_d_mult * h_sc - 1.0) * hf0
            occiput_pts.append(head_cy + (v.co.y - head_cy) * sy0)
    occiput_y = max(occiput_pts) if occiput_pts else (head_cy + 0.105)
    nape_hollow_y = occiput_y - (0.044 if is_fatman else 0.036)
    thoracic_cap_y = occiput_y + (0.034 if is_fatman else 0.020)

    r_neck = 0.046 if is_w2 else (0.057 if is_fatman else 0.053)
    jaw_safe_x = 0.068 if is_w2 else (0.078 if is_fatman else 0.072)
    neck_cy = head_cy + 0.012
    trap_start_zf = 0.836 if is_fatman else 0.834
    acrom_x = 0.152 if is_w2 else (0.190 if is_fatman else 0.168)
    ax_x_lo = 0.122 if is_w2 else (0.155 if is_fatman else 0.134)
    ax_x_hi = 0.210 if is_w2 else (0.260 if is_fatman else 0.228)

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
            zf = z / norm_h

        # Sculpt human neck cylinder, de-hunch posterior traps & round outer deltoid continuously
        if 0.742 < zf < 0.922 and abs(x) < 0.355:
            # 1) Ease posterior upper-back/neck hump cleanly into anatomical nape hollow under occiput
            if not is_arm and abs(x) < ax_x_hi and 0.745 < zf < 0.920:
                t_hollow = 1.0 - smoothstep(0.755, 0.865, zf)
                skull_release = smoothstep(0.892, 0.918, zf)
                lat_back = smoothstep(r_neck * 1.45, ax_x_hi * 0.92, abs(x))
                y_nape_cap = (
                    nape_hollow_y
                    + (thoracic_cap_y - nape_hollow_y) * max(t_hollow, 0.55 * lat_back)
                    + (occiput_y + 0.018 - nape_hollow_y) * skull_release
                )
                if y > y_nape_cap:
                    back_w = smoothstep(0.745, 0.782, zf) * (1.0 - smoothstep(0.894, 0.920, zf))
                    y = y - (y - y_nape_cap) * 0.96 * back_w

            # 2) Slenderize thick base/posterior neck & carve subtle sub-chin throat separation
            if not is_arm and abs(x) < ax_x_hi and 0.818 < zf < 0.900:
                nape_y_blend = smoothstep(head_cy - 0.010, head_cy + 0.038, y)
                nk_hi_stop = 0.870 + 0.028 * nape_y_blend
                nk_w = smoothstep(0.818, 0.834, zf) * (1.0 - smoothstep(nk_hi_stop - 0.016, nk_hi_stop, zf))
                side_y_gate = smoothstep(head_cy - 0.028, head_cy + 0.022, y)
                lat_x_gate = 1.0 - smoothstep(r_neck * 1.85, r_neck * 2.40, abs(x))
                if abs(x) > r_neck * 0.86 and side_y_gate > 1e-4 and lat_x_gate > 1e-4:
                    nk_pull = (0.72 if is_fatman else 0.50) * side_y_gate * lat_x_gate
                    x = math.copysign(abs(x) - (abs(x) - r_neck * 0.90) * nk_pull * nk_w, x)
                if abs(x) < 0.048 and head_cy - 0.055 < y < head_cy - 0.010 and 0.838 < zf < 0.866:
                    sub_chin = smoothstep(0.838, 0.850, zf) * (1.0 - smoothstep(0.858, 0.868, zf)) * (1.0 - abs(x) / 0.048)
                    y += 0.0055 * sub_chin

            # 3) Continuous 20-deg sloped trapezius + rounded lateral deltoid cap (stops before upper arm)
            in_jaw = (zf > 0.864 and abs(x) < jaw_safe_x and y < head_cy + 0.035)
            if abs(x) > r_neck * 0.94 and not in_jaw and zf < 0.884:
                trap_lat = smoothstep(r_neck * 0.94, r_neck * 1.42, abs(x))
                trap_vert = smoothstep(0.742, 0.778, zf)
                trap_outer_fade = 1.0 - smoothstep(acrom_x - 0.015, acrom_x + 0.032, abs(x))
                dx_clav = min(max(0.0, abs(x) - r_neck), acrom_x - r_neck)
                dx_delt = max(0.0, abs(x) - acrom_x)
                z_cap = (trap_start_zf * norm_h) - 0.364 * dx_clav - 0.68 * dx_delt - 2.4 * (dx_delt * dx_delt)
                if z > z_cap:
                    z = z - (z - z_cap) * 0.92 * trap_lat * trap_vert * trap_outer_fade
                    zf = z / norm_h

        # Lift low sagging underarm/axilla fold (0.722*H -> ~0.752*H) before arm partition/repose
        if not is_arm and 0.706 < zf < 0.772 and ax_x_lo < abs(x) < ax_x_hi:
            ax_w = (
                smoothstep(ax_x_lo, ax_x_lo + 0.028, abs(x))
                * (1.0 - smoothstep(ax_x_hi - 0.028, ax_x_hi, abs(x)))
                * smoothstep(0.706, 0.728, zf)
                * (1.0 - smoothstep(0.752, 0.772, zf))
            )
            if ax_w > 1e-4:
                z += 0.024 * norm_h * ax_w
                zf = z / norm_h

        # Adult male craniofacial distinction for `man` derived from boy.glb
        if spec.get("adult_male") and not is_arm:
            jaw_w = smoothstep(0.865, 0.885, zf) * (1.0 - smoothstep(0.900, 0.922, zf))
            if jaw_w > 1e-4:
                x *= 1.0 + 0.055 * jaw_w
                if y < head_cy - 0.015:
                    y -= 0.0032 * jaw_w * max(0.0, 1.0 - abs(x) / 0.045)
            neck_w = smoothstep(0.808, 0.828, zf) * (1.0 - smoothstep(0.855, 0.880, zf))
            if neck_w > 1e-4:
                x *= 1.0 + 0.065 * neck_w
                y = head_cy + (y - head_cy) * (1.0 + 0.045 * neck_w)

        if is_w2 and not is_arm:
            if 0.865 < zf < 0.945 and y < head_cy:
                jaw_fill = smoothstep(0.868, 0.888, zf) * (1.0 - smoothstep(0.920, 0.945, zf))
                if jaw_fill > 1e-4:
                    x *= 1.0 + 0.085 * jaw_fill * (0.45 + 0.55 * min(1.0, abs(x) / 0.042))
                    cheek_fill = smoothstep(0.014, 0.038, abs(x)) * (1.0 - smoothstep(0.052, 0.072, abs(x)))
                    y -= 0.0052 * jaw_fill * cheek_fill
                    if abs(x) < 0.022 and 0.870 < zf < 0.916:
                        tip_soft = math.exp(-(((zf - 0.892) / 0.016) ** 2))
                        y += 0.0028 * tip_soft * (1.0 - abs(x) / 0.022)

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

            q_sc = spec.get("quad_flare_scale", 1.0)
            if q_sc < 0.999 and 0.245 < zf < 0.565 and abs(x) > 0.025:
                quad_w = smoothstep(0.245, 0.335, zf) * (1.0 - smoothstep(0.485, 0.565, zf))
                leg_cx = 0.095 if x >= 0 else -0.095
                if abs(x) > abs(leg_cx):
                    out_dx = abs(x) - abs(leg_cx)
                    x = math.copysign(abs(leg_cx) + out_dx * (1.0 + (q_sc - 1.0) * quad_w), x)

            if abs(x) > 0.025 and 0.21 < zf < 0.33:
                knee_pinch = math.exp(-(((zf - 0.272) / 0.032) ** 2))
                leg_cx = 0.095 if x >= 0 else -0.095
                x = leg_cx + (x - leg_cx) * (1.0 + 0.070 * knee_pinch)
                y = hip_cy + (y - hip_cy) * (1.0 + 0.048 * knee_pinch)

            c_sc = spec.get("calf_scale", 1.0)
            calf_w = smoothstep(0.065, 0.185, zf) * (1.0 - smoothstep(0.265, 0.345, zf))
            if calf_w > 1e-4 and abs(x) > 0.025:
                leg_cx = 0.095 if x >= 0 else -0.095
                x = leg_cx + (x - leg_cx) * (1.0 + (c_sc - 1.0) * calf_w)
                y = hip_cy + (y - hip_cy) * (1.0 + (c_sc - 1.0) * calf_w * 0.75)

            if 0.10 < zf < 0.35 and abs(x) > 0.022:
                knee_sway = math.exp(-(((zf - 0.255) / 0.075) ** 2))
                y -= 0.010 * knee_sway

        elif not is_w2 and not is_arm:
            chest_flare = spec.get("chest_flare", 1.0)
            if abs(chest_flare - 1.0) > 1e-3 and 0.54 < zf < 0.84 and abs(x) < 0.25:
                cw = smoothstep(0.54, 0.72, zf) * (1.0 - smoothstep(0.79, 0.85, zf))
                x *= 1.0 + (chest_flare - 1.0) * cw * 0.65
                y = torso_cy + (y - torso_cy) * (1.0 + (chest_flare - 1.0) * cw * 0.45)

            q_sc = spec.get("quad_flare_scale", 1.0)
            if q_sc < 0.999 and 0.250 < zf < 0.440 and abs(x) > 0.035:
                quad_w = smoothstep(0.250, 0.320, zf) * (1.0 - smoothstep(0.390, 0.440, zf))
                leg_cx = 0.105 if x >= 0 else -0.105
                x = leg_cx + (x - leg_cx) * (1.0 + (q_sc - 1.0) * quad_w * 0.72)

        v.co = Vector((x, y, z))

    mesh_obj.data.update()

    # Fair out sculpted neck-trapezius slope, full 360-deg nape hollow & lifted axilla gently before arm partitioning
    apply_smooth_region(
        mesh_obj,
        lambda p: max(
            smoothstep(0.745 * norm_h, 0.775 * norm_h, p.z)
            * (1.0 - smoothstep(0.888 * norm_h, 0.908 * norm_h, p.z))
            * (1.0 - smoothstep(ax_x_hi - 0.025, ax_x_hi + 0.015, abs(p.x)))
            * (
                1.0
                - smoothstep(0.858 * norm_h, 0.876 * norm_h, p.z)
                * (1.0 - smoothstep(head_cy - 0.005, head_cy + 0.020, p.y))
            ),
            smoothstep(0.715 * norm_h, 0.742 * norm_h, p.z)
            * (1.0 - smoothstep(0.770 * norm_h, 0.792 * norm_h, p.z))
            * smoothstep(ax_x_lo, ax_x_lo + 0.03, abs(p.x))
            * (1.0 - smoothstep(ax_x_hi - 0.02, ax_x_hi + 0.02, abs(p.x))),
        ),
        iterations=24,
        factor=0.46,
    )

    if is_w2:
        apply_smooth_region(
            mesh_obj,
            lambda p: max(
                0.88 * smoothstep(0.908 * norm_h, 0.922 * norm_h, p.z)
                * (1.0 - smoothstep(0.942 * norm_h, 0.956 * norm_h, p.z))
                * smoothstep(0.010, 0.018, abs(p.x))
                * (1.0 - smoothstep(0.042, 0.056, abs(p.x)))
                * (1.0 if p.y < head_cy - 0.020 else 0.0),
                0.65 * smoothstep(0.865 * norm_h, 0.885 * norm_h, p.z)
                * (1.0 - smoothstep(0.925 * norm_h, 0.948 * norm_h, p.z))
                * smoothstep(0.014, 0.026, abs(p.x))
                * (1.0 - smoothstep(0.055, 0.075, abs(p.x)))
                * (1.0 if p.y < head_cy - 0.010 else 0.0),
                smoothstep(0.625 * norm_h, 0.675 * norm_h, p.z)
                * (1.0 - smoothstep(0.775 * norm_h, 0.815 * norm_h, p.z))
                * (1.0 - smoothstep(0.115, 0.155, abs(p.x)))
                * (1.0 if p.y < torso_cy else 0.0)
                * (0.85 if is_girl else 0.38),
                0.86 * smoothstep(0.090 * norm_h, 0.155 * norm_h, p.z)
                * (1.0 - smoothstep(0.510 * norm_h, 0.570 * norm_h, p.z))
                * (1.0 if abs(p.x) > 0.020 else 0.0),
                0.68 * smoothstep(0.625 * norm_h, 0.665 * norm_h, p.z)
                * (1.0 - smoothstep(0.755 * norm_h, 0.790 * norm_h, p.z))
                * smoothstep(0.16, 0.21, abs(p.x))
                * (1.0 - smoothstep(0.35, 0.41, abs(p.x))),
            ),
            iterations=22,
            factor=0.44,
        )
    elif is_fatman:
        apply_smooth_region(
            mesh_obj,
            lambda p: max(
                0.84 * smoothstep(0.912 * norm_h, 0.924 * norm_h, p.z)
                * (1.0 - smoothstep(0.946 * norm_h, 0.958 * norm_h, p.z))
                * smoothstep(0.011, 0.020, abs(p.x))
                * (1.0 - smoothstep(0.048, 0.062, abs(p.x)))
                * (1.0 if p.y < head_cy - 0.020 else 0.0),
                0.84 * smoothstep(0.085 * norm_h, 0.150 * norm_h, p.z)
                * (1.0 - smoothstep(0.405 * norm_h, 0.455 * norm_h, p.z))
                * (1.0 if abs(p.x) > 0.025 else 0.0),
                0.76 * smoothstep(0.640 * norm_h, 0.685 * norm_h, p.z)
                * (1.0 - smoothstep(0.785 * norm_h, 0.820 * norm_h, p.z))
                * smoothstep(0.18, 0.23, abs(p.x))
                * (1.0 - smoothstep(0.33, 0.39, abs(p.x))),
            ),
            iterations=16,
            factor=0.40,
        )
    else:
        apply_smooth_region(
            mesh_obj,
            lambda p: max(
                0.72 * smoothstep(0.912 * norm_h, 0.924 * norm_h, p.z)
                * (1.0 - smoothstep(0.944 * norm_h, 0.956 * norm_h, p.z))
                * smoothstep(0.010, 0.018, abs(p.x))
                * (1.0 - smoothstep(0.046, 0.058, abs(p.x)))
                * (1.0 if p.y < head_cy - 0.020 else 0.0),
                0.72 * smoothstep(0.640 * norm_h, 0.685 * norm_h, p.z)
                * (1.0 - smoothstep(0.785 * norm_h, 0.820 * norm_h, p.z))
                * smoothstep(0.18, 0.23, abs(p.x))
                * (1.0 - smoothstep(0.33, 0.39, abs(p.x))),
            ),
            iterations=14,
            factor=0.38,
        )

    # Measure lateral upper-chest coronal center & partition arms cleanly at raised glenoid
    st = measure_stance_points(mesh_obj, norm_h, is_w2=is_w2, is_fatman=is_fatman)
    lat_chest_pts = [
        v.co for v in mesh_obj.data.vertices
        if abs(v.co.z - 0.790 * norm_h) < 0.025 * norm_h and 0.09 < abs(v.co.x) < 0.155
    ]
    chest_sh_y = (sum(p.y for p in lat_chest_pts) / max(1, len(lat_chest_pts))) + 0.005

    sh_true_map = {}
    for side, sign in (("Left", -1.0), ("Right", 1.0)):
        sh_x_t = 0.152 if is_w2 else (0.190 if is_fatman else 0.168)
        sh_z_t = (0.790 if is_w2 else (0.788 if is_fatman else 0.790)) * norm_h
        sh_true_map[side] = Vector((sign * sh_x_t, chest_sh_y, sh_z_t))

    arm_side = topological_arm_partition(
        mesh_obj,
        sh_true_map,
        norm_h,
        is_w2=is_w2,
        is_fatman=is_fatman,
    )

    # Straighten raw elbow bows / forearm S-waves coaxially from proximal cross-section
    for side in ("Left", "Right"):
        sh_s, el_s, wr_s = straighten_arm_coaxially(
            mesh_obj,
            arm_side,
            side,
            sh_true_map[side],
            st[side]["elbow"],
            st[side]["wrist"],
            norm_h,
        )
        st[side]["shoulder"] = sh_s
        st[side]["elbow"] = el_s
        st[side]["wrist"] = wr_s

    target_ankle_x = spec.get("ankle_x_frac", 0.054) * norm_h
    # Canonical 28-deg Studio A-Pose bind pose (30-deg on fatman) for clean LBS T-pose & Standing deformation
    arm_out = 0.50 if is_fatman else 0.47
    fore_out = max(0.45, arm_out - 0.02)
    q_id = Quaternion((1.0, 0.0, 0.0, 0.0))

    rig_side = {}
    for side, sign in (("Left", -1), ("Right", 1)):
        s = st[side]
        sh, el, wr = s["shoulder"], s["elbow"], s["wrist"]
        cur_arm = (el - sh).normalized()
        des_arm = Vector((sign * arm_out, -0.015, -math.sqrt(max(0.01, 1.0 - arm_out * arm_out)))).normalized()
        q_arm = cur_arm.rotation_difference(des_arm)
        el_new = sh + q_arm @ (el - sh)
        cur_fore_rot = (q_arm @ (wr - el)).normalized()
        des_fore = Vector((sign * fore_out, -0.025, -math.sqrt(max(0.01, 1.0 - fore_out * fore_out)))).normalized()
        q_fore = cur_fore_rot.rotation_difference(des_fore)
        wr_new = el_new + q_fore @ (q_arm @ (wr - el))
        hand_new = wr_new + (wr_new - el_new).normalized() * max(0.08, (wr_new - el_new).length * 0.44)

        hp, ak = s["hip"], s["ankle"]
        des_ak = Vector((sign * target_ankle_x, ak.y, ak.z))
        q_leg = (ak - hp).normalized().rotation_difference((des_ak - hp).normalized())
        ak_new = hp + q_leg @ (ak - hp)

        p_collar = Vector((sign * (abs(sh.x) + 0.004), sh.y, 0.812 * norm_h))
        p_axilla = Vector((sign * (abs(sh.x) + 0.010), sh.y, 0.748 * norm_h))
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
            w_arm = smoothstep(-0.014 * norm_h, 0.035 * norm_h, sd)
            if p.z < 0.748 * norm_h:
                w_arm = max(w_arm, smoothstep(0.748 * norm_h, 0.722 * norm_h, p.z))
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
            smoothstep(0.685 * norm_h, 0.745 * norm_h, p.z)
            * (1.0 - smoothstep(0.810 * norm_h, 0.840 * norm_h, p.z))
            * smoothstep(0.10, 0.15, abs(p.x))
            * (1.0 - smoothstep(0.28, 0.34, abs(p.x))),
            smoothstep(0.39 * norm_h, 0.44 * norm_h, p.z)
            * (1.0 - smoothstep(0.48 * norm_h, 0.53 * norm_h, p.z))
            * (1.0 - smoothstep(0.09, 0.17, abs(p.x))),
        ),
        iterations=16,
        factor=0.42,
    )

    arm_side, sh_weights = replace_hands_with_5finger_bmesh(
        mesh_obj, arm_side, sh_weights, rig_side, norm_h, spec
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


def replace_hands_with_5finger_bmesh(mesh_obj, arm_side, sh_weights, rig_side, norm_h, spec):
    """Bisect raw scan wrists & weld watertight 5-finger human hands onto both forearms."""
    family = spec["family"]
    is_w2 = family in ("w2_female", "w2_girl")
    is_fatman = family == "male_fatman_base"
    breadth_mult = 1.14 if is_fatman else (0.93 if is_w2 else 1.0)
    thick_mult = 1.16 if is_fatman else (0.92 if is_w2 else 1.0)

    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    arm_layer = bm.verts.layers.int.new("hand_arm_tag")
    sh_layer = bm.verts.layers.float.new("hand_sh_weight")
    for v in bm.verts:
        idx = v.index
        s_val = arm_side[idx] if idx < len(arm_side) else None
        v[arm_layer] = 1 if s_val == "Left" else (2 if s_val == "Right" else 0)
        v[sh_layer] = sh_weights[idx] if idx < len(sh_weights) else 0.0

    for side, sign in (("Left", -1.0), ("Right", 1.0)):
        rs = rig_side[side]
        el_pos = rs["el_new"]
        wr_pos = rs["wr_new"]
        fore_dir = (wr_pos - el_pos).normalized()
        forearm_len = (wr_pos - el_pos).length
        tag_val = 1 if side == "Left" else 2

        ref_rad = Vector((0.0, -1.0, 0.0))
        rad_raw = (ref_rad - fore_dir * ref_rad.dot(fore_dir)).normalized()
        palm_raw = (fore_dir.cross(rad_raw) * sign).normalized()
        palm_dir = (palm_raw + rad_raw * 0.14).normalized()
        rad_dir = (rad_raw - palm_dir * rad_raw.dot(palm_dir)).normalized()
        dorsal_dir = -palm_dir
        chirality = 1.0 if rad_dir.cross(dorsal_dir).dot(fore_dir) >= 0.0 else -1.0

        cut_offset = 0.028 * (norm_h / 1.72)
        wr_cut = wr_pos - fore_dir * cut_offset

        geom_verts = set()
        geom_faces = []
        for f in bm.faces:
            if not f.is_valid:
                continue
            if all(v[arm_layer] == tag_val for v in f.verts):
                for v in f.verts:
                    rel = v.co - wr_pos
                    axial = rel.dot(fore_dir)
                    radial_dist = (rel - fore_dir * axial).length
                    if axial > -0.065 and radial_dist < 0.24:
                        geom_faces.append(f)
                        for fv in f.verts:
                            geom_verts.add(fv)
                        break
        geom_edges = [e for e in bm.edges if e.is_valid and all(v in geom_verts for v in e.verts)]
        geom_all = list(geom_verts) + geom_edges + geom_faces
        bis = bmesh.ops.bisect_plane(
            bm,
            geom=geom_all,
            dist=1e-5,
            plane_co=wr_cut,
            plane_no=fore_dir,
            use_snap_center=False,
            clear_outer=True,
            clear_inner=False,
        )
        for g in bis.get("geom_cut", []):
            if isinstance(g, bmesh.types.BMVert) and g.is_valid:
                g[arm_layer] = tag_val
                g[sh_layer] = 1.0

        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

        stray_verts = [
            v for v in bm.verts
            if v.is_valid
            and v[arm_layer] == tag_val
            and (v.co - wr_cut).dot(fore_dir) > 2.5e-3
            and (v.co - wr_pos).length < 0.35
        ]
        if stray_verts:
            bmesh.ops.delete(bm, geom=stray_verts, context="VERTS")
            bm.edges.ensure_lookup_table()
            bm.verts.ensure_lookup_table()

        cut_edges_all = [
            e for e in bm.edges
            if e.is_valid
            and e.is_boundary
            and all(v[arm_layer] == tag_val for v in e.verts)
            and abs((e.verts[0].co - wr_cut).dot(fore_dir)) < 2.5e-3
            and abs((e.verts[1].co - wr_cut).dot(fore_dir)) < 2.5e-3
            and (e.verts[0].co - wr_pos).length < 0.12
        ]
        vert_to_edges = {}
        for e in cut_edges_all:
            for v in e.verts:
                vert_to_edges.setdefault(v, []).append(e)
        visited_e = set()
        wrist_cut_edges = []
        for e0 in cut_edges_all:
            if e0 in visited_e:
                continue
            comp = []
            stack = [e0]
            visited_e.add(e0)
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for v in cur.verts:
                    for nb in vert_to_edges.get(v, ()):
                        if nb not in visited_e:
                            visited_e.add(nb)
                            stack.append(nb)
            if len(comp) > len(wrist_cut_edges):
                wrist_cut_edges = comp
        if len(wrist_cut_edges) < 8:
            raise RuntimeError(f"Wrist bisect failed on {spec['id']} {side}: {len(wrist_cut_edges)} cut edges")

        loop_verts = list({v for e in wrist_cut_edges for v in e.verts})
        wr_loop_cen = sum((v.co for v in loop_verts), Vector((0.0, 0.0, 0.0))) / len(loop_verts)
        rad_exts = [abs((v.co - wr_loop_cen).dot(rad_dir)) for v in loop_verts]
        dors_exts = [abs((v.co - wr_loop_cen).dot(dorsal_dir)) for v in loop_verts]
        r_rad_cut = max(0.020, min(0.044, (sum(rad_exts) / len(rad_exts)) * 1.48))
        r_dors_cut = max(0.014, min(0.032, (sum(dors_exts) / len(dors_exts)) * 1.48))

        hand_len = max(0.088 * norm_h, min(0.112 * norm_h, forearm_len * 0.72))
        palm_len = 0.52 * hand_len + 0.013 * (norm_h / 1.72)
        palm_hw = max(r_rad_cut * 1.18, 0.225 * hand_len * breadth_mult)
        palm_ht = max(r_dors_cut * 0.85, 0.078 * hand_len * thick_mult)

        hand_faces = []
        ring01_faces = []

        def make_v(pt):
            nv = bm.verts.new(pt)
            nv[arm_layer] = tag_val
            nv[sh_layer] = 1.0
            return nv

        def make_quad(v_a0, v_a1, v_b1, v_b0, track_ring01=False):
            verts = (v_a0, v_a1, v_b1, v_b0) if chirality >= 0.0 else (v_a0, v_b0, v_b1, v_a1)
            f = bm.faces.new(verts)
            hand_faces.append(f)
            if track_ring01:
                ring01_faces.append(f)
            return f

        def bridge_ring(r_a, r_b, track_ring01=False):
            n = len(r_a)
            for k in range(n):
                k_next = (k + 1) % n
                make_quad(r_a[k], r_a[k_next], r_b[k_next], r_b[k], track_ring01=track_ring01)

        def cap_ring_pole(r_last, tip_v):
            n = len(r_last)
            for k in range(n):
                k_next = (k + 1) % n
                verts = (r_last[k], r_last[k_next], tip_v) if chirality >= 0.0 else (r_last[k], tip_v, r_last[k_next])
                f = bm.faces.new(verts)
                hand_faces.append(f)

        def make_digit_ring(cen, axis_x, axis_y, rx, ry, angles):
            return [make_v(cen + axis_x * (math.cos(a) * rx) + axis_y * (math.sin(a) * ry)) for a in angles]

        u_34 = [i * (2.0 * math.pi / 34.0) for i in range(34)]
        cen0 = wr_loop_cen + fore_dir * (0.014 * (norm_h / 1.72))
        rx0 = r_rad_cut * 0.97
        ry0 = r_dors_cut * 0.97
        ring0 = []
        for theta in u_34:
            c, s = math.cos(theta), math.sin(theta)
            c_x = math.copysign(abs(c) ** 0.92, c)
            s_y = math.copysign(abs(s) ** 0.92, s) * (0.90 if s < 0.0 else 1.0)
            ring0.append(make_v(cen0 + rad_dir * (c_x * rx0) + dorsal_dir * (s_y * ry0)))

        cen1 = cen0 + fore_dir * (0.28 * palm_len) + rad_dir * (0.04 * palm_hw)
        rx1 = r_rad_cut * 0.30 + palm_hw * 0.72
        ry1 = palm_ht * 1.18
        ring1 = []
        for theta in u_34:
            c, s = math.cos(theta), math.sin(theta)
            c_x = math.copysign(abs(c) ** 0.88, c)
            s_y = math.copysign(abs(s) ** 0.88, s)
            thenar = 1.0 + (0.26 if (c > 0.15 and s < 0.0) else 0.0) * max(0.0, c) * max(0.0, -s)
            flat_palm = 0.88 if s < 0.0 else 1.04
            ring1.append(make_v(cen1 + rad_dir * (c_x * rx1) + dorsal_dir * (s_y * ry1 * flat_palm * thenar)))

        bridge_ring(ring0, ring1, track_ring01=True)
        wrist_loop_edges = [bm.edges.get((ring0[k], ring0[(k + 1) % 34])) for k in range(34)]

        # Split palm via 1st-web saddle crotch into Thumb (10 verts) + Main Palm (28 verts)
        v_tw = make_v(
            (ring1[4].co + ring1[30].co) * 0.5
            + fore_dir * (0.14 * palm_len)
            - rad_dir * (0.08 * palm_hw)
        )
        t0_ring = [ring1[30], ring1[31], ring1[32], ring1[33], ring1[0], ring1[1], ring1[2], ring1[3], ring1[4], v_tw]
        p1_ring = [v_tw] + [ring1[i] for i in range(4, 31)]

        # Articulated Thumb (4 phalanx segments + rounded pad/nail cap)
        th_dir = (0.76 * fore_dir + 0.58 * rad_dir - 0.28 * dorsal_dir).normalized()
        th_dors = (dorsal_dir - th_dir * dorsal_dir.dot(th_dir)).normalized()
        th_out = (rad_dir - th_dir * rad_dir.dot(th_dir) - th_dors * rad_dir.dot(th_dors)).normalized()
        th_u = [math.radians(a) for a in (230.0, 265.0, 300.0, 330.0, 0.0, 30.0, 60.0, 95.0, 130.0, 180.0)]
        th_len = 0.36 * hand_len
        th_r = 0.056 * hand_len * thick_mult
        th_base_cen = (ring1[0].co + v_tw.co) * 0.5 + th_dir * (0.16 * palm_len)

        t1_ring = make_digit_ring(th_base_cen, th_out, th_dors, th_r * 1.16, th_r * 1.06, th_u)
        bridge_ring(t0_ring, t1_ring)

        th_dir2 = (th_dir - th_out * 0.14 - th_dors * 0.12).normalized()
        t2_cen = th_base_cen + th_dir * (0.34 * th_len)
        t2_ring = make_digit_ring(t2_cen, th_out, th_dors, th_r * 0.98, th_r * 0.90, th_u)
        bridge_ring(t1_ring, t2_ring)

        t3_cen = t2_cen + th_dir2 * (0.34 * th_len)
        t3_ring = make_digit_ring(t3_cen, th_out, th_dors, th_r * 0.92, th_r * 0.84, th_u)
        bridge_ring(t2_ring, t3_ring)

        th_dir3 = (th_dir2 - th_out * 0.16 - th_dors * 0.14).normalized()
        t4_cen = t3_cen + th_dir3 * (0.23 * th_len)
        t4_ring = make_digit_ring(t4_cen, th_out, th_dors, th_r * 0.72, th_r * 0.62, th_u)
        bridge_ring(t3_ring, t4_ring)

        t5_cen = t3_cen + th_dir3 * (0.295 * th_len)
        t5_ring = make_digit_ring(t5_cen, th_out, th_dors, th_r * 0.44, th_r * 0.36, th_u)
        bridge_ring(t4_ring, t5_ring)

        t_tip = make_v(t3_cen + th_dir3 * (0.325 * th_len))
        cap_ring_pole(t5_ring, t_tip)

        # Mid-palm and arched MCP knuckle cascade (28 verts each)
        def build_palm_loop(s_base, half_w, half_t, is_knuckle=False):
            d_verts = []
            p_verts = []
            for k in range(13):
                u = 1.0 - 2.0 * (k / 12.0)
                x_off = u * half_w
                knuckle_adv = (
                    0.04 * math.exp(-((u - 0.28) / 0.55) ** 2)
                    - 0.10 * (max(0.0, -u - 0.15) ** 1.4)
                ) if is_knuckle else 0.0
                slot_phase = math.sin(math.pi * ((k % 3) / 3.0))
                scallop = (0.86 + 0.18 * slot_phase) if is_knuckle else 1.0
                arch_d = (1.0 - 0.18 * (u * u)) * (1.0 - 0.08 * max(0.0, -u))
                arch_p = (0.84 - 0.08 * (u * u)) * (1.0 - 0.08 * max(0.0, -u))
                base_c = cen0 + fore_dir * (s_base + knuckle_adv * palm_len) + rad_dir * x_off
                d_verts.append(make_v(base_c + dorsal_dir * (half_t * arch_d * scallop)))
                p_verts.append(make_v(base_c - dorsal_dir * (half_t * arch_p * scallop)))
            c_rad = cen0 + fore_dir * (s_base + (-0.01 if is_knuckle else 0.0) * palm_len) + rad_dir * (half_w * 1.05)
            c_uln = cen0 + fore_dir * (s_base + (-0.11 if is_knuckle else 0.0) * palm_len) - rad_dir * (half_w * 1.05)
            r_mid = make_v(c_rad)
            u_mid = make_v(c_uln)
            return r_mid, d_verts, u_mid, p_verts, [r_mid] + d_verts + [u_mid] + list(reversed(p_verts))

        _, _, _, _, p2_ring = build_palm_loop(0.68 * palm_len, palm_hw * 0.96, palm_ht * 1.02, is_knuckle=False)
        bridge_ring(p1_ring, p2_ring)

        r_mid3, d3, u_mid3, p3, p3_ring = build_palm_loop(0.98 * palm_len, palm_hw, palm_ht * 0.92, is_knuckle=True)
        bridge_ring(p2_ring, p3_ring)

        # Interdigital web septa splitting 28-vert knuckle loop into 4 distinct 10-vert fingers
        def make_web(k_idx, adv_frac):
            return make_v(
                (d3[k_idx].co + p3[k_idx].co) * 0.5
                + fore_dir * (adv_frac * hand_len)
                - dorsal_dir * (0.08 * palm_ht)
            )

        s12 = make_web(3, 0.055)
        s23 = make_web(6, 0.062)
        s34 = make_web(9, 0.050)

        finger_specs = [
            ([r_mid3, d3[0], d3[1], d3[2], d3[3], s12, p3[3], p3[2], p3[1], p3[0]],      +0.75, 0.43, 0.044, +3.5, 11.0),
            ([s12,    d3[3], d3[4], d3[5], d3[6], s23, p3[6], p3[5], p3[4], p3[3]],      +0.25, 0.48, 0.046, +0.5, 12.0),
            ([s23,    d3[6], d3[7], d3[8], d3[9], s34, p3[9], p3[8], p3[7], p3[6]],      -0.25, 0.44, 0.043, -2.5, 14.0),
            ([s34,    d3[9], d3[10], d3[11], d3[12], u_mid3, p3[12], p3[11], p3[10], p3[9]], -0.75, 0.35, 0.037, -5.5, 16.0),
        ]
        f_u = [math.radians(a) for a in (0.0, 40.0, 75.0, 108.0, 142.0, 180.0, 218.0, 252.0, 285.0, 320.0)]

        for base_loop, w_cen, f_len_fr, f_rad_fr, splay_deg, curl_deg in finger_specs:
            f_len = f_len_fr * hand_len
            f_rad = min(palm_hw * 0.205, f_rad_fr * hand_len * (0.5 + 0.5 * thick_mult))
            k_cen = int(round((1.0 - w_cen) * 6))
            mcp_cen = (d3[k_cen].co + p3[k_cen].co) * 0.5 + fore_dir * (0.055 * hand_len)
            splay_r = math.radians(splay_deg)
            curl_r = math.radians(curl_deg)
            f_dir0 = (fore_dir * math.cos(splay_r) + rad_dir * math.sin(splay_r)).normalized()
            f_dir1 = (f_dir0 - dorsal_dir * math.sin(curl_r * 0.45)).normalized()
            f_dir2 = (f_dir1 - dorsal_dir * math.sin(curl_r * 0.65)).normalized()
            f_dir3 = (f_dir2 - dorsal_dir * math.sin(curl_r * 0.50)).normalized()

            f_rad_ax0 = (rad_dir - f_dir0 * rad_dir.dot(f_dir0)).normalized()
            f_dors_ax0 = (dorsal_dir - f_dir0 * dorsal_dir.dot(f_dir0)).normalized()

            c_r0 = mcp_cen + f_dir0 * (0.10 * f_len)
            fr0 = make_digit_ring(c_r0, f_rad_ax0, f_dors_ax0, f_rad * 0.96, f_rad * 0.92, f_u)
            bridge_ring(base_loop, fr0)

            c_r1 = c_r0 + f_dir1 * (0.34 * f_len)
            fr1 = make_digit_ring(c_r1, f_rad_ax0, f_dors_ax0, f_rad * 0.94, f_rad * 0.89, f_u)
            bridge_ring(fr0, fr1)

            c_r2 = c_r1 + f_dir2 * (0.28 * f_len)
            fr2 = make_digit_ring(c_r2, f_rad_ax0, f_dors_ax0, f_rad * 0.86, f_rad * 0.80, f_u)
            bridge_ring(fr1, fr2)

            c_r3 = c_r2 + f_dir3 * (0.19 * f_len)
            fr3 = make_digit_ring(c_r3, f_rad_ax0, f_dors_ax0, f_rad * 0.70, f_rad * 0.58, f_u)
            bridge_ring(fr2, fr3)

            c_r4 = c_r2 + f_dir3 * (0.255 * f_len)
            fr4 = make_digit_ring(c_r4, f_rad_ax0, f_dors_ax0, f_rad * 0.44, f_rad * 0.35, f_u)
            bridge_ring(fr3, fr4)

            f_tip = make_v(c_r2 + f_dir3 * (0.285 * f_len))
            cap_ring_pole(fr4, f_tip)

        # Bridge wrist bisect loop smoothly onto ring0
        for e in wrist_cut_edges:
            for v in e.verts:
                v[arm_layer] = tag_val
                v[sh_layer] = 1.0
        bridge_ret = bmesh.ops.bridge_loops(bm, edges=wrist_cut_edges + wrist_loop_edges)
        for f in bridge_ret.get("faces", []):
            hand_faces.append(f)
            for v in f.verts:
                v[arm_layer] = tag_val
                v[sh_layer] = 1.0

        bm.verts.ensure_lookup_table()
        seam_verts = [
            v for v in bm.verts
            if v.is_valid
            and v[arm_layer] == tag_val
            and -0.026 < (v.co - cen0).dot(fore_dir) < 0.012
            and (v.co - cen0).length < 0.085
        ]
        for _ in range(8):
            bmesh.ops.smooth_vert(bm, verts=seam_verts, factor=0.42, use_axis_x=True, use_axis_y=True, use_axis_z=True)

        bm.faces.ensure_lookup_table()
        local_faces = list(set(hand_faces) | {f for v in loop_verts for f in v.link_faces if f.is_valid})
        bmesh.ops.recalc_face_normals(bm, faces=local_faces)
        ring_mid = (cen0 + cen1) * 0.5
        bm.normal_update()
        outward_score = sum((f.calc_center_median() - ring_mid).dot(f.normal) for f in ring01_faces if f.is_valid)
        if outward_score < 0.0:
            bmesh.ops.reverse_faces(bm, faces=local_faces)

        rs["wr_new"] = wr_loop_cen + fore_dir * cut_offset
        rs["hand_new"] = rs["wr_new"] + fore_dir * (hand_len * 0.62)

    bm.verts.index_update()
    new_arm_side = [None] * len(bm.verts)
    new_sh_weights = [0.0] * len(bm.verts)
    for v in bm.verts:
        idx = v.index
        tag = v[arm_layer]
        new_arm_side[idx] = "Left" if tag == 1 else ("Right" if tag == 2 else None)
        new_sh_weights[idx] = float(v[sh_layer])
    bm.verts.layers.int.remove(arm_layer)
    bm.verts.layers.float.remove(sh_layer)
    bm.to_mesh(mesh_obj.data)
    bm.free()
    mesh_obj.data.update()
    return new_arm_side, new_sh_weights


# ---------------------------------------------------------------------------
# Two-Material Couture Studio PBR Pipeline
# ---------------------------------------------------------------------------


def cut_basewear_and_assign_materials(mesh_obj, spec, arm_side, arm_joints):
    """Cut C2 zero-level-set curved basewear seams & assign pinhole-free StudioSkin + StudioBasewear."""
    h = spec["height"]
    family = spec["family"]
    is_w2 = family in ("w2_female", "w2_girl")
    is_girl = family == "w2_girl"
    is_fatman = family == "male_fatman_base"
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

    shorts_top_z = 0.556 * h if is_w2 else (0.532 * h if is_fatman else 0.538 * h)

    def split_along_level_set(fn):
        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        sv = [fn(v.co) for v in bm.verts]
        crossings = []
        for e in bm.edges:
            v0, v1 = e.verts[0], e.verts[1]
            # Never bisect distal arm/forearm/hand vertices
            if v0[arm_layer] != 0 and v0[sh_layer] > 0.42 and v1[arm_layer] != 0 and v1[sh_layer] > 0.42:
                continue
            # Restrict waist/torso contours away from inner distal forearms
            s0, s1 = sv[v0.index], sv[v1.index]
            if (s0 > 0.0) != (s1 > 0.0) and abs(s0 - s1) > 1e-8:
                fac = max(0.03, min(0.97, s0 / (s0 - s1)))
                crossings.append((e, v0, fac, v0[arm_layer], v0[sh_layer], v1[arm_layer], v1[sh_layer]))

        new_verts = []
        for e, v0, fac, a0, sh0, a1, sh1 in crossings:
            if not e.is_valid or not v0.is_valid:
                continue
            ne, nv = bmesh.utils.edge_split(e, v0, fac)
            if nv and nv.is_valid:
                nv[arm_layer] = a0 if (a0 == a1 or fac < 0.5) else a1
                nv[sh_layer] = sh0 * (1.0 - fac) + sh1 * fac
                new_verts.append(nv)

        if new_verts:
            bm.faces.ensure_lookup_table()
            new_vert_set = {nv for nv in new_verts if nv.is_valid}
            split_faces = list({f for nv in new_vert_set for f in nv.link_faces if f.is_valid})
            # Connect pairs of newly inserted seam vertices within the same polygon first
            for f in split_faces:
                if not f.is_valid or len(f.verts) <= 3:
                    continue
                seam_vs = [v for v in f.verts if v in new_vert_set]
                if len(seam_vs) == 2:
                    va, vb = seam_vs
                    if not any(e.other_vert(va) == vb for e in va.link_edges):
                        try:
                            bmesh.ops.connect_vert_pair(bm, verts=[va, vb])
                        except Exception:
                            pass
            bm.faces.ensure_lookup_table()
            ngons = [
                f for f in {f for nv in new_vert_set if nv.is_valid for f in nv.link_faces if f.is_valid}
                if len(f.verts) > 3
            ]
            if ngons:
                bmesh.ops.triangulate(bm, faces=ngons)
        bm.verts.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

    def s_leg_bot(p):
        rise = (0.026 * h if (is_w2 and not is_girl) else 0.010 * h) * smoothstep(0.032 * s_ref, 0.135 * s_ref, abs(p.x))
        return p.z - (0.408 * h + rise)

    def s_waist_top(p):
        front_w = smoothstep(0.04 * s_ref, -0.04 * s_ref, p.y)
        v_dip = (0.003 * h + 0.010 * h * front_w) * (1.0 - smoothstep(0.0, 0.11 * s_ref, abs(p.x)))
        slope_y = (-0.018 * p.y if is_w2 else -0.042 * p.y)
        return (shorts_top_z + slope_y - v_dip) - p.z

    def s_bra_bot(p):
        arch = 0.006 * h * math.cos(min(math.pi, (abs(p.x) / (0.12 * s_ref)) * math.pi))
        return p.z - (0.642 * h - arch)

    def s_bra_top(p):
        front_w = smoothstep(0.035 * s_ref, -0.035 * s_ref, p.y)
        sweetheart = 0.015 * h * front_w * math.exp(-((p.x / (0.052 * s_ref)) ** 2))
        lat_drop = smoothstep(0.068 * s_ref, 0.148 * s_ref, abs(p.x))
        front_top = 0.764 * h - sweetheart - 0.048 * h * lat_drop
        back_top = 0.738 * h - 0.024 * h * lat_drop
        curve_top = back_top * (1.0 - front_w) + front_top * front_w
        return curve_top - p.z

    def s_girl_top(p):
        # Smooth C-infinity Gaussian scoop neckline & curved athletic armholes (zero cusp/stair-steps!)
        front_w = smoothstep(0.035 * s_ref, -0.035 * s_ref, p.y)
        neck_scoop = (0.032 * h + 0.026 * h * front_w) * math.exp(-((p.x / (0.058 * s_ref)) ** 2))
        armhole = 0.098 * h * smoothstep(0.088 * s_ref, 0.148 * s_ref, abs(p.x))
        return (0.812 * h - neck_scoop - armhole) - p.z

    split_along_level_set(s_leg_bot)
    split_along_level_set(s_waist_top)
    if is_w2:
        if not is_girl:
            split_along_level_set(s_bra_bot)
            split_along_level_set(s_bra_top)
        else:
            split_along_level_set(s_girl_top)

    def is_basewear_face(c):
        if not is_w2:
            return s_leg_bot(c) >= 0.0 and s_waist_top(c) >= 0.0
        in_shorts = (s_leg_bot(c) >= 0.0 and s_waist_top(c) >= 0.0)
        if not is_girl:
            in_bra = (s_bra_bot(c) >= 0.0 and s_bra_top(c) >= 0.0 and c.z >= 0.62 * h and abs(c.x) <= 0.24 * s_ref)
            return in_shorts or in_bra
        return (s_leg_bot(c) >= 0.0 and s_girl_top(c) >= 0.0 and abs(c.x) <= 0.24 * s_ref)

    for f in bm.faces:
        if any(v[arm_layer] != 0 and v[sh_layer] > 0.60 for v in f.verts):
            f.material_index = 0
        elif is_basewear_face(f.calc_center_median()):
            f.material_index = 1
        else:
            f.material_index = 0
        f.smooth = True

    bm.normal_update()
    # Keep 0.0 mm normal offset so StudioSkin and StudioBasewear share flush seam positions & welded normals!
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

    # Clean, uniform, pinhole-free PBR Principled materials (no Smart UV blotch or noisy cavity spots)
    skin_lin = hex_to_linear_rgb(spec["skin_hex"])
    mat_skin = bpy.data.materials.new("StudioSkin")
    mat_skin.use_nodes = True
    mat_skin.use_backface_culling = False
    nt = mat_skin.node_tree
    nt.nodes.clear()
    out_s = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf_s = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf_s.inputs["Base Color"].default_value = (skin_lin[0], skin_lin[1], skin_lin[2], 1.0)
    bsdf_s.inputs["Roughness"].default_value = 0.50
    bsdf_s.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf_s.inputs:
        bsdf_s.inputs["Specular IOR Level"].default_value = 0.34
    nt.links.new(bsdf_s.outputs["BSDF"], out_s.inputs["Surface"])

    mat_wear = bpy.data.materials.new("StudioBasewear")
    mat_wear.use_nodes = True
    mat_wear.use_backface_culling = False
    ntw = mat_wear.node_tree
    ntw.nodes.clear()
    out_w = ntw.nodes.new("ShaderNodeOutputMaterial")
    bsdf_w = ntw.nodes.new("ShaderNodeBsdfPrincipled")
    wr_col = spec["basewear_rgb"]
    bsdf_w.inputs["Base Color"].default_value = (wr_col[0], wr_col[1], wr_col[2], 1.0)
    bsdf_w.inputs["Roughness"].default_value = 0.84
    bsdf_w.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf_w.inputs:
        bsdf_w.inputs["Specular IOR Level"].default_value = 0.20
    ntw.links.new(bsdf_w.outputs["BSDF"], out_w.inputs["Surface"])

    mesh_obj.data.materials.clear()
    mesh_obj.data.materials.append(mat_skin)
    mesh_obj.data.materials.append(mat_wear)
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
        clav = add_b(f"{side}Shoulder", j["clavicle"], j["shoulder"], chest)
        arm = add_b(f"{side}Arm", j["shoulder"], j["elbow"], clav)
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

    s_ref = h / 1.67
    for idx, p in enumerate(pts):
        w_map = {}
        side = arm_side[idx]
        if side is not None:
            sh, el, wr, u_arm, u_fore, b_el, b_wr = arm_axes[side]
            w_sh = sh_weights[idx]
            d_sh = (p - sh).dot(u_arm)
            d_elbow = (p - el).dot(u_arm)
            d_wrist = (p - wr).dot(u_fore)
            w_hand = smoothstep(-b_wr, b_wr, d_wrist)
            w_fore = smoothstep(-b_el, b_el, d_elbow) * (1.0 - w_hand)
            w_arm = max(0.0, 1.0 - w_fore - w_hand)

            # 3-zone smooth shoulder girdle transition: Chest -> Clavicle ({side}Shoulder) -> Humeral ({side}Arm)
            w_clav_medial = (1.0 - w_sh) * smoothstep(0.052 * s_ref, 0.145 * s_ref, abs(p.x)) * smoothstep(0.735 * h, 0.778 * h, p.z)
            w_chest = max(0.0, (1.0 - w_sh) - w_clav_medial)
            lat_arm_gate = smoothstep(abs(sh.x) - 0.012 * s_ref, abs(sh.x) + 0.025 * s_ref, abs(p.x))
            w_arm_raw = w_sh * w_arm
            w_arm_out = w_arm_raw * lat_arm_gate
            sup_cap = smoothstep(sh.z - 0.014 * h, sh.z + 0.014 * h, p.z) * (1.0 - smoothstep(0.008 * h, 0.068 * h, d_sh))
            prox_ring = (1.0 - smoothstep(0.0, 0.045 * h, d_sh)) * 0.24
            clav_cap_frac = max(prox_ring, sup_cap * 0.50)
            w_deltoid_clav = (w_arm_raw - w_arm_out) + w_arm_out * clav_cap_frac

            w_map["Chest"] = w_chest
            w_map[f"{side}Shoulder"] = w_clav_medial + w_deltoid_clav
            w_map[f"{side}Arm"] = max(0.0, w_arm_raw - w_deltoid_clav)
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
            neck_col = 1.0 - smoothstep(0.058 * s_ref, 0.098 * s_ref, abs(p.x))
            if p.z < z_spine:
                f = smoothstep(z_hips, z_spine, p.z)
                w_map["Hips"] = 1.0 - f
                w_map["Spine"] = f
            elif p.z < z_chest:
                f = smoothstep(z_spine, z_chest, p.z)
                w_map["Spine"] = 1.0 - f
                w_map["Chest"] = f
            elif p.z < z_neck:
                f = smoothstep(z_chest, z_neck, p.z) * neck_col
                w_map["Chest"] = 1.0 - f
                w_map["Neck"] = f
            elif p.z < z_head:
                f = smoothstep(z_neck, z_head, p.z)
                w_map["Chest"] = 1.0 - neck_col
                w_map["Neck"] = neck_col * (1.0 - f)
                w_map["Head"] = neck_col * f
            else:
                w_map["Head"] = 1.0

            # Lateral trapezius / clavicle skin follows {side}Shoulder gently for natural scapulo-humeral rhythm
            if p.z > 0.742 * h and abs(p.x) > 0.052 * s_ref and "Chest" in w_map:
                t_side = "Left" if p.x < 0.0 else "Right"
                clav_t = (
                    smoothstep(0.055 * s_ref, 0.150 * s_ref, abs(p.x))
                    * smoothstep(0.742 * h, 0.785 * h, p.z)
                    * (1.0 - smoothstep(0.835 * h, 0.855 * h, p.z))
                )
                w_take = w_map["Chest"] * 0.72 * clav_t
                if w_take > 1e-4:
                    w_map["Chest"] -= w_take
                    w_map[f"{t_side}Shoulder"] = w_map.get(f"{t_side}Shoulder", 0.0) + w_take

        for name, val in w_map.items():
            if val > 1e-4:
                weights[idx, bone_idx[name]] = val

    # 14 passes of topological weight smoothing across ANY joint transition boundary
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    nbrs = [[e.other_vert(v).index for e in v.link_edges] for v in bm.verts]
    bm.free()

    for _ in range(14):
        next_w = weights.copy()
        for i in range(n_verts):
            nb = nbrs[i]
            if not nb:
                continue
            avg = np.mean(weights[nb], axis=0)
            diff = float(np.max(np.abs(avg - weights[i])))
            if diff > 0.004:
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


def build_clean_source_mesh(root, source_name, rot_deg, cache_path):
    """Voxel-remesh closed raw GLB once per source to purge all non-manifold internal fins & pinholes."""
    src_path = root / "Manniquin" / source_name
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(src_path))
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"{source_name}: no mesh in {src_path}")

    mesh_obj = meshes[0]
    bpy.context.view_layer.objects.active = mesh_obj
    mesh_obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    if abs(rot_deg) > 1e-4:
        mesh_obj.rotation_mode = "XYZ"
        mesh_obj.rotation_euler = (0.0, 0.0, math.radians(rot_deg))
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    # Pre-scale to 1.70 m so voxel_size=0.0026 equals true 2.6 mm physical surface resolution
    pts = [v.co.z for v in mesh_obj.data.vertices]
    sc = 1.70 / max(1e-4, max(pts) - min(pts))
    for v in mesh_obj.data.vertices:
        v.co *= sc
    mesh_obj.data.update()

    # Closed OpenVDB Voxel Remesh FIRST before slicing W2's pedestal
    rem = mesh_obj.modifiers.new("VoxelRemesh", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 0.0026
    rem.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rem.name)

    if source_name == "W2.glb":
        bm_cut = bmesh.new()
        bm_cut.from_mesh(mesh_obj.data)
        zs = [v.co.z for v in bm_cut.verts]
        cut = min(zs) + 0.025 * (max(zs) - min(zs))
        res = bmesh.ops.bisect_plane(
            bm_cut,
            geom=bm_cut.verts[:] + bm_cut.edges[:] + bm_cut.faces[:],
            plane_co=Vector((0.0, 0.0, cut)),
            plane_no=Vector((0.0, 0.0, 1.0)),
            clear_inner=True,
        )
        cut_edges = [g for g in res["geom_cut"] if isinstance(g, bmesh.types.BMEdge) and g.is_valid]
        for side_pred in (lambda e: e.verts[0].co.x < 0.0, lambda e: e.verts[0].co.x >= 0.0):
            se = [e for e in cut_edges if side_pred(e) and len(e.link_faces) == 1]
            if se:
                bmesh.ops.triangle_fill(bm_cut, use_beauty=True, edges=se)
        bm_cut.verts.ensure_lookup_table()
        vis = set()
        comps = []
        for v in bm_cut.verts:
            if v.index in vis:
                continue
            stack = [v]
            vis.add(v.index)
            comp = []
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for e in cur.link_edges:
                    nb = e.other_vert(cur)
                    if nb.index not in vis:
                        vis.add(nb.index)
                        stack.append(nb)
            comps.append(comp)
        comps.sort(key=len, reverse=True)
        if len(comps) > 1:
            bmesh.ops.delete(bm_cut, geom=[v for c in comps[1:] for v in c], context="VERTS")
        bm_cut.to_mesh(mesh_obj.data)
        bm_cut.free()
        mesh_obj.data.update()

    # Smooth voxel staircase facets before decimation (zero dissolve_degenerate to keep strict 2-manifold)
    sm = mesh_obj.modifiers.new("VoxelFair", "SMOOTH")
    sm.factor = 0.50
    sm.iterations = 4
    bpy.ops.object.modifier_apply(modifier=sm.name)

    bm_tri = bmesh.new()
    bm_tri.from_mesh(mesh_obj.data)
    bmesh.ops.triangulate(bm_tri, faces=bm_tri.faces[:])
    bm_tri.to_mesh(mesh_obj.data)
    bm_tri.free()
    mesh_obj.data.update()

    cur_tris = len(mesh_obj.data.polygons)
    if cur_tris > 44000:
        dec = mesh_obj.modifiers.new("Decimate", "DECIMATE")
        dec.ratio = 44000.0 / cur_tris
        bpy.ops.object.modifier_apply(modifier=dec.name)

    bm_fin = bmesh.new()
    bm_fin.from_mesh(mesh_obj.data)
    bmesh.ops.remove_doubles(bm_fin, verts=bm_fin.verts, dist=1e-5)
    bm_fin.faces.ensure_lookup_table()
    ngons = [f for f in bm_fin.faces if len(f.verts) > 3]
    if ngons:
        bmesh.ops.triangulate(bm_fin, faces=ngons)
    bmesh.ops.recalc_face_normals(bm_fin, faces=bm_fin.faces)
    bm_fin.to_mesh(mesh_obj.data)
    bm_fin.free()
    mesh_obj.data.update()
    for poly in mesh_obj.data.polygons:
        poly.use_smooth = True

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(cache_path),
        export_format="GLB",
        export_animations=False,
        export_yup=True,
    )
    return cache_path


def prepare_asset(root, asset_id, clean_source_path=None):
    spec = PRESET_SPECS[asset_id]
    if clean_source_path is not None:
        clear_scene()
        bpy.ops.import_scene.gltf(filepath=str(clean_source_path))
        mesh_obj = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"][0]
        mesh_obj.name = f"Body_{asset_id}"
        bpy.context.view_layer.objects.active = mesh_obj
        mesh_obj.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        mesh_obj.select_set(False)
    else:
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
        mesh_obj.select_set(False)

    arm_side, sh_weights, arm_joints = normalize_apose_and_proportions(mesh_obj, spec)
    arm_joints["sh_weights"] = sh_weights
    arm_side, sh_weights = cut_basewear_and_assign_materials(mesh_obj, spec, arm_side, arm_joints)

    pts = [v.co.copy() for v in mesh_obj.data.vertices]
    joints = measure_posed_landmarks(mesh_obj, pts, spec)
    s_ref = spec["height"] / 1.67
    for side, sign in (("Left", -1.0), ("Right", 1.0)):
        for k, pt in arm_joints[side].items():
            joints[side][k] = pt
        joints[side]["clavicle"] = Vector((sign * 0.025 * s_ref, joints[side]["shoulder"].y - 0.014 * s_ref, 0.790 * spec["height"]))

    for poly in mesh_obj.data.polygons:
        poly.use_smooth = True

    return mesh_obj, spec, pts, arm_side, joints, sh_weights


def export_glb(filepath, with_animations=False, selected_only=False):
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
        use_selection=selected_only,
    )


def pose_armature_standing_for_static(armature, spec):
    """Temporarily lower arms from 28-deg rigged A-pose to natural ~10-deg static standing stance."""
    is_fatman = spec["family"] == "male_fatman_base"
    bind_out = 0.50 if is_fatman else 0.47
    stand_out = spec.get("arm_out", 0.16)
    delta_rad = max(0.0, math.asin(min(0.99, bind_out)) - math.asin(min(0.99, stand_out)))
    clav_rad = delta_rad * 0.14
    arm_rad = delta_rad - clav_rad
    world_y = Vector((0.0, 1.0, 0.0))
    for side, sign in (("Left", -1.0), ("Right", 1.0)):
        clav = armature.pose.bones.get(f"{side}Shoulder")
        if clav is not None:
            local_ax = (clav.bone.matrix_local.to_3x3().inverted() @ world_y).normalized()
            clav.rotation_mode = "QUATERNION"
            clav.rotation_quaternion = Quaternion(local_ax, sign * clav_rad)
        arm = armature.pose.bones.get(f"{side}Arm")
        if arm is not None:
            local_ax = (arm.bone.matrix_local.to_3x3().inverted() @ world_y).normalized()
            arm.rotation_mode = "QUATERNION"
            arm.rotation_quaternion = Quaternion(local_ax, sign * arm_rad)


def build_asset(root, rigged_dir, static_dir, asset_id, skip_static=False, clean_source_path=None):
    mesh_obj, spec, pts, arm_side, joints, sh_weights = prepare_asset(root, asset_id, clean_source_path=clean_source_path)

    armature = make_armature_from_landmarks(joints)
    bind_mesh_partitioned(mesh_obj, armature, pts, arm_side, joints, spec, sh_weights)

    if not skip_static and static_dir is not None:
        pose_armature_standing_for_static(armature, spec)
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()
        eval_obj = mesh_obj.evaluated_get(depsgraph)
        static_mesh = bpy.data.meshes.new_from_object(eval_obj, preserve_all_data_layers=True, depsgraph=depsgraph)
        static_obj = bpy.data.objects.new(mesh_obj.name, static_mesh)
        bpy.context.scene.collection.objects.link(static_obj)
        bpy.ops.object.select_all(action="DESELECT")
        static_obj.select_set(True)
        bpy.context.view_layer.objects.active = static_obj
        static_path = static_dir / f"{asset_id}.glb"
        export_glb(static_path, with_animations=False, selected_only=True)
        bpy.data.objects.remove(static_obj, do_unlink=True)
        bpy.data.meshes.remove(static_mesh)
        bpy.ops.object.select_all(action="DESELECT")
        print(f"STATIC  {asset_id} -> {static_path} ({static_path.stat().st_size // 1024} KB)")

    for pb in armature.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
    bpy.context.view_layer.update()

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
    clean_cache_dir = Path(tempfile.gettempdir()) / f"berrystudio_clean_src_{os.getpid()}"
    clean_cache = {}
    try:
        for asset_id in subset:
            if asset_id not in PRESET_SPECS:
                raise KeyError(f"Unknown asset preset: {asset_id}")
            spec = PRESET_SPECS[asset_id]
            key = (spec["source"], round(float(spec.get("rot_deg", 0.0)), 3))
            if key not in clean_cache:
                cache_file = clean_cache_dir / f"{Path(spec['source']).stem}_{int(round(key[1]))}.glb"
                clean_cache[key] = build_clean_source_mesh(root, spec["source"], key[1], cache_file)
            build_asset(
                root,
                rigged_dir,
                static_dir,
                asset_id,
                skip_static=args.skip_static,
                clean_source_path=clean_cache[key],
            )
    finally:
        shutil.rmtree(clean_cache_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
