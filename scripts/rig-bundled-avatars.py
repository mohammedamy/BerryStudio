#!/usr/bin/env python3
"""Build realistic, cleanly posed & anatomically rigged BerryStudio GLB mannequins.

Run with Blender 5.2+ in background mode:
  blender --background --python scripts/rig-bundled-avatars.py

Generates both:
  - avatars/<id>.glb         (static posed couture studio GLB)
  - avatars/rigged/<id>.glb  (BerryStudioHumanoid armature + partitioned skinning + Walk clip)

Sources live in the gitignored `Manniquin/` folder:
  - women / girls: `Manniquin/woman.glb`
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


PRESET_SPECS = {
    "woman2": {
        "source": "woman.glb",
        "rot_deg": -90.0,
        "height": 1.67,
        "family": "woman",
        "skin_gain": (1.03, 0.99, 0.95),
        "skin_bias": (0.015, 0.005, 0.0),
        "roughness_floor": 0.64,
        "modest_youth": False,
        "curvy": False,
        "decimate": 0.025,
    },
    "woman_curvy": {
        "source": "woman.glb",
        "rot_deg": -90.0,
        "height": 1.70,
        "family": "woman",
        "skin_gain": (0.93, 0.86, 0.77),
        "skin_bias": (0.025, 0.006, -0.005),
        "roughness_floor": 0.64,
        "modest_youth": False,
        "curvy": True,
        "decimate": 0.025,
    },
    "girl": {
        "source": "woman.glb",
        "rot_deg": -90.0,
        "height": 1.34,
        "family": "girl",
        "skin_gain": (1.00, 0.95, 0.90),
        "skin_bias": (0.018, 0.006, 0.0),
        "roughness_floor": 0.66,
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.10,
        "hip_narrow": 0.91,
        "shorts_color": (0.14, 0.16, 0.21),
        "decimate": 0.025,
    },
    "girl2": {
        "source": "woman.glb",
        "rot_deg": -90.0,
        "height": 1.18,
        "family": "girl",
        "skin_gain": (1.05, 1.00, 0.96),
        "skin_bias": (0.020, 0.008, 0.002),
        "roughness_floor": 0.66,
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.16,
        "hip_narrow": 0.88,
        "shorts_color": (0.15, 0.17, 0.22),
        "decimate": 0.025,
    },
    "girl3": {
        "source": "woman.glb",
        "rot_deg": -90.0,
        "height": 1.52,
        "family": "girl",
        "skin_gain": (0.92, 0.86, 0.80),
        "skin_bias": (0.020, 0.006, -0.004),
        "roughness_floor": 0.65,
        "modest_youth": True,
        "curvy": False,
        "head_scale": 1.05,
        "hip_narrow": 0.94,
        "shorts_color": (0.13, 0.15, 0.19),
        "decimate": 0.025,
    },
    "man": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.78,
        "family": "male_boy_base",
        "skin_rgb": (0.75, 0.55, 0.43),
        "lip_rgb": (0.62, 0.40, 0.34),
        "hair_rgb": (0.11, 0.075, 0.055),
        "shorts_rgb": (0.11, 0.125, 0.16),
        "has_hair": False,
        "head_scale": 0.96,
        "chest_flare": 1.05,
        "ankle_x_frac": 0.052,
        "arm_out": 0.19,
        "decimate": 0.28,
    },
    "fatman": {
        "source": "FatMan.glb",
        "rot_deg": 0.0,
        "height": 1.78,
        "family": "male_fatman_base",
        "skin_rgb": (0.70, 0.49, 0.38),
        "lip_rgb": (0.58, 0.37, 0.31),
        "hair_rgb": (0.12, 0.085, 0.065),
        "shorts_rgb": (0.11, 0.125, 0.16),
        "has_hair": False,
        "head_scale": 1.12,
        "chest_flare": 1.0,
        "ankle_x_frac": 0.064,
        "arm_out": 0.22,
        "decimate": 0.25,
    },
    "boy": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.36,
        "family": "male_boy_base",
        "skin_rgb": (0.80, 0.61, 0.49),
        "lip_rgb": (0.67, 0.45, 0.39),
        "hair_rgb": (0.16, 0.10, 0.065),
        "shorts_rgb": (0.13, 0.15, 0.20),
        "has_hair": False,
        "head_scale": 1.10,
        "chest_flare": 0.94,
        "ankle_x_frac": 0.054,
        "arm_out": 0.19,
        "decimate": 0.28,
    },
    "boy2": {
        "source": "boy.glb",
        "rot_deg": 180.0,
        "height": 1.54,
        "family": "male_boy_base",
        "skin_rgb": (0.71, 0.51, 0.40),
        "lip_rgb": (0.60, 0.39, 0.33),
        "hair_rgb": (0.09, 0.065, 0.048),
        "shorts_rgb": (0.12, 0.135, 0.175),
        "has_hair": False,
        "head_scale": 1.04,
        "chest_flare": 0.97,
        "ankle_x_frac": 0.052,
        "arm_out": 0.19,
        "decimate": 0.28,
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


def remove_loose_and_stand(mesh_obj, strip_stand=False, keep_largest_component=False):
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    if strip_stand:
        # Remove the flat ~1.05 cm dark stand disk cleanly at z_min while keeping soles flat
        z_min = min(v.co.z for v in bm.verts)
        to_del = [v for v in bm.verts if v.co.z < z_min + 0.0112]
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="VERTS")
            bm.verts.ensure_lookup_table()

    if keep_largest_component or strip_stand:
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
        if keep_largest_component:
            for c in comps[1:]:
                to_del.extend(c)
        elif strip_stand:
            # Drop tiny disconnected slivers < 40 verts left behind at stand edge
            for c in comps:
                if len(c) < 40 and max(v.co.z for v in c) < -0.75:
                    to_del.extend(c)
        if to_del:
            bmesh.ops.delete(bm, geom=list(set(to_del)), context="VERTS")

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
    """Smooth mesh positions inside weight_fn while keeping UV-seam duplicate vertices strictly locked together."""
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

    # Spatial neighbor cluster set per cluster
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


# ---------------------------------------------------------------------------
# Spatial Graph & Topological Arm/Body Partitioning (UV-Seam Safe!)
# ---------------------------------------------------------------------------

def build_spatial_adjacency(mesh_obj):
    """Build vertex adjacency merging vertices that coincide across UV seams."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    n = len(bm.verts)
    pts = [v.co.copy() for v in bm.verts]
    clusters = {}
    vid_to_cluster = [0] * n
    cluster_verts = []
    for i, p in enumerate(pts):
        key = (int(round(p.x * 8000)), int(round(p.y * 8000)), int(round(p.z * 8000)))
        cid = clusters.get(key)
        if cid is None:
            cid = len(cluster_verts)
            clusters[key] = cid
            cluster_verts.append([])
        vid_to_cluster[i] = cid
        cluster_verts[cid].append(i)

    adj = [set() for _ in range(n)]
    for e in bm.edges:
        a, b = e.verts[0].index, e.verts[1].index
        adj[a].add(b)
        adj[b].add(a)
    for grp in cluster_verts:
        if len(grp) > 1:
            for a in grp:
                for b in grp:
                    if a != b:
                        adj[a].add(b)
    bm.free()
    return pts, [list(s) for s in adj]


def detect_torso_arm_gap_profile(pts, height, z_frac_range=(0.44, 0.72), fallback=0.14):
    """Measure the exact torso-to-arm air-gap X profile across standing slices."""
    profile = {}
    for side, sign in (("Left", -1), ("Right", 1)):
        samples = []
        steps = 12
        for k in range(steps):
            zf = z_frac_range[0] + (k / max(1, steps - 1)) * (z_frac_range[1] - z_frac_range[0])
            z0 = zf * height
            xs = sorted(sign * p.x for p in pts if abs(p.z - z0) < 0.012 * height and sign * p.x > 0.02 * height)
            best_gap = 0.0
            best_mid = None
            for i in range(len(xs) - 1):
                if xs[i] < 0.055 * height:
                    continue
                g = xs[i + 1] - xs[i]
                if g > best_gap:
                    best_gap = g
                    best_mid = 0.5 * (xs[i] + xs[i + 1])
            if best_gap > 0.004 * height and best_mid is not None:
                samples.append((zf, best_mid))
        profile[side] = samples

    def eval_gap(side, zf):
        samples = profile.get(side) or []
        if not samples:
            return fallback
        if zf <= samples[0][0]:
            return samples[0][1]
        if zf >= samples[-1][0]:
            return samples[-1][1]
        for i in range(len(samples) - 1):
            z0, g0 = samples[i]
            z1, g1 = samples[i + 1]
            if z0 <= zf <= z1:
                t = (zf - z0) / max(1e-6, z1 - z0)
                return g0 * (1.0 - t) + g1 * t
        return fallback

    return profile, eval_gap


def detect_torso_arm_gap_x(pts, height, z_frac_range=(0.64, 0.73), fallback=0.14):
    """Find the upper-chest / axilla torso-arm air-gap X threshold per side."""
    profile, _ = detect_torso_arm_gap_profile(pts, height, z_frac_range=z_frac_range, fallback=fallback)
    out = {}
    for side in ("Left", "Right"):
        samples = profile[side]
        out[side] = sum(g for _, g in samples) / len(samples) if samples else fallback
    return out


def compute_armscye_cut_distances(pts, joints, arm_side, height):
    """Compute signed distance to the tilted collarbone->armpit plane for arm vertices."""
    arm_signed_cut = [0.0] * len(pts)
    for side, sign in (("Left", -1), ("Right", 1)):
        js = joints[side]
        sh = js["shoulder"]
        axilla_x = js["axilla_x"]
        p_collar = Vector((sign * (abs(axilla_x) * 0.90), sh.y, 0.808 * height))
        p_armpit = Vector((sign * (abs(axilla_x) * 0.98), sh.y, 0.728 * height))
        plane_center = (p_collar + p_armpit) * 0.5
        edge_v = p_collar - p_armpit
        # edge_v goes inward-and-up: (-sign*a, 0, +b). Outward normal into arm goes +sign*X and +Z.
        n_plane = Vector((sign * edge_v.z, 0.0, -edge_v.x * sign)).normalized()
        for idx, p in enumerate(pts):
            if arm_side[idx] == side:
                arm_signed_cut[idx] = (p - plane_center).dot(n_plane)
    return arm_signed_cut


def compute_arm_partition(pts, adj, joints, spec, h_override=None):
    """Flood-fill each arm strictly from unambiguous mid-arm seeds using air-gap guardrails."""
    h = h_override if h_override is not None else spec["height"]
    s_fem = h / 1.67
    arm_side = [None] * len(pts)
    _, eval_gap = detect_torso_arm_gap_profile(pts, h, fallback=0.14 * s_fem)

    for side, sign in (("Left", -1), ("Right", 1)):
        js = joints[side]
        sh = js["shoulder"]
        axilla_x = js["axilla_x"]

        p_collar = Vector((sign * (abs(axilla_x) * 0.90), sh.y, 0.808 * h))
        p_armpit = Vector((sign * (abs(axilla_x) * 0.98), sh.y, 0.728 * h))
        plane_center = (p_collar + p_armpit) * 0.5
        edge_v = p_collar - p_armpit
        n_plane = Vector((sign * edge_v.z, 0.0, -edge_v.x * sign)).normalized()

        # Seed ONLY in unambiguous mid-forearm/elbow waist zone (wide waist gap > 3 cm)
        seeds = []
        for idx, p in enumerate(pts):
            zf = p.z / max(1e-5, h)
            if 0.58 <= zf <= 0.69 and sign * p.x > eval_gap(side, zf) + 0.010 * s_fem:
                seeds.append(idx)
        if not seeds:
            for idx, p in enumerate(pts):
                zf = p.z / max(1e-5, h)
                if 0.54 <= zf <= 0.72 and sign * p.x > eval_gap(side, zf) + 0.008 * s_fem:
                    seeds.append(idx)

        visited = set(seeds)
        q = deque(seeds)
        cut_limit = -0.028 * h
        while q:
            u = q.popleft()
            p = pts[u]
            zf = p.z / max(1e-5, h)
            sd = (p - plane_center).dot(n_plane)
            arm_side[u] = side
            if zf >= 0.70 and sd < cut_limit:
                continue
            for v_idx in adj[u]:
                if v_idx in visited:
                    continue
                pv = pts[v_idx]
                pzf = pv.z / max(1e-5, h)
                if pzf < 0.34 or sign * pv.x < abs(axilla_x) * 0.72:
                    continue
                if pzf < 0.725 and sign * pv.x <= eval_gap(side, pzf) - 0.003 * s_fem:
                    continue
                if pzf >= 0.70 and (pv - plane_center).dot(n_plane) < cut_limit:
                    continue
                visited.add(v_idx)
                q.append(v_idx)

        # Post-pass: catch any decimation-isolated fingertip/distal vertices outside the torso gap
        for idx, p in enumerate(pts):
            if arm_side[idx] is None:
                zf = p.z / max(1e-5, h)
                if 0.35 <= zf <= 0.58 and sign * p.x > eval_gap(side, zf) + 0.008 * s_fem:
                    arm_side[idx] = side

    arm_signed_cut = compute_armscye_cut_distances(pts, joints, arm_side, h)
    return arm_side, arm_signed_cut


# ---------------------------------------------------------------------------
# UV-Space 3D Triangle Attribute Rasterizer (fast numpy barycentric bake)
# ---------------------------------------------------------------------------

def dilate_float_map(arr_f, valid_mask, passes=4):
    out = arr_f.copy()
    mask = valid_mask.copy()
    is_2d = (out.ndim == 2)
    for _ in range(passes):
        if is_2d:
            padded = np.pad(out, 1, mode="edge")
            acc = np.zeros_like(out)
        else:
            padded = np.pad(out, ((1, 1), (1, 1), (0, 0)), mode="edge")
            acc = np.zeros_like(out)
        mpad = np.pad(mask, 1, mode="constant", constant_values=False)
        cnt = np.zeros(mask.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sy = slice(1 + dy, 1 + dy + mask.shape[0])
            sx = slice(1 + dx, 1 + dx + mask.shape[1])
            nm = mpad[sy, sx]
            if is_2d:
                acc += padded[sy, sx] * nm
            else:
                acc += padded[sy, sx] * nm[..., None]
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


def rasterize_uv_attributes(mesh_obj, tex_size, arm_side=None, z_min_filter=None, z_max_filter=None, include_normals=False):
    """Rasterize 3D (x, y, z), optional normals/cavity, and arm mask onto tex_size UV grid."""
    me = mesh_obj.data
    me.update()
    uv_layer = me.uv_layers.active
    if not uv_layer:
        raise RuntimeError("Mesh has no active UV layer")

    pos_map = np.zeros((tex_size, tex_size, 3), dtype=np.float32)
    valid_map = np.zeros((tex_size, tex_size), dtype=bool)
    arm_map = np.zeros((tex_size, tex_size), dtype=np.float32)
    nrm_map = np.zeros((tex_size, tex_size, 3), dtype=np.float32) if include_normals else None
    cav_map = np.zeros((tex_size, tex_size), dtype=np.float32) if include_normals else None

    pts = [v.co.copy() for v in me.vertices]
    nrms = [v.normal.copy() for v in me.vertices]
    h = max(p.z for p in pts) - min(p.z for p in pts)

    cav_vert = None
    if include_normals:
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

    if arm_side is not None:
        arm_vert = np.array([1.0 if s is not None else 0.0 for s in arm_side], dtype=np.float32)
    else:
        arm_vert = np.zeros(len(pts), dtype=np.float32)
        for i, p in enumerate(pts):
            zf = p.z / max(1e-4, h)
            if 0.38 <= zf <= 0.80 and abs(p.x) > 0.142 * (h / 1.67):
                if not (0.42 <= zf <= 0.58 and abs(p.x) < 0.180 * (h / 1.67)):
                    arm_vert[i] = 1.0

    uvs = uv_layer.data
    scale = tex_size - 1
    for poly in me.polygons:
        ls = poly.loop_indices
        vi = poly.vertices
        n_v = len(ls)
        if n_v < 3:
            continue
        p_all = [pts[v] for v in vi]
        tz_max = max(p.z for p in p_all)
        tz_min = min(p.z for p in p_all)
        if z_min_filter is not None and tz_max < z_min_filter:
            continue
        if z_max_filter is not None and tz_min > z_max_filter:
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
            arm_map[vy_idx, vx_idx] = ww0 * arm_vert[i0] + ww1 * arm_vert[i1] + ww2 * arm_vert[i2]
            if include_normals:
                n0, n1, n2 = nrms[i0], nrms[i1], nrms[i2]
                nrm_map[vy_idx, vx_idx, 0] = ww0 * n0.x + ww1 * n1.x + ww2 * n2.x
                nrm_map[vy_idx, vx_idx, 1] = ww0 * n0.y + ww1 * n1.y + ww2 * n2.y
                nrm_map[vy_idx, vx_idx, 2] = ww0 * n0.z + ww1 * n1.z + ww2 * n2.z
                cav_map[vy_idx, vx_idx] = ww0 * cav_vert[i0] + ww1 * cav_vert[i1] + ww2 * cav_vert[i2]
            valid_map[vy_idx, vx_idx] = True

    pos_map, valid_d = dilate_float_map(pos_map, valid_map, passes=16)
    arm_map, _ = dilate_float_map(arm_map, valid_map, passes=16)
    if include_normals:
        nrm_map, _ = dilate_float_map(nrm_map, valid_map, passes=16)
        cav_map, _ = dilate_float_map(cav_map, valid_map, passes=16)
        return pos_map, valid_map, valid_d, arm_map, nrm_map, cav_map
    return pos_map, valid_map, valid_d, arm_map


# ---------------------------------------------------------------------------
# Woman / Girl Sculpting & Couture Texture Pipeline
# ---------------------------------------------------------------------------

def sculpt_woman_variant(mesh_obj, spec, height, arm_side=None):
    """Apply smooth anatomical shaping for Curvy Woman or Petite/Classic/Tall Girl."""
    is_curvy = spec.get("curvy", False)
    is_girl = spec.get("family") == "girl"
    s_fem = height / 1.67
    pts = [v.co.copy() for v in mesh_obj.data.vertices]
    for idx, v in enumerate(mesh_obj.data.vertices):
        x, y, z = pts[idx].x, pts[idx].y, pts[idx].z
        zf = z / height
        if arm_side is not None:
            is_arm = arm_side[idx] is not None
        else:
            is_arm = (0.42 <= zf <= 0.80) and (
                abs(x) > (0.175 * s_fem if 0.42 <= zf <= 0.58 else 0.145 * s_fem)
            )

        if is_curvy:
            if not is_arm:
                if y < -0.02 * s_fem:
                    bust_w = smoothstep(0.66, 0.72, zf) * (1.0 - smoothstep(0.75, 0.80, zf))
                    y -= 0.024 * s_fem * bust_w * smoothstep(0.16 * s_fem, 0.04 * s_fem, abs(x))
                waist_w = smoothstep(0.56, 0.63, zf) * (1.0 - smoothstep(0.66, 0.72, zf))
                x *= 1.0 + 0.12 * waist_w
                y *= 1.0 + 0.13 * waist_w
                hip_w = smoothstep(0.36, 0.49, zf) * (1.0 - smoothstep(0.54, 0.63, zf))
                x *= 1.0 + 0.14 * hip_w
                if y > 0.0:
                    y *= 1.0 + 0.15 * hip_w
                else:
                    y *= 1.0 + 0.09 * hip_w
                calf_w = smoothstep(0.08, 0.22, zf) * (1.0 - smoothstep(0.28, 0.38, zf))
                x_center = 0.046 * s_fem * (1.0 if x >= 0 else -1.0)
                x = x_center + (x - x_center) * (1.0 + 0.08 * calf_w)
                y *= 1.0 + 0.08 * calf_w
            else:
                arm_shift = smoothstep(0.76, 0.50, zf) * 0.026 * s_fem
                x += (1.0 if x >= 0 else -1.0) * arm_shift
                up_arm_w = smoothstep(0.58, 0.70, zf) * (1.0 - smoothstep(0.74, 0.80, zf))
                x_arm_c = 0.185 * s_fem * (1.0 if x >= 0 else -1.0)
                x = x_arm_c + (x - x_arm_c) * (1.0 + 0.09 * up_arm_w)

        elif is_girl:
            if not is_arm and y < 0.015 * s_fem:
                bust_w = smoothstep(0.64, 0.71, zf) * (1.0 - smoothstep(0.75, 0.81, zf))
                lat_mask = 1.0 - smoothstep(0.05 * s_fem, 0.145 * s_fem, abs(x))
                y = 0.015 * s_fem + (y - 0.015 * s_fem) * (1.0 - 0.36 * bust_w * lat_mask)
            if not is_arm:
                hip_narrow = spec.get("hip_narrow", 0.91)
                hip_w = smoothstep(0.32, 0.48, zf) * (1.0 - smoothstep(0.54, 0.62, zf))
                x *= 1.0 - (1.0 - hip_narrow) * hip_w
                waist_w = smoothstep(0.56, 0.62, zf) * (1.0 - smoothstep(0.65, 0.70, zf))
                x *= 1.0 + 0.08 * waist_w
            h_sc = spec.get("head_scale", 1.10)
            if zf > 0.84:
                hf = smoothstep(0.84, 0.875, zf)
                s_h = 1.0 + (h_sc - 1.0) * hf
                pivot_z = 0.84 * height
                x *= s_h
                y = 0.005 * s_fem + (y - 0.005 * s_fem) * s_h
                z = pivot_z + (z - pivot_z) * s_h

        v.co = Vector((x, y, z))

    if is_girl:
        # Smooth away adult 3D bra cup & shoulder strap ridges safely across welded vertices
        apply_smooth_region(
            mesh_obj,
            lambda p: smoothstep(0.62 * height, 0.67 * height, p.z)
            * (1.0 - smoothstep(0.79 * height, 0.845 * height, p.z))
            * (1.0 - smoothstep(0.125 * s_fem, 0.165 * s_fem, abs(p.x)))
            * (1.0 if p.y < 0.02 * s_fem else 0.0),
            iterations=10,
            factor=0.45,
        )
    normalize_mesh_to_height(mesh_obj, height)


def process_woman_textures(mesh_obj, spec, height, arm_side=None):
    """Resize woman PBR textures to 1024x1024, fix glossy ORM, and paint variant skin/basewear."""
    tex_size = 1024
    cimg = next((im for im in bpy.data.images if "Color" in im.name), None)
    nimg = next((im for im in bpy.data.images if "Normal" in im.name), None)
    oimg = next((im for im in bpy.data.images if "ORM" in im.name), None)

    for im in (cimg, nimg, oimg):
        if im and (im.size[0] != tex_size or im.size[1] != tex_size):
            im.scale(tex_size, tex_size)

    if not cimg or not oimg:
        return

    carr = np.empty(tex_size * tex_size * 4, dtype=np.float32)
    cimg.pixels.foreach_get(carr)
    carr = carr.reshape((tex_size, tex_size, 4))

    oarr = np.empty(tex_size * tex_size * 4, dtype=np.float32)
    oimg.pixels.foreach_get(oarr)
    oarr = oarr.reshape((tex_size, tex_size, 4))

    rgb = carr[..., :3].copy()
    luma = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    ref_skin = np.median(rgb[(luma > 0.36) & (luma < 0.72)], axis=0) if np.any(luma > 0.36) else np.array([0.69, 0.59, 0.48], dtype=np.float32)

    is_girl = spec.get("modest_youth", False)
    if is_girl:
        # Rasterize ALL polygons (no Z filter) so face, neck, and shin islands stay marked valid_map
        # and UV gutter dilation ONLY expands into truly empty background margins!
        pos_map, valid_map, valid_d, arm_map = rasterize_uv_attributes(
            mesh_obj, tex_size, arm_side=arm_side
        )
        pz = pos_map[..., 2] / height
        px = pos_map[..., 0] / (height / 1.67)
        py = pos_map[..., 1] / (height / 1.67)
        on_torso_d = valid_d & (arm_map < 0.42)

        # Cleanly erase ALL original adult bra, outer straps across shoulder crease, and briefs
        all_torso_d = valid_d & (pz >= 0.36) & (pz <= 0.86)
        dark_garment_orig = all_torso_d & (luma < 0.42)
        bra_area = dark_garment_orig | (on_torso_d & (((pz >= 0.59) & (pz <= 0.848)) | (pz <= 0.555)))
        if np.any(bra_area):
            rgb[bra_area] = ref_skin
            oarr[bra_area, 1] = 0.65

        # Recolor skin with warm calibrated youth tone
        gain = np.array(spec["skin_gain"], dtype=np.float32)
        bias = np.array(spec["skin_bias"], dtype=np.float32)
        rgb[:] = np.clip(rgb * gain + bias, 0.0, 1.0)

        # Clean, continuous modest youth tank wrapping 360 deg around waist/ribs + smooth straps + bike shorts
        neck_scoop = (pz > (0.742 + 0.068 * np.clip(abs(px) / 0.056, 0.0, 1.0) ** 2)) & (abs(px) < 0.056)
        armhole_cut = (pz >= 0.700) & (abs(px) > (0.132 - 0.036 * smoothstep(0.700, 0.815, pz)))
        upper_cap = np.where(abs(px) < 0.056, 0.808, np.where(abs(px) <= 0.134, 0.828, 0.702))
        chest_domain_d = valid_d & np.where(pz >= 0.695, arm_map < 0.90, arm_map < 0.45)
        top_mask = chest_domain_d & (pz >= 0.550) & (pz <= upper_cap) & (~neck_scoop) & (~armhole_cut)
        shorts_mask = on_torso_d & (pz >= 0.415) & (pz <= 0.562)
        garment_paint = top_mask | shorts_mask

        shorts_rgb = np.array(spec.get("shorts_color", (0.14, 0.16, 0.21)), dtype=np.float32)
        weave = 0.985 + 0.015 * np.sin((pz * 240.0) * math.pi)
        rgb[garment_paint] = np.clip(shorts_rgb[None, :] * weave[garment_paint, None], 0.0, 1.0)
        waistband = garment_paint & (pz >= 0.542) & (pz <= 0.562)
        rgb[waistband] = np.clip(shorts_rgb * 0.78, 0.0, 1.0)

        # Flatten adult bra/lace ridges baked into Normal map across youth torso
        if nimg:
            narr = np.empty(tex_size * tex_size * 4, dtype=np.float32)
            nimg.pixels.foreach_get(narr)
            narr = narr.reshape((tex_size, tex_size, 4))
            flat_torso_n = (valid_d & (pz >= 0.36) & (pz <= 0.86)) | garment_paint
            narr[flat_torso_n, 0] = 0.5 + (narr[flat_torso_n, 0] - 0.5) * 0.10
            narr[flat_torso_n, 1] = 0.5 + (narr[flat_torso_n, 1] - 0.5) * 0.10
            narr[flat_torso_n, 2] = 1.0
            n_rgb, _ = dilate_float_map(narr[..., :3], valid_map, passes=12)
            narr[..., :3] = n_rgb
            nimg.pixels.foreach_set(narr.ravel())

        # Soft matte finish on skin & clothing + fill ALL black empty UV gutters cleanly from valid_map!
        skin_mask = ~garment_paint
        oarr[skin_mask, 1] = np.maximum(oarr[skin_mask, 1], spec["roughness_floor"])
        oarr[garment_paint, 1] = 0.86
        oarr[..., 2] = 0.02
        rgb, _ = dilate_float_map(rgb, valid_map, passes=12)
        o_rough, _ = dilate_float_map(oarr[..., 1], valid_map, passes=12)
        oarr[..., 1] = o_rough
    else:
        skin_mask = luma > 0.22
        dark_mask = ~skin_mask
        gain = np.array(spec["skin_gain"], dtype=np.float32)
        bias = np.array(spec["skin_bias"], dtype=np.float32)
        rgb[skin_mask] = np.clip(rgb[skin_mask] * gain + bias, 0.0, 1.0)
        rgb[dark_mask] = np.clip(rgb[dark_mask] * 0.65, 0.02, 0.14)
        oarr[skin_mask, 1] = np.maximum(oarr[skin_mask, 1], spec["roughness_floor"])
        oarr[dark_mask, 1] = np.maximum(oarr[dark_mask, 1], 0.85)
        oarr[..., 2] = 0.02

    carr[..., :3] = rgb
    cimg.pixels.foreach_set(carr.ravel())
    cimg.update()
    cimg.pack()

    oimg.pixels.foreach_set(oarr.ravel())
    oimg.update()
    oimg.pack()

    if nimg:
        nimg.scale(512 if is_girl else 768, 512 if is_girl else 768)
        nimg.update()
        nimg.pack()

    for mat in mesh_obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf and "Roughness" in bsdf.inputs:
            bsdf.inputs["Roughness"].default_value = 1.0
        if bsdf and "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.30


# ---------------------------------------------------------------------------
# Men / Boys Stance Normalization, Proportions & PBR Studio Baking
# ---------------------------------------------------------------------------

def measure_male_stance_points(mesh_obj, height, is_fatman=False):
    pts = [v.co.copy() for v in mesh_obj.data.vertices]

    def mean_band(pred, fallback):
        sel = [p for p in pts if pred(p)]
        return sum(sel, Vector((0, 0, 0))) / len(sel) if sel else Vector(fallback)

    sh_x = 0.232 if is_fatman else 0.192
    el_x = 0.430 if is_fatman else 0.355
    wr_x = 0.610 if is_fatman else 0.505
    el_z_min = 0.64 * height if is_fatman else 0.60 * height
    wr_z_min = 0.56 * height if is_fatman else 0.50 * height

    res = {}
    for side, sign in (("Left", -1), ("Right", 1)):
        hip = mean_band(
            lambda p, s=sign: 0.43 * height <= p.z <= 0.47 * height and 0.03 <= s * p.x <= 0.25,
            (sign * 0.10, 0.04, 0.45 * height),
        )
        knee = mean_band(
            lambda p, s=sign: 0.26 * height <= p.z <= 0.30 * height and s * p.x > 0.03,
            (sign * 0.16, 0.04, 0.28 * height),
        )
        ankle = mean_band(
            lambda p, s=sign: 0.045 * height <= p.z <= 0.075 * height and s * p.x > 0.03,
            (sign * 0.20, 0.05, 0.06 * height),
        )
        sh_band = mean_band(
            lambda p, s=sign, sx=sh_x: 0.74 * height <= p.z <= 0.805 * height and abs(s * p.x - sx) < 0.032,
            (sign * sh_x, 0.07, 0.775 * height),
        )
        el_band = mean_band(
            lambda p, s=sign, ex=el_x, ez=el_z_min: p.z >= ez and abs(s * p.x - ex) < 0.030,
            (sign * el_x, 0.08, 0.695 * height),
        )
        wr_band = mean_band(
            lambda p, s=sign, wx=wr_x, wz=wr_z_min: p.z >= wz and abs(s * p.x - wx) < 0.030,
            (sign * wr_x, 0.0, 0.615 * height),
        )
        res[side] = {"hip": hip, "knee": knee, "ankle": ankle, "shoulder": sh_band, "elbow": el_band, "wrist": wr_band}
    return res


def normalize_male_stance_and_proportions(mesh_obj, spec):
    h = spec["height"]
    norm_h = 1.78
    normalize_mesh_to_height(mesh_obj, norm_h)

    is_fatman = spec["family"] == "male_fatman_base"
    h_sc = spec.get("head_scale", 1.0)
    chest_flare = spec.get("chest_flare", 1.0)

    if abs(h_sc - 1.0) > 1e-3 or abs(chest_flare - 1.0) > 1e-3:
        neck_z = 0.855 * norm_h if is_fatman else 0.845 * norm_h
        head_pts = [v.co for v in mesh_obj.data.vertices if v.co.z > neck_z]
        head_cy = sum(p.y for p in head_pts) / max(1, len(head_pts))
        for v in mesh_obj.data.vertices:
            x, y, z = v.co.x, v.co.y, v.co.z
            zf = z / norm_h
            if abs(h_sc - 1.0) > 1e-3 and zf > 0.84:
                f = smoothstep(0.84, 0.885, zf)
                s = 1.0 + (h_sc - 1.0) * f
                x *= s
                y = head_cy + (y - head_cy) * s
                z = neck_z + (z - neck_z) * s
            if abs(chest_flare - 1.0) > 1e-3 and 0.54 < zf < 0.84 and abs(x) < 0.25:
                cw = smoothstep(0.54, 0.72, zf) * (1.0 - smoothstep(0.79, 0.85, zf))
                x *= 1.0 + (chest_flare - 1.0) * cw * 0.65
                y *= 1.0 + (chest_flare - 1.0) * cw * 0.45
            v.co = Vector((x, y, z))
        mesh_obj.data.update()

    st = measure_male_stance_points(mesh_obj, norm_h, is_fatman=is_fatman)
    target_ankle_x = spec.get("ankle_x_frac", 0.052) * norm_h
    arm_out = spec.get("arm_out", 0.19 if is_fatman else 0.15)
    fore_out = max(0.10, arm_out - 0.03)
    arm_clear_x = 0.275 if is_fatman else 0.235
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
        des_fore = Vector((sign * fore_out, -0.04, -math.sqrt(max(0.01, 1.0 - fore_out * fore_out)))).normalized()
        q_fore = cur_fore_rot.rotation_difference(des_fore)
        wr_new = el_new + q_fore @ (q_arm @ (wr - el))
        hand_new = wr_new + (wr_new - el_new) * 0.42

        hp, ak = s["hip"], s["ankle"]
        des_ak = Vector((sign * target_ankle_x, ak.y, ak.z))
        q_leg = (ak - hp).normalized().rotation_difference((des_ak - hp).normalized())
        ak_new = hp + q_leg @ (ak - hp)

        rig_side[side] = {
            "sh": sh.copy(),
            "cur_arm": cur_arm,
            "d_arm": (el - sh).length,
            "q_arm": q_arm,
            "el_new": el_new,
            "q_fore": q_fore,
            "wr_new": wr_new,
            "hand_new": hand_new,
            "ax_in": abs(sh.x) - 0.028,
            "ax_out": abs(sh.x) + 0.032,
            "hp": hp,
            "q_leg": q_leg,
            "ak_new": ak_new,
            "q_foot_fix": q_leg.inverted(),
        }

    arm_side = [None] * len(mesh_obj.data.vertices)
    male_sh_weight = [0.0] * len(mesh_obj.data.vertices)
    for v in mesh_obj.data.vertices:
        p = v.co.copy()
        zf = p.z / norm_h
        if zf < 0.495 and abs(p.x) > 0.002:
            side = "Left" if p.x < 0.0 else "Right"
            rs = rig_side[side]
            med = smoothstep(0.0, 0.035, abs(p.x))
            w_leg = smoothstep(0.495, 0.405, zf) * med
            if w_leg > 1e-4:
                q_l = q_id.slerp(rs["q_leg"], w_leg)
                p = rs["hp"] + q_l @ (p - rs["hp"])
                if zf < 0.085:
                    w_ft = smoothstep(0.085, 0.035, zf) * w_leg
                    q_f = q_id.slerp(rs["q_foot_fix"], w_ft)
                    p = rs["ak_new"] + q_f @ (p - rs["ak_new"])
        elif zf >= 0.45 and abs(p.x) > 0.14:
            side = "Left" if p.x < 0.0 else "Right"
            sign = -1 if side == "Left" else 1
            rs = rig_side[side]
            if sign * p.x > rs["ax_in"]:
                vert_guard = smoothstep(0.665, 0.720, zf) if sign * p.x < arm_clear_x else 1.0
                w_arm = smoothstep(rs["ax_in"], rs["ax_out"], sign * p.x) * vert_guard
                if w_arm > 1e-4:
                    if w_arm > 0.32:
                        arm_side[v.index] = side
                        male_sh_weight[v.index] = smoothstep(0.32, 0.96, w_arm)
                    proj = (p - rs["sh"]).dot(rs["cur_arm"])
                    q_a = q_id.slerp(rs["q_arm"], w_arm)
                    p_rot = rs["sh"] + q_a @ (p - rs["sh"])
                    if proj > 0.75 * rs["d_arm"]:
                        f_el = smoothstep(0.75 * rs["d_arm"], 1.12 * rs["d_arm"], proj) * w_arm
                        q_f = q_id.slerp(rs["q_fore"], f_el)
                        p_rot = rs["el_new"] + q_f @ (p_rot - rs["el_new"])
                    p = p_rot
        v.co = p

    mesh_obj.data.update()

    # Recenter X around 0 after stance change and smooth axilla/groin skin folds
    apply_smooth_region(
        mesh_obj,
        lambda p: max(
            smoothstep(0.68 * norm_h, 0.74 * norm_h, p.z)
            * (1.0 - smoothstep(0.79 * norm_h, 0.84 * norm_h, p.z))
            * smoothstep(0.11, 0.16, abs(p.x))
            * (1.0 - smoothstep(0.20, 0.26, abs(p.x))),
            smoothstep(0.39 * norm_h, 0.45 * norm_h, p.z)
            * (1.0 - smoothstep(0.49 * norm_h, 0.54 * norm_h, p.z))
            * (1.0 - smoothstep(0.10, 0.18, abs(p.x))),
        ),
        iterations=5,
        factor=0.26,
    )

    male_arm_joints = {}
    extra_pts = []
    for side in ("Left", "Right"):
        rs = rig_side[side]
        sh_p = rs["sh"].copy()
        el_p = rs["el_new"].copy()
        wr_p = rs["wr_new"].copy()
        hd_p = rs["hand_new"].copy()
        male_arm_joints[side] = {"shoulder": sh_p, "elbow": el_p, "wrist": wr_p, "hand_tip": hd_p}
        extra_pts.extend((sh_p, el_p, wr_p, hd_p))

    normalize_mesh_to_height(mesh_obj, h, extra_points=extra_pts)
    return arm_side, male_sh_weight, male_arm_joints


def unwrap_and_paint_male_textures(mesh_obj, spec, arm_side=None):
    h = spec["height"]
    scale_h = h / 1.78
    is_fatman = spec["family"] == "male_fatman_base"

    for poly in mesh_obj.data.polygons:
        poly.use_smooth = True

    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = mesh_obj
    mesh_obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.015)
    bpy.ops.object.mode_set(mode="OBJECT")

    tex_size = 1024
    pos_map, valid_map, valid_d, arm_map, nrm_map, cav_map = rasterize_uv_attributes(
        mesh_obj, tex_size, arm_side=arm_side, include_normals=True
    )
    px = pos_map[..., 0] / scale_h
    py = pos_map[..., 1] / scale_h
    pz = pos_map[..., 2] / h
    nz = nrm_map[..., 2]

    skin = np.array(spec["skin_rgb"], dtype=np.float32)
    lip = np.array(spec["lip_rgb"], dtype=np.float32)
    hair = np.array(spec["hair_rgb"], dtype=np.float32)
    shorts = np.array(spec["shorts_rgb"], dtype=np.float32)

    img_rgb = np.zeros((tex_size, tex_size, 3), dtype=np.float32)
    img_rgb[valid_d] = skin

    # Subtle studio concavity AO + softbox top fill matching real scanned dermal tone
    ao_term = np.clip(cav_map, 0.0, 1.0) * 0.065
    top_fill = np.clip(nz, -0.3, 1.0) * 0.022
    tone_mod = (1.0 - ao_term + top_fill)[..., None]
    img_rgb[valid_d] = np.clip(img_rgb[valid_d] * tone_mod[valid_d], 0.0, 1.0)

    head_pts = [v.co for v in mesh_obj.data.vertices if v.co.z > 0.87 * h]
    head_cy = (sum(p.y for p in head_pts) / max(1, len(head_pts))) / scale_h

    front_face = valid_d & (pz >= 0.86) & (py < head_cy - 0.012)
    cheek_m = front_face.astype(np.float32) * np.exp(-((pz - 0.920) / 0.018) ** 2) * np.exp(-((abs(px) - 0.036) / 0.024) ** 2)
    img_rgb[..., 0] += 0.028 * cheek_m
    img_rgb[..., 1] -= 0.014 * cheek_m
    img_rgb[..., 2] -= 0.018 * cheek_m

    brow_z = 0.946 if is_fatman else 0.944
    eye_z = 0.935 if is_fatman else 0.934
    eye_x = 0.031 if is_fatman else 0.028
    mouth_z = 0.898 if is_fatman else 0.894

    # Soft sculptural studio definition (no cartoon black hair cap or button eye dots)
    ff = front_face.astype(np.float32)
    brow_m = ff * np.exp(-((pz - brow_z) / 0.005) ** 2) * np.exp(-((abs(px) - eye_x) / 0.016) ** 2) * 0.16
    eye_m = ff * np.exp(-((pz - eye_z) / 0.0045) ** 2) * np.exp(-((abs(px) - eye_x) / 0.012) ** 2) * 0.14
    lip_m = ff * np.exp(-((pz - mouth_z) / 0.0060) ** 2) * np.exp(-(px / 0.022) ** 2) * 0.34

    brow_col = hair * 0.35 + skin * 0.65
    for c in range(3):
        img_rgb[..., c] = img_rgb[..., c] * (1.0 - brow_m) + brow_col[c] * brow_m
        img_rgb[..., c] = img_rgb[..., c] * (1.0 - eye_m) + (skin[c] * 0.84) * eye_m
        img_rgb[..., c] = img_rgb[..., c] * (1.0 - lip_m) + lip[c] * lip_m

    # Seamless full-hip athletic boxer-briefs (no abs(px) < 0.23 clip so broad/fatman hips stay 100% solid)
    waist_dip = 0.008 * np.clip((-py) / 0.12, -1.0, 1.0)
    shorts_top = (0.534 if is_fatman else 0.540) - waist_dip
    shorts_bot = 0.408 if is_fatman else 0.415
    on_pelvis_d = valid_d & (arm_map < 0.35)
    shorts_m = on_pelvis_d & (pz >= shorts_bot) & (pz <= shorts_top)
    waistband_m = on_pelvis_d & (pz >= shorts_top - 0.015) & (pz <= shorts_top)
    weave = 0.96 + 0.04 * np.sin((pz * 240.0) * math.pi)
    img_rgb[shorts_m] = np.clip(shorts[None, :] * weave[shorts_m, None], 0.0, 1.0)
    img_rgb[waistband_m] = np.clip(shorts * 0.72, 0.0, 1.0)

    knee_warm = (valid_d & (py < 0.08)).astype(np.float32) * np.exp(-((pz - 0.28) / 0.04) ** 2) * 0.026
    img_rgb[..., 0] = np.clip(img_rgb[..., 0] + knee_warm, 0.0, 1.0)
    img_rgb[..., 1] = np.clip(img_rgb[..., 1] - knee_warm * 0.5, 0.0, 1.0)

    img_rgb, _ = dilate_float_map(img_rgb, valid_d, passes=8)

    # IMPORTANT: Set colorspace BEFORE writing pixels (changing colorspace afterwards wipes Blender 5.2 image buffers!)
    cimg = bpy.data.images.new(f"{spec['source']}_Color", width=tex_size, height=tex_size, alpha=False)
    cimg.colorspace_settings.name = "sRGB"
    rgba = np.ones((tex_size, tex_size, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(img_rgb, 0.0, 1.0)
    cimg.pixels.foreach_set(rgba.ravel())
    cimg.update()
    cimg.pack()

    orm_size = 512
    oimg = bpy.data.images.new(f"{spec['source']}_ORM", width=orm_size, height=orm_size, alpha=False)
    oimg.colorspace_settings.name = "Non-Color"
    s_small = shorts_m[::2, ::2]
    orm_arr = np.ones((orm_size, orm_size, 4), dtype=np.float32)
    orm_arr[..., 0] = 1.0
    orm_arr[..., 1] = 0.65
    orm_arr[s_small, 1] = 0.86
    orm_arr[..., 2] = 0.02
    oimg.pixels.foreach_set(orm_arr.ravel())
    oimg.update()
    oimg.pack()

    mat = bpy.data.materials.new("StudioSkin")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Specular IOR Level"].default_value = 0.30
    bsdf.inputs["Roughness"].default_value = 1.0
    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = cimg
    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.image = oimg
    sep = nt.nodes.new("ShaderNodeSeparateColor")

    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    mesh_obj.data.materials.clear()
    mesh_obj.data.materials.append(mat)


# ---------------------------------------------------------------------------
# Anatomical Landmark Armature & Partitioned Skin Weighting (Zero Taffy Tears)
# ---------------------------------------------------------------------------

def measure_posed_landmarks(mesh_obj, pts, spec, arm_side=None, h_override=None):
    """Measure exact glenoid shoulder, elbow, wrist, hip, knee, ankle joints."""
    h = h_override if h_override is not None else spec["height"]
    scale_h = h / 1.78
    s_fem = h / 1.67
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    cx = (bmin.x + bmax.x) * 0.5
    is_woman = spec["family"] in ("woman", "girl")
    is_fatman = spec["family"] == "male_fatman_base"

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

    fallback_wall = 0.132 * s_fem if is_woman else (0.205 * scale_h if is_fatman else 0.172 * scale_h)
    max_axilla = 0.165 * s_fem if is_woman else (0.228 * scale_h if is_fatman else 0.192 * scale_h)
    gap_map = detect_torso_arm_gap_x(pts, h, z_frac_range=(0.65, 0.73), fallback=fallback_wall)

    joints = {
        "torso_cy": cy_torso,
        "hips": Vector((0.0, pelvis_c.y, 0.48 * h)),
        "spine": Vector((0.0, spine_c.y, 0.59 * h)),
        "chest": Vector((0.0, chest_c.y, 0.71 * h)),
        "neck": Vector((0.0, neck_c.y, 0.81 * h)),
        "head": Vector((0.0, head_c.y, 0.875 * h)),
        "head_top": Vector((0.0, head_c.y, 0.975 * h)),
    }

    for side, sign in (("Left", -1), ("Right", 1)):
        axilla_x = min(gap_map[side], max_axilla)
        sh_x_center = axilla_x + 0.008 * s_fem
        sh_pts = [p for p in pts if 0.745 * h <= p.z <= 0.805 * h and abs(sign * p.x - sh_x_center) < 0.035 * s_fem]
        sy = sum(p.y for p in sh_pts) / len(sh_pts) if sh_pts else cy_torso
        shoulder = Vector((sign * sh_x_center, sy, 0.778 * h))

        def arm_centroid(z_lo, z_hi, fallback):
            if arm_side is not None:
                sel = [p for idx, p in enumerate(pts) if arm_side[idx] == side and z_lo <= p.z <= z_hi]
                if sel:
                    return sum(sel, Vector((0, 0, 0))) / len(sel)
            sel = [p for p in pts if z_lo <= p.z <= z_hi and sign * p.x > axilla_x]
            return sum(sel, Vector((0, 0, 0))) / len(sel) if sel else Vector(fallback)

        elbow = arm_centroid(0.620 * h, 0.670 * h, (shoulder.x + sign * 0.035 * s_fem, shoulder.y + 0.01 * s_fem, 0.645 * h))
        wrist = arm_centroid(0.495 * h, 0.540 * h, (elbow.x + sign * 0.025 * s_fem, elbow.y - 0.02 * s_fem, 0.518 * h))
        hand_tip = arm_centroid(0.415 * h, 0.455 * h, (wrist.x, wrist.y - 0.01 * s_fem, 0.43 * h))

        hip_j = centroid(
            lambda p, s=sign, ax=axilla_x: 0.44 * h <= p.z <= 0.48 * h and 0.02 * h <= s * p.x <= ax,
            (sign * 0.08 * scale_h, pelvis_c.y, 0.465 * h),
        )
        knee_j = centroid(
            lambda p, s=sign: 0.26 * h <= p.z <= 0.30 * h and s * p.x > 0.008 * s_fem and s * p.x < 0.16 * s_fem,
            (hip_j.x * 0.92, hip_j.y, 0.28 * h),
        )
        ankle_j = centroid(
            lambda p, s=sign: 0.04 * h <= p.z <= 0.075 * h and s * p.x > 0.006 * s_fem and s * p.x < 0.15 * s_fem,
            (knee_j.x * 0.92, knee_j.y, 0.055 * h),
        )
        foot_front = centroid(
            lambda p, s=sign: p.z < 0.03 * h and p.y < ankle_j.y - 0.05 * s_fem and s * p.x > 0.004,
            (ankle_j.x, ankle_j.y - 0.11 * s_fem, 0.015 * h),
        )
        toe_end = Vector((foot_front.x, foot_front.y - 0.045 * s_fem, 0.012 * h))

        joints[side] = {
            "shoulder": shoulder,
            "elbow": elbow,
            "wrist": wrist,
            "hand_tip": hand_tip,
            "hip": hip_j,
            "knee": knee_j,
            "ankle": ankle_j,
            "foot": foot_front,
            "toe": toe_end,
            "axilla_x": axilla_x,
        }

    return joints


def height_scale(h):
    return h / 1.67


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


def bind_mesh_partitioned(mesh_obj, armature, pts, arm_side, arm_signed_cut, joints, spec, male_sh_weights=None):
    """Assign topologically isolated limb skinning with smooth axial cosine blends."""
    for poly in mesh_obj.data.polygons:
        poly.use_smooth = True

    mesh_obj.parent = armature
    mod = mesh_obj.modifiers.new(name="BerryStudio Armature", type="ARMATURE")
    mod.object = armature

    h = spec["height"]
    groups = {bone.name: mesh_obj.vertex_groups.new(name=bone.name) for bone in armature.data.bones}

    jL, jR = joints["Left"], joints["Right"]
    z_hips = joints["hips"].z
    z_spine = joints["spine"].z
    z_chest = joints["chest"].z
    z_neck = joints["neck"].z
    z_head = joints["head"].z

    # Precompute unit axis vectors along arm chains for axial joint projection
    arm_axes = {}
    for side in ("Left", "Right"):
        js = joints[side]
        sh, el, wr = js["shoulder"], js["elbow"], js["wrist"]
        u_arm = (el - sh).normalized()
        u_fore = (wr - el).normalized()
        arm_axes[side] = (sh, el, wr, u_arm, u_fore, max(0.025, (el - sh).length * 0.14), max(0.020, (wr - el).length * 0.14))

    for v in mesh_obj.data.vertices:
        idx = v.index
        p = v.co
        w_map = {}

        side = arm_side[idx]
        if side is not None:
            sh, el, wr, u_arm, u_fore, b_el, b_wr = arm_axes[side]
            sd = arm_signed_cut[idx]
            if male_sh_weights is not None and male_sh_weights[idx] > 0.0:
                w_sh = male_sh_weights[idx]
            else:
                w_sh = smoothstep(-0.014 * h, 0.020 * h, sd)
                if p.z < 0.735 * h:
                    below_pit = smoothstep(0.735 * h, 0.700 * h, p.z)
                    w_sh = w_sh + (1.0 - w_sh) * below_pit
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

        items = sorted(((k, val) for k, val in w_map.items() if val > 1e-4), key=lambda kv: kv[1], reverse=True)[:4]
        total = sum(val for _, val in items) or 1.0
        for name, val in items:
            groups[name].add([idx], val / total, "REPLACE")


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

    is_woman_src = spec["source"] == "woman.glb"
    is_fatman_src = spec["source"] == "FatMan.glb"
    remove_loose_and_stand(mesh_obj, strip_stand=is_woman_src, keep_largest_component=is_fatman_src)

    if is_woman_src:
        bm_weld = bmesh.new()
        bm_weld.from_mesh(mesh_obj.data)
        bmesh.ops.remove_doubles(bm_weld, verts=bm_weld.verts, dist=0.00025)
        bm_weld.to_mesh(mesh_obj.data)
        bm_weld.free()
        mesh_obj.data.update()

    dec_ratio = spec["decimate"]
    if dec_ratio < 0.99:
        dec = mesh_obj.modifiers.new("Decimate", "DECIMATE")
        dec.ratio = dec_ratio
        bpy.ops.object.modifier_apply(modifier=dec.name)

    mesh_obj.select_set(False)

    male_sh_weights = None
    if is_woman_src:
        # Compute clean topological arm partition at canonical 1.67m BEFORE child/curvy sculpting!
        base_h = 1.67
        normalize_mesh_to_height(mesh_obj, base_h)
        pts_base, adj_base = build_spatial_adjacency(mesh_obj)
        joints_base = measure_posed_landmarks(mesh_obj, pts_base, spec, h_override=base_h)
        arm_side, _ = compute_arm_partition(pts_base, adj_base, joints_base, spec, h_override=base_h)

        normalize_mesh_to_height(mesh_obj, spec["height"])
        sculpt_woman_variant(mesh_obj, spec, spec["height"], arm_side=arm_side)
        pts = [v.co.copy() for v in mesh_obj.data.vertices]
        joints = measure_posed_landmarks(mesh_obj, pts, spec, arm_side=arm_side)
        arm_signed_cut = compute_armscye_cut_distances(pts, joints, arm_side, spec["height"])
    else:
        arm_side, male_sh_weights, male_arm_joints = normalize_male_stance_and_proportions(mesh_obj, spec)
        pts = [v.co.copy() for v in mesh_obj.data.vertices]
        joints = measure_posed_landmarks(mesh_obj, pts, spec, arm_side=arm_side)
        for side in ("Left", "Right"):
            for k, pt in male_arm_joints[side].items():
                joints[side][k] = pt
        arm_signed_cut = compute_armscye_cut_distances(pts, joints, arm_side, spec["height"])

    if is_woman_src:
        process_woman_textures(mesh_obj, spec, spec["height"], arm_side=arm_side)
    else:
        unwrap_and_paint_male_textures(mesh_obj, spec, arm_side=arm_side)

    for poly in mesh_obj.data.polygons:
        poly.use_smooth = True

    return mesh_obj, spec, pts, arm_side, arm_signed_cut, joints, male_sh_weights


def export_glb(filepath, with_animations=False):
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        export_image_format="JPEG",
        export_jpeg_quality=88,
        export_animations=with_animations,
        export_nla_strips=False,
        export_all_influences=True,
        export_shared_accessors=True,
        export_yup=True,
    )


def build_asset(root, rigged_dir, static_dir, asset_id, skip_static=False):
    mesh_obj, spec, pts, arm_side, arm_signed_cut, joints, male_sh_weights = prepare_asset(root, asset_id)

    if not skip_static and static_dir is not None:
        static_path = static_dir / f"{asset_id}.glb"
        export_glb(static_path, with_animations=False)
        print(f"STATIC  {asset_id} -> {static_path} ({static_path.stat().st_size // 1024} KB)")

    armature = make_armature_from_landmarks(joints)
    bind_mesh_partitioned(mesh_obj, armature, pts, arm_side, arm_signed_cut, joints, spec, male_sh_weights=male_sh_weights)
    add_walk_action(armature)

    rigged_path = rigged_dir / f"{asset_id}.glb"
    export_glb(rigged_path, with_animations=True)
    size_kb = rigged_path.stat().st_size // 1024
    arm_verts = sum(1 for s in arm_side if s is not None)
    print(f"RIGGED  {asset_id} -> {rigged_path} ({size_kb} KB, verts={len(pts)}, armVerts={arm_verts}, shX=[{joints['Left']['shoulder'].x:.3f},{joints['Right']['shoulder'].x:.3f}])")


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
