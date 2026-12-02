"""从语义分组裁出可见区域，叠入完整候选，然后在部件内继续细切。"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image, ImageDraw
from transformers import SamModel, SamProcessor


def pixels(points, size):
    return np.asarray(points, dtype=np.float32) * np.asarray(size, dtype=np.float32)


class Segmenter:
    def __init__(self, model_dir):
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.processor = SamProcessor.from_pretrained(model_dir, local_files_only=True)
        self.model = SamModel.from_pretrained(model_dir, local_files_only=True).to(self.device).eval()

    @torch.inference_mode()
    def cut(self, image, prompt):
        positive = prompt["positive"]
        negative = prompt.get("negative", [])
        points = pixels(positive + negative, image.size)
        box = pixels(np.array(prompt["box"]).reshape(2, 2), image.size).flatten()
        inputs = self.processor(
            images=on_background(image), input_points=[points.tolist()],
            input_labels=[[1] * len(positive) + [0] * len(negative)],
            input_boxes=[[box.tolist()]], return_tensors="pt",
        )
        forward = {k: inputs[k].to(self.device) for k in
                   ("pixel_values", "input_points", "input_labels", "input_boxes")}
        output = self.model(**forward, multimask_output=True)
        masks = self.processor.post_process_masks(
            output.pred_masks.cpu(), inputs["original_sizes"], inputs["reshaped_input_sizes"]
        )[0][0].numpy()
        # 提示点匹配数优先，匹配数相同再比较模型评分。
        x, y = np.clip(np.rint(points).astype(int), 0, np.array(image.size) - 1).T
        expected = np.arange(len(points)) < len(positive)
        matched = (masks[:, y, x] == expected).sum(axis=1)
        scores = output.iou_scores[0, 0].cpu().numpy()
        chosen = max(range(len(masks)), key=lambda i: (matched[i], scores[i]))
        mask = masks[chosen]
        if prompt.get("refine_edges"):
            # 将 SAM 掩膜作为软提示，用原画局部颜色把边界吸附到线稿上。
            rgb = np.asarray(on_background(image))
            allowed = cv2.dilate(mask.astype("uint8"), np.ones((11, 11), np.uint8))
            trimap = np.where(mask, cv2.GC_PR_FGD, cv2.GC_PR_BGD).astype("uint8")
            trimap[allowed == 0] = cv2.GC_BGD
            for i, (px, py) in enumerate(zip(x, y)):
                cv2.circle(trimap, (int(px), int(py)), 3, int(i < len(positive)), -1)
            if np.any(trimap % 2) and not np.all(trimap % 2):
                cv2.setRNGSeed(17)
                cv2.grabCut(rgb, trimap, None, np.zeros((1, 65)), np.zeros((1, 65)), 4, cv2.GC_INIT_WITH_MASK)
                mask = (trimap % 2) == 1
        if "solid_rows" in prompt:
            mask = fill_solid_rows(mask, prompt["solid_rows"])
        return mask


def fill_solid_rows(mask, limits):
    """指定区间的衣片在水平方向连续，可跨过腰带和褶皱的深色断口。"""
    _, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype("uint8"))
    keep = stats[:, cv2.CC_STAT_AREA] > max(20, mask.size // 2000)
    keep[0] = False
    clean = keep[labels]
    rows = np.flatnonzero(clean.any(axis=1))
    if not len(rows):
        return clean
    left = clean[rows].argmax(axis=1)
    right = clean.shape[1] - 1 - clean[rows, ::-1].argmax(axis=1)
    start, stop = np.rint(np.array(limits) * clean.shape[0]).astype(int)
    for y in range(max(start, rows[0]), min(stop, rows[-1] + 1)):
        x1, x2 = np.rint([np.interp(y, rows, left), np.interp(y, rows, right)]).astype(int)
        clean[y, x1:x2 + 1] = True
    # 黑色腰带可能让整行只剩一小截，沿上下连续的衣片补齐窄断口。
    reach = 2 * max(1, round(.015 * clean.shape[0])) + 1
    closed = cv2.morphologyEx(clean.astype("uint8"), cv2.MORPH_CLOSE, np.ones((reach, 1), np.uint8))
    clean[start:stop] |= closed[start:stop].astype(bool)
    return clean


def on_background(image):
    background = Image.new("RGBA", image.size, (250, 250, 250, 255))
    return Image.alpha_composite(background, image.convert("RGBA")).convert("RGB")


def selected(image, mask):
    layer = np.asarray(image.convert("RGBA")).copy()
    layer[(~mask) | (layer[:, :, 3] == 0)] = 0
    return Image.fromarray(layer)


def comparison_mask(size, polygon):
    mask = Image.new("1", size)
    if polygon:
        ImageDraw.Draw(mask).polygon([tuple(p) for p in polygon], fill=1)
    return np.asarray(mask, dtype=bool)


def aligned_candidate(path, target_size, anchors):
    candidate = np.asarray(Image.open(path).convert("RGBA")).copy()
    candidate[candidate[:, :, 3] <= 3] = 0  # 透明边距内的低幅编码噪点
    src = pixels([a["candidate"] for a in anchors], (candidate.shape[1], candidate.shape[0]))
    dst = pixels([a["target"] for a in anchors], target_size)
    # 最小二乘相似变换允许平移、旋转与等比缩放，保持原有身体比例。
    rows = []
    for x, y in src:
        rows.extend(([x, -y, 1, 0], [y, x, 0, 1]))
    if np.linalg.matrix_rank(rows) < 4:
        raise ValueError("对齐至少需要两个不重合的候选锚点")
    a, b, tx, ty = np.linalg.lstsq(rows, dst.ravel(), rcond=None)[0]
    matrix = np.array([[a, -b, tx], [b, a, ty]])
    # 在预乘透明度的颜色上插值，避免产生黑边。
    premul = np.asarray(Image.fromarray(candidate).convert("RGBa"))
    warped = cv2.warpAffine(premul, matrix, target_size, flags=cv2.INTER_LINEAR)
    aligned = Image.frombytes("RGBa", target_size, warped.tobytes()).convert("RGBA")
    residual = src @ matrix[:, :2].T + matrix[:, 2] - dst
    return aligned, {"candidate_to_crop": matrix.tolist(),
                     "max_anchor_error_px": round(float(np.linalg.norm(residual, axis=1).max()), 2)}


def split_children(whole, children, segmenter, directory):
    available = np.asarray(whole.getchannel("A")) > 0
    paths = []
    for child in children:
        mask = segmenter.cut(whole, child["segment"]) & available
        filename = child["id"] + ".png"
        selected(whole, mask).save(directory / filename)
        available &= ~mask
        paths.append(filename)
    selected(whole, available).save(directory / "remainder.png")
    return paths + ["remainder.png"]


def build(plan_path, output_dir, model_dir):
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    base = plan_path.parent
    source = Image.open(base / plan["image"]).convert("RGBA")
    if list(source.size) != plan["size"]:
        raise ValueError("原图尺寸与分组方案不匹配")
    segmenter = Segmenter(model_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    manifest = {"source_size": source.size, "parts": []}
    views = {}
    for part in plan["parts"]:
        crop = part["crop"]
        if not (0 <= crop[0] < crop[2] <= source.width and 0 <= crop[1] < crop[3] <= source.height):
            raise ValueError(f"{part['id']} 的裁区超出画布")
        patch = source.crop(crop)
        hidden = comparison_mask(patch.size, part.get("holdout_polygon"))
        guide = patch.copy()
        if part.get("holdout_polygon"):
            guide.paste(tuple(part["holdout_color"]) + (255,), mask=Image.fromarray(hidden))
        observed = np.zeros(hidden.shape, dtype=bool)
        if part["visibility"] != "unseen":
            observed = segmenter.cut(guide, part["segment"]) & ~hidden
        views[part["id"]] = (guide, observed, hidden, crop)
    for part in plan["parts"]:
        name = part["id"]
        directory = output_dir / name
        directory.mkdir(exist_ok=True)
        guide, raw_mask, hidden, crop = views[name]
        observed = raw_mask.copy()
        blocked = np.zeros_like(observed)
        for front in part.get("occluded_by", []):
            if front not in views or part["visibility"] == "unseen":
                continue
            _, front_mask, _, (fx, fy, _, _) = views[front]
            relative = (crop[0] - fx, crop[1] - fy, crop[2] - fx, crop[3] - fy)
            blocked |= np.asarray(Image.fromarray(front_mask).crop(relative))
        # 简图可圈定交界处混进前层线稿的区域，明确将其归入补绘。
        if part.get("uncertain_polygons"):
            blocked = cv2.dilate(blocked.astype("uint8"), np.ones((5, 5), np.uint8)).astype(bool)
            for polygon in part["uncertain_polygons"]:
                local_points = np.rint(pixels(polygon, guide.size)).astype(int).tolist()
                blocked |= comparison_mask(guide.size, local_points)
        observed &= ~blocked
        visible = selected(guide, observed)
        visible.save(directory / "visible.png")
        info = {"id": name, "label": part["label"], "crop": crop, "visibility": part["visibility"],
                "occluded_by": part.get("occluded_by", []), "in_front_of": part.get("in_front_of", []),
                "observed_pixels": int(np.count_nonzero(np.asarray(visible.getchannel("A"))))}
        whole = visible
        if "generated" in part:
            candidate, transform = aligned_candidate(base / part["generated"], guide.size, part["anchors"])
            permitted = np.asarray(visible.getchannel("A")) == 0
            if part.get("holdout_polygon"):
                permitted &= hidden
            elif part.get("uncertain_polygons"):
                permitted &= blocked
            inferred = selected(candidate, permitted)
            whole = Image.alpha_composite(inferred, visible)
            inferred.save(directory / "inferred.png")
            info.update(transform, inferred_pixels=int(np.count_nonzero(np.asarray(inferred.getchannel("A")))))
        whole.save(directory / "complete.png")
        if part.get("children"):
            info["children"] = split_children(whole, part["children"], segmenter, directory)
        manifest["parts"].append(info)
        print(f"{name}: {info['observed_pixels']} observed, {info.get('inferred_pixels', 0)} inferred", flush=True)
    (output_dir / "layers.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, default=root / "study/silver-twin/parts.json")
    parser.add_argument("--out", type=Path, default=root / "study/silver-twin/result")
    parser.add_argument("--model", type=Path, default=root / "models/slimsam")
    args = parser.parse_args()
    build(args.plan, args.out, args.model)
