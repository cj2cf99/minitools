"""从现有白发试样与本机参考视频准备交互预览素材。"""
import argparse
import json
from contextlib import ExitStack
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from sample_body import build_parts
from sample_detail import build_details
from sportswear import build_sportswear


def save_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def write_webp(image, path):
    image.save(path, format="WEBP", lossless=True, method=1)


def transparent_backdrop(source):
    """仅为展示移去与外边界连通的白底，读取原图的对照按钮仍使用原文件。"""
    rgba = np.array(source.convert("RGBA"))
    rgb = rgba[:, :, :3]
    background = (rgb.min(axis=2) >= 248).astype(np.uint8)
    _, labels = cv2.connectedComponents(background)
    exterior = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    rgba[np.isin(labels, exterior[exterior != 0])] = 0
    return Image.fromarray(rgba)


def prepare_art(project, out):
    study = project / "study" / "silver-twin"
    data = json.loads((study / "result/layers.json").read_text(encoding="utf-8"))
    with Image.open(study / "source.png") as src:
        actor = transparent_backdrop(src)
    write_webp(actor, out / "actor.webp")
    info = build_parts(study, data, actor, out)
    # 只继承实际部件之间的遮挡关系，试验挡板不进入人物叠放。
    by_id = {p["id"]: p for p in info}
    for part in data["parts"]:
        fronts = [name for name in part.get("occluded_by", []) if name in by_id]
        if fronts:
            by_id[part["id"]]["occluded_by"] = fronts
    details = build_details(project, out, info, actor.size)
    save_json(out / "parts.json", {"width": actor.width, "height": actor.height, "parts": info, "details": details,
                                  "wear": build_sportswear(out, info, actor.size)})


def extract_motion(video_path, pose_model, hands_model, face_model, out):
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision

    def base(path):
        return BaseOptions(model_asset_buffer=path.read_bytes())

    def extension(points):
        # 指尖到掌指关节的距离与整条指链长度之比，近似手掌张合程度。
        palm = np.array([(p.x, p.y, p.z) for p in points])
        ratios = []
        for start in (5, 9, 13, 17):
            finger = palm[start:start+4]
            span = np.linalg.norm(np.diff(finger, axis=0), axis=1).sum()
            ratios.append(np.linalg.norm(finger[3]-finger[0]) / max(float(span), 1e-6))
        return round(float(np.mean(ratios)), 3)

    frames = []
    with ExitStack() as stack:
        cap = cv2.VideoCapture(str(video_path))
        stack.callback(cap.release)
        if not cap.isOpened():
            raise ValueError("无法读取参考视频")
        fps = cap.get(cv2.CAP_PROP_FPS)
        if fps <= 0:
            raise ValueError("视频没有可用的帧率")
        mode = vision.RunningMode.VIDEO
        pose = stack.enter_context(vision.PoseLandmarker.create_from_options(
            vision.PoseLandmarkerOptions(base_options=base(pose_model), running_mode=mode, num_poses=1)))
        hands = stack.enter_context(vision.HandLandmarker.create_from_options(
            vision.HandLandmarkerOptions(base_options=base(hands_model), running_mode=mode, num_hands=2))) if hands_model else None
        face = stack.enter_context(vision.FaceLandmarker.create_from_options(
            vision.FaceLandmarkerOptions(base_options=base(face_model), running_mode=mode,
                                         num_faces=1, output_face_blendshapes=True))) if face_model else None
        width, height = (round(cap.get(key)) for key in (cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT))
        last = -1
        while True:
            ok, bgr = cap.read()
            if not ok:
                break
            stamp = round(cap.get(cv2.CAP_PROP_POS_MSEC))
            if stamp <= last:
                stamp = max(last+1, round(1000*len(frames)/fps))
            last = stamp
            frame = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
            pr = pose.detect_for_video(frame, stamp)
            pts = [[round(p.x, 4), round(p.y, 4), round(p.visibility, 2)] for p in pr.pose_landmarks[0]] if pr.pose_landmarks else []
            palms = {}
            if hands and pts:
                hr = hands.detect_for_video(frame, stamp)
                # 相机未镜像，用身体的左右腕位置给单手或双手分配左右。
                choices = list(enumerate(hr.hand_landmarks))
                pairs = sorted((np.hypot((palm[0].x-pts[j][0])*width, (palm[0].y-pts[j][1])*height), i, side)
                               for i, palm in choices for side, j in (("l", 15), ("r", 16)))
                used = set()
                for _, i, side in pairs:
                    if i not in used and side not in palms:
                        palms[side] = extension(hr.hand_landmarks[i])
                        used.add(i)
            expression = None
            if face:
                fr = face.detect_for_video(frame, stamp)
                if fr.face_blendshapes:
                    values = {b.category_name: b.score for b in fr.face_blendshapes[0]}
                    expression = [round(values.get(k, 0), 3) for k in ("eyeBlinkLeft", "eyeBlinkRight", "jawOpen", "mouthSmileLeft", "mouthSmileRight")]
            frames.append({"t": stamp, "p": pts, "h": palms, "f": expression})
    if not frames:
        raise ValueError("视频无可解码的帧")
    save_json(out / "motion.json", {"fps": fps, "width": width, "height": height,
                                     "duration": (frames[-1]["t"] + 1000/fps)/1000, "frames": frames})
    print(f"动作参考 {len(frames)} 帧，{fps:g} fps，双手 {sum(len(f['h']) == 2 for f in frames)} 帧")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--out", type=Path)
    parser.add_argument("--video", type=Path)
    parser.add_argument("--pose-model", type=Path)
    parser.add_argument("--hand-model", type=Path)
    parser.add_argument("--face-model", type=Path)
    args = parser.parse_args()
    dest = args.out or args.project / "runs/workbench-preview/assets"
    dest.mkdir(parents=True, exist_ok=True)
    prepare_art(args.project, dest)
    if args.video:
        if not args.pose_model:
            parser.error("提供视频时需要 --pose-model")
        extract_motion(args.video, args.pose_model, args.hand_model, args.face_model, dest)
