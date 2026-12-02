"""对白发样例执行藏指对照、部件回拼和绕腰露出检查，输出对照图。"""
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps


HERE = Path(__file__).resolve().parent
RESULT = HERE / "result"
GUIDES = {"head": "head-guide.png", "hand-right": "hand-occluded.png", "torso": "torso-guide.png"}
NAVY = (38, 50, 70)
MUTED = (78, 98, 119)
AQUA = (32, 153, 153)
CORAL = (224, 111, 100)


def image(part, layer):
    return Image.open(RESULT / part / (layer + ".png")).convert("RGBA")


def alpha(layer):
    return np.asarray(layer.getchannel("A"))


def over(bg, fg):
    return Image.alpha_composite(bg, fg)


def hand_reference(patch):
    """仅用于验收。原图手部偏暖，取通过腕部的连通区域并填补内部线稿孔隙。"""
    rgb = np.asarray(patch.convert("RGB"), dtype=np.int16)
    r, g, b = rgb.transpose(2, 0, 1)
    warm = ((r - b > 12) & (r - g > 6)).astype("uint8")
    _, components = cv2.connectedComponents(warm)
    component = components[57, 85]
    if component == 0:
        raise ValueError("未找到经过腕部参考点的色块")
    contours, _ = cv2.findContours((components == component).astype("uint8"),
                                    cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    return cv2.drawContours(np.zeros_like(warm), contours, -1, 1, cv2.FILLED).astype(bool)


def rotated(layer, angle, pivot):
    return layer.rotate(angle, Image.Resampling.BICUBIC, center=pivot)


def check(plan):
    source = Image.open(HERE / plan["image"]).convert("RGBA")
    manifest = json.loads((RESULT / "layers.json").read_text(encoding="utf-8"))
    stats = {"source_pixel_mismatches": {}, "anchor_errors_px": {}}
    for part in manifest["parts"]:
        name = part["id"]
        original = np.asarray(source.crop(part["crop"]))
        visible = np.asarray(image(name, "visible"))
        complete = np.asarray(image(name, "complete"))
        seen = visible[:, :, 3] > 0
        errors = np.any((original != visible) | (complete != visible), axis=2)
        stats["source_pixel_mismatches"][name] = int((seen & errors).sum())
        if "max_anchor_error_px" in part:
            stats["anchor_errors_px"][name] = part["max_anchor_error_px"]
            inferred = np.asarray(image(name, "inferred"))[:, :, 3] > 0
            assert not np.any(inferred & seen), "推测与原画掩膜重叠"
    assert not any(stats["source_pixel_mismatches"].values()), "可见像素发生改变"
    head = image("head", "complete")
    eyes = over(image("head", "eye-right"), image("head", "eye-left"))
    pieces = [image("head", n) for n in ("eye-left", "eye-right", "remainder")]
    union = sum((alpha(p) > 0).astype("uint8") for p in pieces)
    rebuilt = over(image("head", "remainder"), eyes)
    stats["head_child_overlap_px"] = int((union > 1).sum())
    stats["head_rebuild_mismatches_px"] = int(np.any(np.asarray(head) != np.asarray(rebuilt), axis=2).sum())
    assert max(stats["head_child_overlap_px"], stats["head_rebuild_mismatches_px"]) == 0
    assert all(np.count_nonzero(alpha(p)) for p in pieces), "子片为空"
    hand = next(p for p in plan["parts"] if p["id"] == "hand-right")
    original_hand = source.crop(hand["crop"])
    board = Image.new("1", original_hand.size)
    ImageDraw.Draw(board).polygon([tuple(p) for p in hand["holdout_polygon"]], fill=1)
    held = np.asarray(board, dtype=bool)
    supplied = np.asarray(Image.open(HERE / GUIDES["hand-right"]).convert("RGB"))
    recomputed = np.asarray(original_hand.convert("RGB")).copy()
    recomputed[held] = hand["holdout_color"]
    stats["hand_guide_mismatches_px"] = int(np.any(recomputed != supplied, axis=2).sum())
    assert stats["hand_guide_mismatches_px"] == 0, "验收遮挡图与提供给绘图模型的参考图不一致"
    assert not np.any((alpha(image("hand-right", "visible")) > 0) & held), "遮挡区混入原画"
    predicted = alpha(image("hand-right", "inferred")) >= 128
    assert not np.any(predicted & ~held), "生成的手超出已知遮挡"
    truth = hand_reference(original_hand) & held
    inter = int((truth & predicted).sum())
    union_count = int((truth | predicted).sum())
    stats["hand_holdout"] = {"reference_px": int(truth.sum()), "predicted_px": int(predicted.sum()),
                             "intersection_px": inter, "union_px": union_count,
                             "iou": round(inter / union_count, 4)}
    diff = np.asarray(original_hand.convert("RGB")).copy()
    for active, color in [(truth & ~predicted, AQUA), (predicted & ~truth, CORAL)]:
        diff[active] = np.rint(.22 * diff[active] + .78 * np.array(color)).astype("uint8")
    torso = image("torso", "complete")
    assert not np.any(alpha(image("torso", "visible"))) and np.any(alpha(torso))
    dress = image("dress", "visible")
    pivot = (round(torso.width * .50), round(torso.height * .452))
    stats["torso_pivot_crop_px"] = pivot
    probes = {}
    for angle in [-15, 0, 15]:
        active = alpha(rotated(torso, angle, pivot)) >= 128
        exposed = active & (alpha(dress) < 128)
        probes[str(angle)] = {"exposed_px": int(exposed.sum()),
                              "proportion": round(float(exposed.sum() / active.sum()), 4)}
    stats["torso_dress_exposure"] = probes
    if probes["0"]["exposed_px"]:
        verdict = "静止时外露，复查前层衣片和躯干对齐"
    elif any(p["exposed_px"] for p in probes.values()):
        verdict = "静止遮挡通过，转动时需检查外露边缘"
    else:
        verdict = "在本次探测角度内都由衣片覆盖"
    stats["torso_screen"] = verdict
    (RESULT / "checks.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")
    return stats, eyes, Image.fromarray(diff).convert("RGBA"), pivot


def font(size, bold=False):
    for family in (("msyhbd.ttc" if bold else "msyh.ttc"), "NotoSansCJK-Regular.ttc", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(family, size)
        except OSError:
            continue
    return ImageFont.load_default()


def tile(sheet, layer, position, size, backing):
    x, y = position
    tw, th = size
    rounded = Image.new("RGB", size, backing)
    img = ImageOps.contain(layer.convert("RGBA"), size, Image.Resampling.LANCZOS)
    rounded.paste(img, ((tw - img.width) // 2, (th - img.height) // 2), img)
    clip = Image.new("L", size)
    ImageDraw.Draw(clip).rounded_rectangle((0, 0, tw - 1, th - 1), radius=12, fill=255)
    sheet.paste(rounded, (x, y), clip)


def board_and_motion(stats, eyes, hand_diff, pivot):
    head, hand, torso = [image(n, "complete") for n in ("head", "hand-right", "torso")]
    hair = image("hair-front", "visible")
    dress = image("dress", "visible")
    hw = head.width
    slide = hair.transform(hair.size, Image.Transform.AFFINE, (1, 0, -round(.15 * hw), 0, 1, 0))
    stage = lambda a: over(rotated(torso, a, pivot), dress)
    head_frame = (70, 0, 488, 459)
    rows = [
        ("头部", "刘海遮住额头和耳缘", ["原画", "补全头底", "从完整头底切出的双眼", "平移刘海后"],
         [Image.open(HERE / GUIDES["head"]).crop(head_frame), head.crop(head_frame),
          eyes.crop((138, 212, 418, 358)), over(head, slide).crop(head_frame)]),
        ("右手", "实验遮住指尖，保留原图供对照", ["模型接收的图", "可见的腕、掌", "接回补绘的指尖", "青色为原轮廓独有，珊瑚色为补绘独有"],
         [Image.open(HERE / GUIDES["hand-right"]), image("hand-right", "visible"), hand, hand_diff]),
        ("躯干", "完全被衣服遮挡", ["原画", "生成的隐藏躯干", "衣服盖回 · 0°", "固定衣服，躯干绕腰转 15°"],
         [Image.open(HERE / GUIDES["torso"]), torso, stage(0), stage(15)]),
    ]
    sheet = Image.new("RGB", (1128, 1004), (249, 247, 244))
    d = ImageDraw.Draw(sheet)
    d.text((32, 20), "单张立绘的遮挡补全试验", font=font(33, True), fill=NAVY)
    d.text((34, 70), "原画可见区保留像素，生成区单独存层。移动遮挡物可检查接缝。", font=font(17), fill=MUTED)
    for i, (title, desc, tags, parts) in enumerate(rows):
        y = 116 + 284 * i
        d.text((32, y), title, font=font(23, True), fill=NAVY)
        d.text((106, y + 4), desc, font=font(16), fill=MUTED)
        for j, (tag, part) in enumerate(zip(tags, parts)):
            x = 32 + j * 270
            tile(sheet, part, (x, y + 39), (257, 196), (224, 232, 236))
            d.text((x, y + 243), tag, font=font(13 if len(tag) > 16 else 15), fill=MUTED)
    hand_score = stats["hand_holdout"]["iou"]
    ex = stats["torso_dress_exposure"]
    d.text((34, 968), f"遮住指尖后的轮廓 IoU  {hand_score:.2f}     ·     躯干在裙层外显露  0° {ex['0']['proportion']:.1%}   /   15° {ex['15']['proportion']:.1%}",
           font=font(15), fill=NAVY)
    sheet.save(RESULT / "comparison.jpg", quality=92, subsampling=0)
    # 关节探针用固定衣片，左右两格展示同一个躯干的角度。
    frames = []
    angles = list(range(-15, 16, 3)) + list(range(12, -15, -3))
    for angle in angles:
        frame = Image.new("RGB", (600, 344), (249, 247, 244))
        f = ImageDraw.Draw(frame)
        f.text((18, 9), f"绕腰旋转  {angle:+d}°", font=font(19, True), fill=NAVY)
        tile(frame, rotated(torso, angle, pivot), (13, 46), (279, 259), (224, 232, 236))
        tile(frame, stage(angle), (307, 46), (279, 259), (224, 232, 236))
        f.text((16, 312), "推测的完整形体", font=font(15), fill=MUTED)
        f.text((312, 312), "用原画衣片检查外露", font=font(15), fill=MUTED)
        frames.append(frame)
    frames[0].save(RESULT / "torso-motion.gif", save_all=True, append_images=frames[1:],
                   duration=110, loop=0, optimize=False, disposal=2)


if __name__ == "__main__":
    config = json.loads((HERE / "parts.json").read_text(encoding="utf-8"))
    metrics, eyes_layer, hand_view, waist = check(config)
    board_and_motion(metrics, eyes_layer, hand_view, waist)
    print(json.dumps(metrics, ensure_ascii=False, indent=2))
