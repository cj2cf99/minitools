"""从一张新立绘自动分组，逐件补全、验收，通过后再细切。"""
import argparse
import hashlib
import itertools
import json
import math
import re
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from cut_parts import Segmenter, aligned_candidate, on_background, selected, split_children
from gemini_art import DrawingError, Gemini, ModelError, ProviderRefusal


ROOT = Path(__file__).resolve().parent
HUMANOID_ROLES = ("head", "neck", "torso", "pelvis") + tuple(
    name + "-" + side for side in ("left", "right")
    for name in ("upperarm", "forearm", "hand", "thigh", "shin", "foot")
)
FACE_CHANNELS = tuple(side + channel for channel in ("眼白", "虹膜", "睫毛", "眉") for side in ("右", "左")) + ("鼻", "嘴")
BASE_WEAR = {
    "top": {"color": "#f7ecd7", "label": "浅暖象牙白不透明运动瑜伽上衣，合身有领口、下摆与布料接缝"},
    "bottom": {"color": "#f0e1c6", "label": "偏浅肤色的淡米黄色不透明高腰瑜伽长裤，有腰头与沿外侧连续到踝部的裤缝"},
}

DISPLAY_GROUPS = ("ornament", "upper", "lower", "shoes", "front", "face", "tips", "body", "rear")

PLAN_PROMPT = """你是二维角色分层原画师。认真看这张新立绘，按可以各自活动和相互遮挡的完整大组件分组。
覆盖图中角色，不要把背景当部件。先分头底、发型/帽饰、躯干/外衣、遮挡物、独立移动的肢体等，按实际形象增减。
对称但能独立活动的部分分开。衣服只是表面纹理时可以归入躯干；遮住身体的大件外衣、包、挡板等单列。
先分能独立活动的大块。固定在同一块外壳上的耳罩、徽章、刻线、螺栓跟随父件；只有结构上确需独立活动时才列为子片。
两块仅相接并不表示遮挡。检查前一物体是否有轮廓真正横过后一物体；不要把相邻且完整的平面色块反复补成有厚度的环或关节。
头/躯干等功能必需且完全看不到的部件也可以提出。只覆盖画框内的角色，不凭空补出裁出画框的半身。
这里的 partial 是该部件的有意义形状被另一个实物覆盖；unseen 是该组件没有任何可信可见像素；visible 是形状完整。
返回 JSON 对象 {"parts":[{"id":"short-ascii-id","label":"中文部件名","visibility":"visible|partial|unseen",
"occluded_by":["前面的另一个部件id"],"display_group":"类别","box":[y_min,x_min,y_max,x_max],
"positive":[[x,y]],"negative":[[x,y]],"appearance":"朝向、颜色、特征、接点与需要补出的区域",
"children":["部件通过后才需细切的子片名称"]}]}。
display_group 按实际内容填写 ornament 配饰、upper 上衣、lower 下装、shoes 鞋履、front 前发、face 面部、tips 手脚、body 身体四肢、rear 后发。
画面相交处照实记录 occluded_by，例如手横在上衣前面，上衣的 occluded_by 应包含这只手。无真实遮挡的层按装饰、衣服、人物排列。
坐标均相对于整张原图，左上为零，右下为1000。box 紧贴预期完整组件外形，包括隐藏范围，不要包入别的部件。
positive 选2至4处只落在本部件真实可见的像素上；negative 选邻近的别的部件或背景。unseen 的两个点列表为空。
partial 和 unseen 必须列出图中真实的前层 ID；visible 的 occluded_by 为空。不要重复部件或输出数学表达式。
左右以角色自身为准。角色面对镜头，画面左的手臂通常属于角色右侧；根据肩膀连接确认。无法判断时明确写画面侧。
头底若有能移动的眼睛（包括机械点眼）将两眼各列为子片；面具表面的刻线属于面具。跨越腕或踝活动关节的组件列出可动的手、前臂或脚。
其余只列值得独立活动的子片，简单整片给空数组。确认遮住了头顶或关节的部件 box 含被盖住的形状，勿只框露出的区域。
一根细带如果只露出一段，连同所属物件判断是否需要补全。相互交错时按实际可见片拆组，遮挡关系应当不存在循环。"""
PLAN_PROMPT += """
先判断整体形态。真人、写实或卡通人物、有四肢关节的拟人动物或机械人填 character_type 为 humanoid；其他结构填 other。
对人形按角色自身左右逐项规划 16 个基本件：head 头、neck 颈、torso 胸腹、pelvis 骨盆；
两侧分别是 upperarm 上臂、forearm 前臂、hand 手、thigh 大腿、shin 小腿、foot 脚，每个名称带 -left 或 -right。
每个基本件必须是独立顶层部件，其 body_role 用以上英文名。左右分开，即便两腿交叠，手脚也独立于臂腿。
双手默认保留整片，握拳、张开和特定手势用同一手腕接点换图。鞋可替换，独立鞋片标 appearance_slot 为 shoe-left / shoe-right。
头发可拆前、后发，标 appearance_slot 为 hair-front / hair-back，两片共用一套发型和头部接点。其余衣服和道具单独分组。
人形头部填 face_layout。正面或近正面的一般人脸填 standard，程序会在头部通过后细拆左右眼白、虹膜、睫毛、眉、鼻和嘴，
嘴的开闭共用一处；children 仅需补充耳或确有依据的特殊细节。无五官面罩、单眼、明确侧脸或点眼等填 adapted，
并给 face_reason 及实际需要活动的 children。以原画的线条、写实程度和可见性为依据。
有服装的人形躯干、骨盆与双腿默认有浅暖象牙白运动上衣和淡米黄高腰瑜伽长裤作可改色的内搭。它是贴身的不透明织物，
保留领口、腰头和布缝。可见的衣装、肤色和纹理必须保留。仅对遮挡且无服装依据的区域采用默认底衣，外衣另层。
有明确整体硬壳、无衣料结构的拟人角色，根级给 body_surface 为 integral，其余可省略。
图内被外衣、头发或其他肢体挡住的组件照常建件，根据遮挡记录 partial 或 unseen，并规划其接点和样式一致的保守补全。
画框完全裁掉的部位单列在根级 anatomy_exceptions 中，形如 {"role":"foot-left","state":"outside_frame","reason":"小腿中段在下画框截断"}；
角色设计确实没有某结构时，用 absent_by_design 并给可见证据。半遮挡、宽松衣服、推测困难都不属于例外。完整人形的例外数组为空。
维持原人物身份、比例、姿势、材质、线条或照片的光照纹理，绘图风格以来源为准。
"""



def save_json(path, value):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def atomic_image(path, image):
    tmp = path.with_suffix(".tmp")
    image.save(tmp, format="PNG")
    tmp.replace(path)


def verify_id(value):
    reserved = {"visible", "complete", "inferred", "remainder", "con", "prn", "aux", "nul"}
    if (not isinstance(value, str) or not re.fullmatch(r"[\w][\w-]{0,79}", value)
            or value.lower() in reserved or re.fullmatch(r"(?:com|lpt)[1-9]", value.lower())):
        raise ValueError(f"部件 ID {str(value)[:80]!r} 不能用作目录名，可使用字母、数字、下划线和短横线")
    return value


def coords(value, count):
    if not isinstance(value, list) or len(value) != count or any(
        type(x) not in (float, int) or not math.isfinite(x) or not 0 <= x <= 1000 for x in value
    ):
        raise ValueError("坐标必须是 0 到 1000 之间的数值")
    return value


def box_xy(raw, size):
    y1, x1, y2, x2 = coords(raw, 4)
    w, h = size
    b = (math.floor(x1*w/1000), math.floor(y1*h/1000), math.ceil(x2*w/1000), math.ceil(y2*h/1000))
    if b[2]-b[0] < 2 or b[3]-b[1] < 2:
        raise ValueError("部件框为空或轴顺序不正确")
    return b


def verify_points(part, size, required=True):
    box_xy(part["box"], size)
    for field in ("positive", "negative"):
        pts = part.get(field, [])
        if not isinstance(pts, list):
            raise ValueError("正负点必须各自为数组")
        for point in pts:
            coords(point, 2)
    if required and not part.get("positive"):
        raise ValueError("可见部件需要原图前景点")


def validate_anatomy(plan, require_type=False):
    kind = plan.get("character_type")
    if kind is None and not require_type:
        return  # 允许读取以前未记录结构分类的存档。
    if kind not in ("humanoid", "other"):
        raise ValueError("先判断 character_type 为 humanoid 或 other")
    if kind == "other":
        return
    roles = set()
    def claim(role):
        if role not in HUMANOID_ROLES or role in roles:
            raise ValueError(f"人体部位无效或重复：{role}")
        roles.add(role)
    for part in plan["parts"]:
        if part.get("body_role") is not None:
            claim(part["body_role"])
    exceptions = plan.get("anatomy_exceptions", [])
    if not isinstance(exceptions, list):
        raise ValueError("anatomy_exceptions 需是列表")
    for entry in exceptions:
        if (not isinstance(entry, dict) or entry.get("state") not in ("outside_frame", "absent_by_design")
                or not isinstance(entry.get("reason"), str) or not entry["reason"].strip()):
            raise ValueError("画外或形态缺失部位需给出原图依据")
        claim(entry.get("role"))
    missing = [role for role in HUMANOID_ROLES if role not in roles]
    if missing:
        raise ValueError("人形基础部件遗漏：" + "、".join(missing))


def apply_layer_defaults(plan):
    """新方案的细切与换图规则。已保存的方案继续沿用当时的决定。"""
    if plan.get("character_type") != "humanoid":
        return
    for part in plan["parts"]:
        role = part.get("body_role") or ""
        if role == "head":
            layout = part.get("face_layout")
            if layout == "standard":
                part["children"] = list(dict.fromkeys([*FACE_CHANNELS, *part.get("children", [])]))
            elif layout != "adapted" or not isinstance(part.get("face_reason"), str) or not part["face_reason"].strip():
                raise ValueError("人形头部需要 face_layout。特殊脸型需给出 face_reason 及实际可拆子片")
        if role in ("hand-right", "hand-left"):
            part["appearance_slot"] = role
            part["children"] = []
        slot = part.get("appearance_slot")
        if slot is not None and slot not in ("hand-right", "hand-left", "shoe-left", "shoe-right", "hair-front", "hair-back"):
            raise ValueError("请使用方案规定的手、鞋或前后发替换位置")
        if plan.get("body_surface") == "integral":
            continue
        wear = "top" if role == "torso" else "bottom" if role == "pelvis" or role.startswith(("thigh-", "shin-")) else None
        if wear:
            part["base_wear"] = wear


def completion_appearance(part):
    spec = BASE_WEAR.get(part.get("base_wear"))
    if not spec or part["visibility"] == "visible":
        return part["appearance"]
    return (part["appearance"] + "。可信原图像素、可见衣装和肤色须保留。仅遮挡且无原有衣物证据的区域使用"
            + spec["label"] + "，布料基色 " + spec["color"] + "。保持同一人物的体型、姿势、画风和光照。")


def validate_plan(plan, size, *, require_type=False):
    parts = plan["parts"]
    if not isinstance(parts, list) or not parts:
        raise ValueError("方案必须含大部件")
    ids = {verify_id(p["id"]) for p in parts}
    if len({i.casefold() for i in ids}) != len(parts):
        raise ValueError("部件 ID 重复")
    for p in parts:
        kind = p["visibility"]
        fronts = p.get("occluded_by")
        if kind not in ("visible", "partial", "unseen") or not isinstance(fronts, list):
            raise ValueError("部件需要指定可见性与遮挡列表")
        if p["id"] in fronts or not set(fronts) <= ids or (kind != "visible") != bool(fronts):
            raise ValueError(f"{p['id']} 的遮挡关系与可见性不一致")
        if not isinstance(p.get("appearance"), str) or not p["appearance"].strip() or not isinstance(p.get("label"), str) or not p["label"].strip():
            raise ValueError("部件需要名称和外观描述")
        children = p.get("children", [])
        if not isinstance(children, list) or any(not isinstance(x, str) or not x.strip() for x in children):
            raise ValueError("子片名称应为非空字符串")
        if require_type and "display_group" in p and p["display_group"] not in DISPLAY_GROUPS:
            raise ValueError(f"{p['id']} 的 display_group 不属于支持的展示类别")
        verify_points(p, size, kind != "unseen")
        if kind != "unseen":
            prompts_for(p, size, part_crop(p, size))
    front_first(parts)
    validate_anatomy(plan, require_type)
    if require_type:
        apply_layer_defaults(plan)
    return plan


def front_first(parts):
    ordered = []
    remaining = list(parts)
    done = set()
    while remaining:
        ready = [p for p in remaining if set(p["occluded_by"]) <= done]
        ready.sort(key=lambda p: (p["box"][2]-p["box"][0])*(p["box"][3]-p["box"][1]))
        if not ready:
            raise ValueError("存在循环遮挡，交错部件应拆成前后两个组")
        for p in ready:
            ordered.append(p)
            done.add(p["id"])
            remaining.remove(p)
    return ordered


def checked_vision(model, prompt, images, validate):
    problem = ""
    for _ in range(3):
        response = None
        try:
            response = model.see(prompt + problem, images)
            return validate(response)
        except (ValueError, TypeError, KeyError) as error:
            print(f"    重新请求结构化结果  {error}", flush=True)
            previous = json.dumps(response, ensure_ascii=False)[:16000] if response else ""
            problem = "\n上一份回复：" + previous + "\n请根据图像返回修正后的完整 JSON，问题为：" + str(error)
            last_error = str(error)
    raise ModelError("模型连续给出不可用的结构化结果：" + last_error)



def check_hidden_groups(model, source, plan):
    summary = [{k: p[k] for k in ("id", "label", "visibility", "occluded_by", "box", "appearance")}
               for p in plan["parts"]]
    prompt = """复查这张角色原画中完全被挡住、在移开遮挡物时需要独立存在的身体组件。
已有分组如下。只提出其中遗漏的全隐藏大部件；不要重复已有的 partial 组件或其子片。
用户要为移开外层后的动作准备底图。一般穿戴物都按可以整体移开的工作假设处理，即使原画未画铰链，也不要求有皮肤或其他内部像素作证。
骑士的整顶头盔或覆盖整脸的面具后要独立生成简洁头底；头盔与面罩连成一件时仍可整体移走。外壳已被命名为“头部”也不能兼作内部的脸。
服装或遮盖物完全盖住的身体同理。真正本身就是机器的头壳可作为头本体。只考虑画框内有占位依据的部件，推测要注明。
返回 {"reason":"选择或排除的具体图像依据","additional":[{"id":"...", "label":"中文",
"visibility":"unseen","occluded_by":["已有的可见前层ID"],"box":[ymin,xmin,ymax,xmax],
"positive":[],"negative":[],"appearance":"保守的造型与接点和画风，标明推测","children":["确实可动的子片"]}]}。
坐标为整图0至1000。若没有遗漏，additional 必须为空数组。已有方案：""" + json.dumps(summary, ensure_ascii=False)
    def parse(answer):
        extra = answer["additional"]
        if not isinstance(extra, list) or not isinstance(answer.get("reason"), str):
            raise ValueError("需要补充列表和判断依据")
        if any(p.get("visibility") != "unseen" or p.get("positive") or p.get("negative") for p in extra):
            raise ValueError("复查仅补充完全没有可见证据的部件")
        return validate_plan({**plan, "parts": plan["parts"]+extra, "hidden_check": answer["reason"],
                              "hidden_check_version": 2}, source.size)
    return checked_vision(model, prompt, [on_background(source)], parse)


def part_crop(part, size):
    x1, y1, x2, y2 = box_xy(part["box"], size)
    # 半遮挡部件的预估框常贴着露出的边缘。保留足够的原画上下文来容纳完整形状。
    margin = .40 if part["visibility"] != "visible" else .12
    pad = max(4, round(margin * max(x2-x1, y2-y1)))
    return (max(0, x1-pad), max(0, y1-pad), min(size[0], x2+pad), min(size[1], y2+pad))


def prompts_for(part, size, crop, refine=False):
    x0, y0, x1, y1 = crop
    w, h = x1-x0, y1-y0
    def local(x, y):
        return [max(0, min(.9999, (x-x0)/w)), max(0, min(.9999, (y-y0)/h))]
    def points(name):
        ret = []
        for nx, ny in part.get(name, []):
            x, y = nx*size[0]/1000, ny*size[1]/1000
            if x0 <= x <= x1 and y0 <= y <= y1:
                ret.append(local(x, y))
        return ret
    bx, by, ex, ey = box_xy(part["box"], size)
    fg = points("positive")
    if not fg:
        raise ValueError(f"{part['id']} 的所有前景点都在裁区外")
    return {"box": local(bx, by) + local(ex, ey), "positive": fg, "negative": points("negative"),
            "refine_edges": refine}


def extract_views(source, parts, segmenter, accepted=None):
    raw = {}
    for p in parts:
        crop = part_crop(p, source.size)
        guide = source.crop(crop)
        saved = (accepted or {}).get(p["id"])
        if saved:
            with Image.open(saved) as finished:
                mask = np.asarray(finished.getchannel("A")) > 0
        elif p["visibility"] == "unseen":
            mask = np.zeros((guide.height, guide.width), dtype=bool)
        else:
            prompt = prompts_for(p, source.size, crop, refine=True)
            mask = segmenter.cut(guide, prompt) & (np.asarray(guide.getchannel("A")) > 0)
        raw[p["id"]] = (crop, guide, mask)
    return raw


def part_view(p, raw):
    crop, guide, mask = raw[p["id"]]
    front = np.zeros_like(mask)
    for name in p["occluded_by"]:
        box, _, other = raw[name]
        loc = (crop[0]-box[0], crop[1]-box[1], crop[2]-box[0], crop[3]-box[1])
        front |= np.asarray(Image.fromarray(other).crop(loc))
    return crop, guide, selected(guide, mask & ~front), front


def square(image, color=(245, 245, 245, 255)):
    side = max(image.size)
    canvas = Image.new("RGBA", (side, side), color)
    canvas.alpha_composite(image.convert("RGBA"), ((side-image.width)//2, (side-image.height)//2))
    return canvas


def matte_color(ref):
    pix = np.array(on_background(ref).resize((64, 64)), dtype=np.int16)
    colors = [(255, 0, 255), (0, 255, 0), (0, 235, 255)]
    return min(colors, key=lambda rgb: np.count_nonzero(np.max(np.abs(pix-rgb), axis=2) < 105))


def key_matte(drawing, key):
    arr = np.asarray(drawing.convert("RGBA")).copy()
    alpha = arr[:, :, 3]
    if np.mean(alpha < 8) < .08:
        dist = np.max(np.abs(arr[:, :, :3].astype(np.int16) - key), axis=2)
        if np.mean(dist < 90) < .08:
            raise DrawingError("背景未透明且未采用指定纯色，请重新渲染纯色背景，部件四周留白")
        alpha[:] = (np.clip((dist.astype(float)-62)/36, 0, 1)*255).astype("uint8")
    arr[alpha < 8] = 0
    if not (np.any(alpha >= 128) and np.any(alpha == 0)):
        raise DrawingError("未提取到独立的前景轮廓")
    return Image.fromarray(arr)


def register(drawing, target, crop):
    bounds = drawing.getchannel("A").point(lambda n: 255 if n >= 100 else 0).getbbox()
    if not bounds:
        raise DrawingError("候选部件全部透明")
    dw, dh = bounds[2]-bounds[0], bounds[3]-bounds[1]
    tw, th = target[2]-target[0], target[3]-target[1]
    scale = min(tw/dw, th/dh)
    if scale <= 0:
        raise DrawingError("候选轮廓尺寸无效")
    cx = (target[0]+target[2])/2-crop[0]
    cy = (target[1]+target[3])/2-crop[1]
    transform = (1/scale, 0, (bounds[0]+bounds[2])/2-cx/scale,
                 0, 1/scale, (bounds[1]+bounds[3])/2-cy/scale)
    return drawing.transform((crop[2]-crop[0], crop[3]-crop[1]), Image.Transform.AFFINE, transform,
                             resample=Image.Resampling.BICUBIC)



def anchor_alignment(model, part, guide, visible, drawing, folder, fallback):
    """用两图都能看到的细节对齐，补出的头顶或接头可以伸出预估框。"""
    prompt = f"""图1是原画裁区，图2是原画中可靠可见的「{part['label']}」像素，位置与图1相同；
图3是该部件的完整重绘。请找2至5个位于不同方向、分布尽量远的同名解剖或机械特征，例如两瞳中心、
袖口两端、鞋底极点、领口和纽扣中心。只能选图2和图3都能清楚定位的点。被挡住的位置不能作锚。
返回 {{"anchors":[{{"name":"具体标记","source":[x,y],"drawing":[x,y]}}]}}。
每张图独立使用本图宽高归一化至0..1000，source 坐标相对图1/2，drawing 坐标相对图3；
朝向保持一致，无两处可靠对应时返回空数组。"""
    def parse(obj):
        pts = obj["anchors"]
        if not isinstance(pts, list):
            raise ValueError("anchors 必须是点对数组")
        for a in pts:
            coords(a["source"], 2)
            coords(a["drawing"], 2)
        return pts
    record = folder / "anchors.json"
    if not record.exists():
        points = checked_vision(model, prompt, [on_background(guide), on_background(visible), on_background(drawing)], parse)
        save_json(record, points)
    else:
        points = read_json(record)
    if len(points) < 2:
        return fallback, {"alignment": "box"}
    if any(np.max(np.ptp(np.array([a[field] for a in points]), axis=0)) < 55 for field in ("source", "drawing")):
        return fallback, {"alignment": "box"}
    pairs = [{"candidate": (np.array(a["drawing"])/1000).tolist(), "target": (np.array(a["source"])/1000).tolist()}
             for a in points]
    try:
        aligned, transform = aligned_candidate(folder / "matte.png", guide.size, pairs)
    except ValueError:
        return fallback, {"alignment": "box"}
    seen = np.asarray(visible.getchannel("A")) >= 128
    def coverage(layer):
        return np.count_nonzero(seen & (np.asarray(layer.getchannel("A")) >= 128)) / max(1, np.count_nonzero(seen))
    if transform["max_anchor_error_px"] > .10 * max(guide.size) or coverage(aligned) + .04 < coverage(fallback):
        return fallback, {"alignment": "box", "anchor_error_px": transform["max_anchor_error_px"]}
    return aligned, {"alignment": "visual-anchors", **transform}


def synthesize(visible, front, candidate):
    seen = np.asarray(visible.getchannel("A")) > 0
    # 遮挡掩膜用于叠回验收。用它裁掉生成范围会截断肩带、头顶等真正需要补出的部位。
    inferred = selected(candidate, ~seen)
    whole = Image.alpha_composite(inferred, visible)
    inferred_alpha = np.asarray(inferred.getchannel("A")) >= 128
    if not np.any(inferred_alpha):
        raise DrawingError("补绘没有在可用的隐藏区域留下像素，需将完整组件与遮挡处对齐")
    evidence = {"inferred_px": int(inferred_alpha.sum()),
                "uncovered_fraction": round(float(np.count_nonzero(inferred_alpha & ~front)/inferred_alpha.sum()), 4)}
    return inferred, whole, evidence


def trusted_edges(visible, candidate, front):
    """原图切片边缘若带入前层或背景的细线，保留有候选轮廓支持的像素。"""
    src = np.asarray(visible)
    seen = src[:, :, 3] > 0
    if not np.any(seen):
        return visible, 0
    gen = np.asarray(candidate)
    distance = cv2.distanceTransform(seen.astype("uint8"), cv2.DIST_L2, 3)
    width = max(2, min(9, round(min(visible.size)*.018)))
    outside = gen[:, :, 3] < 48
    difference = np.max(np.abs(src[:, :, :3].astype("int16")-gen[:, :, :3].astype("int16")), axis=2)
    suspect = seen & (distance < width) & (outside | ((distance < width/2) & (difference > 80)))
    radius = max(3, round(max(visible.size)*.017))
    seam = cv2.dilate(front.astype("uint8"), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*radius+1, 2*radius+1))) > 0
    suspect |= seen & seam & (distance <= 2*width) & (difference > 25)
    return selected(visible, ~suspect), int(suspect.sum())


def ground(model, image, visible, part, feedback):
    prompt = f"""图1是原画裁区，图2是被退回的透明切片。请沿原画精确指出「{part['label']}」实际可见的所有外轮廓。
外观 {part['appearance']}。修正意见：{feedback}。坐标相对图1，0..1000。返回
{{"polygons":[[[x,y],...]],"holes":[],"positive":[[x,y]],"negative":[[x,y]],
"hidden_polygons":[],"hidden_by":""}}。
每个外轮廓用8至40个点按顺时针顺序沿边追踪。分离区域另给多边形；细连接件、外侧描线和边角也需包括。
中空部分用 holes 多边形剔除。从各段选取有代表性的前景正点，邻近背景或别的部件取负点。
若此前误判完整而原画确实把部件盖住了，可用 hidden_polygons 圈出允许补画的被挡区域，用 hidden_by 说明是什么挡住。
轮廓仅仅漏切的可见像素依然属于 polygons。"""
    def parse(obj):
        if not obj.get("polygons"):
            raise ValueError("需要至少一个可见轮廓")
        for poly in obj["polygons"] + obj.get("holes", []) + obj.get("hidden_polygons", []):
            if not isinstance(poly, list) or len(poly) < 3:
                raise ValueError("各轮廓至少三个点")
            for pt in poly:
                coords(pt, 2)
        for pt in obj.get("positive", []) + obj.get("negative", []):
            coords(pt, 2)
        return obj
    return checked_vision(model, prompt, [on_background(image), on_background(visible)], parse)


def outline_mask(guide, geometry):
    size = np.array(guide.size) - 1
    def pix(points):
        return np.rint(np.array(points, dtype=float) * size / 1000).astype("int32")
    outline = np.zeros((guide.height, guide.width), np.uint8)
    for polygon in geometry["polygons"]:
        cv2.fillPoly(outline, [pix(polygon)], 1)
    for polygon in geometry.get("holes", []):
        cv2.fillPoly(outline, [pix(polygon)], 0)
    radius = max(2, round(max(guide.size) * .026))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*radius+1, 2*radius+1))
    trim = np.where(outline > 0, cv2.GC_PR_FGD, cv2.GC_PR_BGD).astype("uint8")
    trim[cv2.dilate(outline, kernel) == 0] = cv2.GC_BGD
    trim[cv2.erode(outline, kernel) > 0] = cv2.GC_FGD
    for name, label in (("positive", cv2.GC_FGD), ("negative", cv2.GC_BGD)):
        if geometry.get(name):
            for x, y in pix(geometry[name]):
                cv2.circle(trim, (int(x), int(y)), 2, label, -1)
    if not np.any(trim % 2) or np.all(trim % 2):
        return outline.astype(bool)
    cv2.setRNGSeed(17)
    cv2.grabCut(np.asarray(on_background(guide)), trim, None, np.zeros((1, 65)), np.zeros((1, 65)),
                4, cv2.GC_INIT_WITH_MASK)
    result = (trim % 2).astype("uint8")
    # 复定位时剔除轮廓外粘连的细线，明确勾选的细部继续保留。
    r = max(2, min(8, round(min(guide.size)*.016)))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*r+1, 2*r+1))
    opened = cv2.morphologyEx(result, cv2.MORPH_OPEN, kernel)
    return ((opened > 0) | ((outline > 0) & (result > 0)))


def proof_background(layer):
    board = Image.new("RGBA", layer.size, (201, 215, 221, 255))
    return Image.alpha_composite(board, layer.convert("RGBA")).convert("RGB")


def review(model, part, guide, visible, candidate, whole, front, evidence):
    style = part["visibility"]
    context = Image.alpha_composite(whole, selected(guide, front))
    refs = [on_background(guide), proof_background(visible)]
    if candidate is not None:
        refs.extend([proof_background(candidate), proof_background(whole), proof_background(context)])
        foreground = selected(guide, front)
        shift = foreground.transform(guide.size, Image.Transform.AFFINE, (1, 0, -round(guide.width*.22), 0, 1, 0))
        refs.append(proof_background(Image.alpha_composite(whole, shift)))
    layout = ("图1原画裁区，图2提取的原画可见层，图3对齐的完整候选，图4最终独立部件，图5盖回遮挡，图6把前层平移后检查露底。"
              if candidate is not None else "图1原画裁区，图2为从原图提取的二维独立部件。")
    task = ("对照图3与图4检查完整轮廓，再到图6看移动后是否残留原前层线稿、是否多出无依据的附属物。以图5验中立姿势。"
            if candidate is not None else
            "当前方案将此件判为完整可见。请逐段比较图1与图2的投影轮廓、描边和纹理，检查漏切和粘入别件。"
            "若与原画的二维外形一致便可使用。不要求画出三维背面、帽内腔等本视角不露出的内壁。"
            "只有原画中另一件确实横过并截断目标的投影轮廓时，才要求补绘。")
    prompt = f"""你是二维角色拆件审图员。{layout}
目标是一个可以独立活动的「{part['label']}」。{part['appearance']}。可见性 {style}。像素检查 {json.dumps(evidence)}。
其他单列组件为 {part.get('siblings', [])}。以当前目标的轮廓检查，不要求它重复带着这些已被独立提取的物件。
{task} 判断是否为正确的单个部件，画风、左右、角度、关节、轮廓是否可用。原画已见特征应保持。
抗锯齿的一两像素不影响使用。完全隐藏部件按合理连接和盖回后的表现判断。
原图中自然搭在一起的结构可以作为一个大部件，下一步才会细切 {part.get('children', [])}。
返回 JSON {{"pass":true或false,"fix":"accept|redraw|mask","reason":"用一句中文描述看到的证据",
"feedback":"失败时具体说明下次应改什么","target_box":null,"exclude_source":[]}}。
若图2错误地含前层、背景或漏掉原本可见区域，选择 mask；若完整候选形态、风格或位置不合适，选 redraw。
如果原画可见层带入了别件残线或粘连色块，请用 exclude_source 给出需要舍弃并补画的局部多边形，
格式为 [[[x,y],...]]，相对图1的0..1000，沿瑕疵边缘留少许余量。只圈原本取错的像素，纯粹由生成图造成的错误返回空列表。
只有确实应该移动完整候选且有把握时才给 target_box，使用图1坐标 [ymin,xmin,ymax,xmax] 0..1000。"""
    def parse(obj):
        passed = obj["pass"]
        if type(passed) is not bool or obj.get("fix") not in ("accept", "redraw", "mask") or (obj["fix"] == "accept") != passed:
            raise ValueError("pass 与 fix 矛盾")
        if not str(obj.get("reason") or "").strip() or (not passed and not str(obj.get("feedback") or "").strip()):
            raise ValueError("需要审图的图像依据，退回时需要明确的修改意见")
        if obj.get("target_box") is not None:
            box_xy(obj["target_box"], guide.size)
        regions = obj.get("exclude_source", [])
        if not isinstance(regions, list):
            raise ValueError("exclude_source 应为多边形列表")
        for poly in regions:
            if not isinstance(poly, list) or len(poly) < 3:
                raise ValueError("每个局部修复区至少需要三个点")
            for pt in poly:
                coords(pt, 2)
        return obj
    return checked_vision(model, prompt, refs, parse)



def completion_template(model, part, guide, visible, feedback, folder):
    prompt = f"""图1为原画裁区，图2为「{part['label']}」的原画可见区。前几次自由临摹反复带入了其他结构。
请画一份用于受约束局部补绘的底稿说明。外观 {part['appearance']}。已知问题 {feedback}。
沿着目标的完整形状画紧贴轮廓的多边形，包括被挡处。保证在原画相同位置、相同角度；形状平顺，补全最少量的隐藏结构。
保留原图的开孔和凹处，腕、颈、腹部或身体接头只延续现有形状。对宽阔的无细节区域延续相邻颜色。
返回 {{"polygons":[[[x,y],...]],"holes":[],"base_color":"#RRGGBB","line_color":"#RRGGBB","line_width":4,
"direction":"仅描述该补哪些内容"}}。点为图1的0..1000绝对坐标，每个轮廓按边缘顺序给12至48个点。
line_width 是描边宽度相对于裁区较短边的千分值。"""
    def parse(obj):
        if not obj.get("polygons"):
            raise ValueError("缺少完整部件轮廓")
        for poly in obj["polygons"]+obj.get("holes", []):
            if len(poly) < 3:
                raise ValueError("轮廓需要至少三个点")
            for pt in poly:
                coords(pt, 2)
        for k in ("base_color", "line_color"):
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(obj.get(k, ""))):
                raise ValueError("颜色必须是六位十六进制颜色")
        if type(obj.get("line_width")) not in (int, float) or not 0 <= obj["line_width"] <= 100:
            raise ValueError("描边宽度应为裁区短边0至100千分值")
        return obj
    recipe = folder / "shape.json"
    if not recipe.exists():
        save_json(recipe, checked_vision(model, prompt, [on_background(guide), proof_background(visible)], parse))
    shape = read_json(recipe)
    scale = np.array(guide.size)*2/1000
    draft = Image.new("RGBA", (guide.width*2, guide.height*2))
    d = ImageDraw.Draw(draft)
    width = max(1, round(min(draft.size)*shape["line_width"]/1000))
    for poly in shape["polygons"]:
        vertices = [tuple(pt) for pt in np.rint(np.asarray(poly)*scale).astype(int)]
        d.polygon(vertices, fill=shape["base_color"])
        if shape["line_width"] > 0:
            d.line(vertices+[vertices[0]], fill=shape["line_color"], width=width, joint="curve")
    for poly in shape.get("holes", []):
        d.polygon([tuple(pt) for pt in np.rint(np.asarray(poly)*scale).astype(int)], fill=(0, 0, 0, 0))
    draft = draft.resize(guide.size, Image.Resampling.LANCZOS)
    # 借用原画中同材质的亮度和色温，防止生成器把填补色差理解成另一块面板。
    fill = np.array(draft)
    base_rgb = np.array([int(shape["base_color"][i:i+2], 16) for i in (1, 3, 5)])
    observed = np.asarray(visible)
    sample = (observed[:, :, 3] >= 200) & (np.max(np.abs(observed[:, :, :3].astype(int)-base_rgb), axis=2) < 65)
    yy, xx = np.where(sample)
    if len(xx) >= 60:
        step = max(1, len(xx)//5000)
        yy, xx = yy[::step], xx[::step]
        colors = observed[yy, xx, :3].astype(float)
        positions = np.column_stack([xx/guide.width, yy/guide.height, np.ones(len(xx))])
        coefficients = np.linalg.lstsq(positions, colors, rcond=None)[0]
        residual = np.max(np.abs(positions@coefficients-colors), axis=1)
        keep = residual <= max(3, np.percentile(residual, 70))
        coefficients = np.linalg.lstsq(positions[keep], colors[keep], rcond=None)[0]
        inside = (fill[:, :, 3] >= 128) & (np.max(np.abs(fill[:, :, :3].astype(int)-base_rgb), axis=2) < 8)
        y, x = np.where(inside)
        rgb = np.column_stack([x/guide.width, y/guide.height, np.ones(len(x))]) @ coefficients
        low, high = np.percentile(colors[keep], [3, 97], axis=0)
        fill[y, x, :3] = np.rint(np.clip(np.clip(rgb, low-3, high+3), 0, 255)).astype("uint8")
    draft = Image.fromarray(fill)
    atomic_image(folder / "shape-base.png", draft)
    draft = Image.alpha_composite(draft, visible)
    atomic_image(folder / "template.png", draft)
    return draft, str(shape.get("direction", ""))


def edit_part(model, part, guide, visible, key, previous, feedback, template=None):
    chroma = "#%02X%02X%02X" % key
    refs = [square(visible, (*key, 255)), square(guide)]
    description = "图1是在指定纯色背景上的原始可见像素，图2为定位参考全貌，完全遮挡时图1为空。"
    if template is not None:
        refs[0] = square(template, (*key, 255))
        description = "图1为已按原画位置准备的补绘底稿。保持画框、姿态与可见像素，修平底稿的拼补色差和断掉的描线。填色交界处不是新面板。图2只解释遮挡，遮挡物的投影、描边和装饰不能画进目标。"
    elif previous is not None:
        refs.append(previous)
        description += "末图为被退回的上一稿，仅供修正参考。"
    prompt = f"""{description}
为二维角色单独绘制完整的「{part['label']}」，包括原画被遮挡的部分。外观与方向：{part['appearance']}。
请保持角色朝向、线粗、材质、固有色、可见特征，原图裁区只作造型依据。只输出这一件完整独立部件；
移去前方遮挡物、其他身体部件及原图背景。正面穿衣角色的隐藏躯干保持中性不透明的衣层/内衬。
替局部遮挡补出与可见形状相接的最简轮廓。不要额外增添没有依据的新关节盘、整块装甲或第二套相同结构。
以正方形画布充分展现完整轮廓，部件不能接触图边，四周留边。
背景必须是均匀的纯 {chroma}，环和带之间的孔洞也应透出完全相同的底色，无渐变、阴影、棋盘格、文字或其他物品。
本轮具体修改意见：{feedback or '首次按原图补全'}"""
    return model.draw(prompt, refs)



def restore_context(guide, edited):
    side = max(guide.size)
    x, y = (side-guide.width)//2, (side-guide.height)//2
    scene = edited.convert("RGB").resize((side, side), Image.Resampling.LANCZOS).crop((x, y, x+guide.width, y+guide.height))
    ref, changed = np.asarray(on_background(guide)), np.asarray(scene)
    sift = cv2.SIFT_create(nfeatures=1400, contrastThreshold=.025)
    a, da = sift.detectAndCompute(cv2.cvtColor(changed, cv2.COLOR_RGB2GRAY), None)
    b, db = sift.detectAndCompute(cv2.cvtColor(ref, cv2.COLOR_RGB2GRAY), None)
    if da is not None and db is not None and len(db) > 1:
        pairs = cv2.BFMatcher().knnMatch(da, db, k=2)
        good = [m for m, n in pairs if m.distance < .70*n.distance]
        if len(good) >= 6:
            src = np.float32([a[m.queryIdx].pt for m in good])
            dst = np.float32([b[m.trainIdx].pt for m in good])
            mat, inliers = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC,
                                                       ransacReprojThreshold=max(2, .006*side))
            if mat is not None and inliers.sum() >= 6:
                spread = np.ptp(dst[inliers.ravel().astype(bool)], axis=0)
                if (min(spread) > .09*min(guide.size) and .72 <= mat[0, 0] <= 1.35 and abs(mat[1, 0]) < .24
                        and max(abs(mat[:, 2])) < .30*side):
                    warped = cv2.warpAffine(changed, mat, guide.size, flags=cv2.INTER_LINEAR,
                                            borderMode=cv2.BORDER_REPLICATE)
                    return Image.fromarray(warped), {"alignment": "scene-features", "feature_inliers": int(inliers.sum())}
    return scene, {"alignment": "scene-frame"}


def edit_in_context(model, p, guide, visible, front, folder, feedback):
    edited_path = folder / "context-edit.png"
    if not edited_path.exists():
        overlay = np.asarray(on_background(guide)).copy()
        overlay[front] = np.rint(.48*overlay[front] + .52*np.array([255, 25, 145])).astype("uint8")
        prompt = f"""原画局部修复。图1是原图，图2用粉色提示需要移走的前方遮挡物。
目标是让「{p['label']}」在同一位置完整显现。其外观为 {p['appearance']}。请从图1中擦除挡住它的
{p.get('occlusion_correction') or p['occluded_by']}，在空缺处延续目标已有的外形、颜色、光照和线稿。
保留目标真实可见区域及其余场景、其他肢体、外轮廓位置、视角、画框与比例。另外单独拆出的部件为 {p.get('siblings', [])}。
不要画粉色标记，不要抠成单独居中的产品图。没有依据的面板、花纹、暗孔与新接头一律不添。修改意见：{feedback}"""
        atomic_image(edited_path, model.draw(prompt, [square(guide), square(Image.fromarray(overlay))]))
    scene, evidence = restore_context(guide, Image.open(edited_path).convert("RGBA"))
    atomic_image(folder / "uncovered-scene.png", scene)
    geometry_path = folder / "scene-outline.json"
    if not geometry_path.exists():
        note = "图1是前层已经移开的新图，在图1勾出完整目标的独立轮廓。图2是原本可见的部分，仅用于辨认。"
        save_json(geometry_path, ground(model, scene, visible, p, note))
    geometry = read_json(geometry_path)
    candidate = selected(scene, outline_mask(scene, geometry))
    return candidate, {"method": "先移走遮挡再切分", **evidence}


def isolate_candidate(model, p, source_size, crop, guide, visible, previous, folder, feedback, old):
    key = matte_color(guide)
    raw_file = folder / "drawing.png"
    if not raw_file.exists():
        last_art = None
        if previous and (previous / "drawing.png").is_file():
            last_art = Image.open(previous / "drawing.png").convert("RGBA")
        template = None
        if previous and int(previous.name) >= 2:
            template, direction = completion_template(model, p, guide, visible, feedback, folder)
            feedback += "。本稿按空间底稿补绘：" + direction
        atomic_image(raw_file, edit_part(model, p, guide, visible, key, last_art, feedback, template))
    drawing = Image.open(raw_file).convert("RGBA")
    target = box_xy(p["box"], source_size)
    if old.get("target_box"):
        bx, by, ex, ey = box_xy(old["target_box"], guide.size)
        target = (bx+crop[0], by+crop[1], ex+crop[0], ey+crop[1])
    matte = key_matte(drawing, key)
    atomic_image(folder / "matte.png", matte)
    candidate = register(matte, target, crop)
    alignment = {"alignment": "box"}
    if p["visibility"] == "partial":
        candidate, alignment = anchor_alignment(model, p, guide, visible, matte, folder, candidate)
    return candidate, {'method': '独立完整补绘', **alignment}



def localize_stubborn_seam(model, part, guide, visible, previous, folder, feedback):
    path = folder / "repair-region.json"
    if not path.exists():
        prompt = f"""图1是原画裁区，图2是保留的原画像素，图3是连续被退回的「{part['label']}」合成稿。
已发现的问题：{feedback}。若多稿在同一处残留前层颜色、饰物、描线或接缝，精确圈出这处需要重新填绘的区域。
扩大到刚好包住整段杂线及抗锯齿边缘。请参照图1/2定位，只舍弃真正可疑的局部原画像素。
若问题仅在原画被挡住的空白区域中，给出其局部重绘窗口。若无这类故障，返回空列表。
返回 {{"regions":[[[x,y],...]],"reason":"依据"}}，坐标相对图1，从0到1000。"""
        def parse(obj):
            if not isinstance(obj.get("regions"), list):
                raise ValueError("需要局部重绘区数组")
            for poly in obj["regions"]:
                if not isinstance(poly, list) or len(poly) < 3:
                    raise ValueError("轮廓点数不足")
                for pt in poly:
                    coords(pt, 2)
            return obj
        last = Image.open(previous / "composite.png").convert("RGBA")
        reply = checked_vision(model, prompt, [on_background(guide), proof_background(visible), proof_background(last)], parse)
        save_json(path, reply)
    return read_json(path)["regions"]


def attempt_part(model, p, source_size, view, folder, previous, claimed, extra_feedback=""):
    crop, guide, visible, front = view
    kind = p["visibility"]
    old = read_json(previous / "review.json") if previous else {}
    promoted = old.get("occlusion_correction")
    if promoted:
        kind = "partial"
    feedback = ""
    uncertain = np.zeros_like(front)
    if previous:
        notes = []
        for number in range(1, int(previous.name)+1):
            record = read_json(previous.with_name(str(number)) / "review.json")
            note = record.get("feedback") or record.get("reason", "")
            if note and not record.get("pass") and note not in notes:
                notes.append(note)
            for polygon in record.get("exclude_source", []):
                vertices = np.rint(np.array(polygon)*(np.array(guide.size)-1)/1000).astype("int32")
                region = np.zeros_like(front, dtype="uint8")
                cv2.fillPoly(region, [vertices], 1)
                uncertain |= region.astype(bool)
        feedback = "；".join(notes[-6:])
    if extra_feedback:
        feedback += "。" + extra_feedback
    if previous:
        saved_mask = previous / "extraction.png"
        if not saved_mask.is_file():
            saved_mask = previous / "visible.png"
        if saved_mask.is_file():
            visible = Image.open(saved_mask).convert("RGBA")
    if previous and (kind == "visible" or old.get("fix") == "mask") and kind != "unseen":
        geometry_file = folder / "outline.json"
        if not geometry_file.exists():
            save_json(geometry_file, ground(model, guide, visible, p, feedback))
        geometry = read_json(geometry_file)
        if p["visibility"] == "visible" and geometry.get("hidden_polygons") and geometry.get("hidden_by"):
            promoted = {"polygons": geometry["hidden_polygons"], "by": geometry["hidden_by"]}
            kind = "partial"
        visible = selected(guide, outline_mask(guide, geometry) & ~front)
    if promoted:
        front = front.copy()
        bounds = np.array(guide.size) - 1
        region = np.zeros_like(front, dtype="uint8")
        for poly in promoted["polygons"]:
            cv2.fillPoly(region, [np.rint(np.array(poly)*bounds/1000).astype("int32")], 1)
        front |= region.astype(bool)
        visible = selected(visible, ~front)
        p = dict(p, visibility=kind, occlusion_correction=promoted["by"])
    if (kind == "partial" and previous and int(previous.name) >= 2 and not uncertain.any()
            and (previous / "composite.png").is_file()):
        regions = localize_stubborn_seam(model, p, guide, visible, previous, folder, feedback)
        selected_region = np.zeros_like(front, dtype="uint8")
        for poly in regions:
            corners = np.rint(np.array(poly)*(np.array(guide.size)-1)/1000).astype("int32")
            cv2.fillPoly(selected_region, [corners], 1)
        uncertain |= selected_region.astype(bool)
    if kind == "partial":
        # 前层的线稿比二值颜色掩膜更宽，将交界留给补绘，避免把包边、帽檐烙进后层。
        radius = max(2, min(16, round(min(guide.size)*.013)))
        rim = cv2.dilate(front.astype("uint8"), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*radius+1, 2*radius+1)))
        visible = selected(visible, rim == 0)
        visible = selected(visible, ~uncertain)
    visible = selected(visible, ~claimed)
    atomic_image(folder / "extraction.png", visible)
    atomic_image(folder / "visible.png", visible)
    candidate = None
    whole = visible
    evidence = {"observed_px": int(np.count_nonzero(np.asarray(visible.getchannel("A"))))}
    try:
        if kind != "unseen" and evidence["observed_px"] == 0:
            raise DrawingError("可见层为空，需重新定位部件的可见区域")
        if kind != "visible":
            if kind == "partial" and int(folder.name) % 3 != 0:
                candidate, alignment = edit_in_context(model, p, guide, visible, front | uncertain, folder, feedback)
            else:
                candidate, alignment = isolate_candidate(model, p, source_size, crop, guide, visible, previous, folder, feedback, old)
            evidence.update(alignment)
            atomic_image(folder / "aligned.png", candidate)
            if kind == "partial":
                visible, removed = trusted_edges(visible, candidate, front)
                evidence.update(uncertain_edge_px=removed,
                                observed_px=int(np.count_nonzero(np.asarray(visible.getchannel("A")))))
                atomic_image(folder / "visible.png", visible)
            inferred, whole, metrics = synthesize(visible, front, candidate)
            evidence.update(metrics)
            atomic_image(folder / "inferred.png", inferred)
        atomic_image(folder / "composite.png", whole)
        verdict = review(model, p, guide, visible, candidate, whole, front | claimed, evidence)
        if kind == "unseen" and evidence.get("uncovered_fraction", 0) > .06 and verdict["pass"]:
            verdict = {"pass": False, "fix": "redraw", "reason": "完全隐藏的候选在中立姿态露出超过 6%",
                       "feedback": "缩窄超出前层的外缘并检查关节位置，保持隐层在遮挡物内部"}
    except ProviderRefusal as error:
        verdict = {"pass": False, "fix": "provider", "reason": str(error), "feedback": ""}
    except DrawingError as error:
        verdict = {"pass": False, "fix": "mask" if evidence["observed_px"] == 0 and kind != "unseen" else "redraw",
                   "reason": str(error), "feedback": str(error)}
    verdict["measurements"] = evidence
    if promoted:
        verdict["occlusion_correction"] = promoted
    save_json(folder / "review.json", verdict)
    return verdict


def fine_plan(model, part, whole, feedback):
    expected = part.get("children", [])
    prompt = f"""此图已经通过补全验收，是「{part['label']}」的完整独立部件。现在只定位这些将独立运动的子片：
{json.dumps(expected, ensure_ascii=False)}。列表依次编号从0开始。按实际像素定位，左右以角色自身为准。
返回 {{"children":[{{"index":0,"id":"short-ascii-id","box":[ymin,xmin,ymax,xmax],"positive":[[x,y]],"negative":[[x,y]]}}]}}。
坐标相对这张完整部件图片，范围0到1000。每项都给紧贴子片的框、2至4个图内前景点和邻近负点。{feedback}"""
    def parse(obj):
        children = obj["children"]
        if not isinstance(children, list) or sorted(c["index"] for c in children) != list(range(len(expected))):
            raise ValueError("需要逐一定位列出的子片")
        used, result = set(), []
        for child in sorted(children, key=lambda c: c["index"]):
            name = verify_id(child["id"])
            if name.casefold() in used:
                raise ValueError("子片 ID 重复")
            used.add(name.casefold())
            verify_points(child, whole.size)
            result.append({"id": name, "label": expected[child["index"]],
                           "segment": prompts_for(child, whole.size, (0, 0, *whole.size))})
        return result
    return checked_vision(model, prompt, [on_background(whole)], parse)


def finish_children(model, p, whole, segmenter, directory):
    if not p.get("children"):
        return []
    folder = directory / "children"
    folder.mkdir(exist_ok=True)
    feedback = ""
    for retry in range(2):
        children = fine_plan(model, p, whole, feedback)
        # 子片先写入本轮目录，所有非空且无损回拼后才进入导出清单。
        staging = directory / ("fine-" + str(retry + 1))
        staging.mkdir(exist_ok=True)
        names = split_children(whole, children, segmenter, staging)
        layers = [Image.open(staging / n).convert("RGBA") for n in names]
        empty = [c["label"] for c, layer in zip(children, layers) if not layer.getbbox()]
        if empty:
            feedback = "上次切出的子片为空，请修正框和采样点：" + "、".join(empty)
            continue
        merged = Image.new("RGBA", whole.size)
        for layer in layers:
            merged.alpha_composite(layer)
        if not np.array_equal(np.asarray(merged), np.asarray(whole)):
            raise ValueError("细切回拼与已验收的部件不一致")
        for n, layer in zip(names, layers):
            atomic_image(folder / n, layer)
        save_json(folder / "parts.json", children)
        return ["children/" + n for n in names]
    raise ValueError(feedback)


def update_manifest(root, state, parts):
    records = []
    for p in parts:
        sid = p["id"]
        item = state["parts"].get(sid, {"status": "waiting", "attempts": 0})
        record = {"id": sid, "label": p["label"], "visibility": p["visibility"], "occluded_by": p["occluded_by"],
                  "crop": part_crop(p, state["size"]), **item}
        if p.get("body_role"):
            record["body_role"] = p["body_role"]
        if p.get("display_group"):
            record["display_group"] = p["display_group"]
        if p.get("appearance_slot"):
            record["appearance_slot"] = p["appearance_slot"]
        if p.get("base_wear") in BASE_WEAR:
            record["base_wear"] = {"piece": p["base_wear"], **BASE_WEAR[p["base_wear"]]}
        if p.get("face_layout"):
            record["face_layout"] = p["face_layout"]
        if item["status"] in ("accepted", "done"):
            record["complete"] = f"parts/{sid}/complete.png"
            record["visible"] = f"parts/{sid}/visible.png"
            record["children"] = [f"parts/{sid}/{path}" for path in item.get("children", [])]
            if (root / "parts" / sid / "inferred.png").is_file():
                record["inferred"] = f"parts/{sid}/inferred.png"
        else:
            record.pop("children", None)
        records.append(record)
    manifest = {"source": "source.png", "size": state["size"], "finished": all(r["status"] == "done" for r in records),
                "parts": records}
    if state.get("anatomy"):
        manifest["anatomy"] = state["anatomy"]
    save_json(root / "layers.json", manifest)
    return manifest




def verify_export(root, manifest, source):
    used = np.zeros((source.height, source.width), dtype=bool)
    stats = {"accepted_parts": 0, "child_layers": 0, "source_pixel_mismatches": 0,
             "duplicate_visible_pixels": 0, "provenance_overlap_pixels": 0,
             "child_rebuild_mismatches": 0, "pending_parts": []}
    for item in manifest["parts"]:
        if item["status"] != "done":
            stats["pending_parts"].append(item["id"])
        if not item.get("complete"):
            continue
        stats["accepted_parts"] += 1
        crop = item["crop"]
        visible = np.asarray(Image.open(root / item["visible"]).convert("RGBA"))
        whole = np.asarray(Image.open(root / item["complete"]).convert("RGBA"))
        known = visible[:, :, 3] > 0
        original = np.asarray(source.crop(crop))
        diff = np.any((original != visible) | (whole != visible), axis=2)
        stats["source_pixel_mismatches"] += int(np.count_nonzero(known & diff))
        x, y, ex, ey = crop
        window = used[y:ey, x:ex]
        stats["duplicate_visible_pixels"] += int(np.count_nonzero(window & known))
        window |= known
        if "inferred" in item:
            inferred = np.asarray(Image.open(root / item["inferred"]).getchannel("A")) > 0
            stats["provenance_overlap_pixels"] += int(np.count_nonzero(inferred & known))
        if item.get("children"):
            merged = Image.new("RGBA", (ex-x, ey-y))
            for path in item["children"]:
                merged.alpha_composite(Image.open(root / path).convert("RGBA"))
            stats["child_layers"] += len(item["children"])-1
            stats["child_rebuild_mismatches"] += int(np.count_nonzero(np.any(np.asarray(merged) != whole, axis=2)))
    save_json(root / "checks.json", stats)
    if any(stats[k] for k in ("source_pixel_mismatches", "duplicate_visible_pixels", "provenance_overlap_pixels",
                              "child_rebuild_mismatches")):
        raise ValueError("导出一致性检查失败，详见 checks.json")
    return stats


def preview(root, manifest):
    """把原画、已通过的部件和退回状态排在一张图上，便于检查。"""
    cards = [("原画", "输入", root / "source.png")]
    for part in manifest["parts"]:
        state = part["status"]
        status = {"done": "已通过", "accepted": "待细切", "rejected": "已退回", "provider_blocked": "服务拒绝",
                  "waiting_front": "等前层", "waiting": "待处理"}[state]
        if part.get("complete"):
            path = root / part["complete"]
        elif part.get("attempts"):
            path = root / "attempts" / part["id"] / str(part["attempts"]) / "composite.png"
        else:
            path = None
        cards.append((part["label"], f"{status} · {part['attempts']} 稿", path))
    cols = min(4, len(cards))
    w, h = 222, 231
    sheet = Image.new("RGB", (cols*w+20, math.ceil(len(cards)/cols)*h+22), (246, 245, 241))
    draw = ImageDraw.Draw(sheet)
    def font(size):
        for family in ("msyh.ttc", "NotoSansCJK-Regular.ttc", "DejaVuSans.ttf"):
            try:
                return ImageFont.truetype(family, size)
            except OSError:
                continue
        return ImageFont.load_default()
    title, sub = font(16), font(12)
    for i, (name, status, path) in enumerate(cards):
        x, y = 12+(i%cols)*w, 12+(i//cols)*h
        draw.rounded_rectangle((x, y, x+w-9, y+178), 10, fill=(220, 230, 231))
        if path and path.is_file():
            with Image.open(path) as opened:
                layer = opened.convert("RGBA")
            bounds = layer.getchannel("A").point(lambda a: 255 if a >= 12 else 0).getbbox()
            if bounds:
                layer = ImageOps.contain(layer.crop(bounds), (w-19, 170), Image.Resampling.LANCZOS)
                sheet.paste(layer, (x+(w-9-layer.width)//2, y+(179-layer.height)//2), layer)
        draw.text((x+1, y+182), name, font=title, fill=(39, 54, 71))
        draw.text((x+1, y+205), status, font=sub, fill=(77, 98, 111))
    tmp = root / "preview.tmp"
    sheet.save(tmp, format="JPEG", quality=90)
    tmp.replace(root / "preview.jpg")



def check_cached_ownership(root, state, parts):
    """在续跑或读取旧输出时也检查可见像素归属；过期成品留在原稿历史内。"""
    w, h = state["size"]
    occupied = np.zeros((h, w), dtype=bool)
    for p in parts:
        sid = p["id"]
        info = state["parts"].get(sid, {})
        if info.get("status") not in ("accepted", "done"):
            continue
        folder = root / "parts" / sid
        x, y, ex, ey = part_crop(p, (w, h))
        with Image.open(folder / "visible.png") as layer:
            mask = np.asarray(layer.getchannel("A")) > 0
        window = occupied[y:ey, x:ex]
        overlap = int(np.count_nonzero(window & mask))
        if not overlap:
            window |= mask
            continue
        message = f"本件有 {overlap} 个原画像素已归给更前或更小的独立部件，请剔除重复部件后复验"
        info.update(status="rejected", reason=message, pending_feedback=message)
        info.pop("children", None)
        save_json(root / "run.json", state)
        history = root / "attempts" / sid / str(info["attempts"]) / "prior-export"
        if not history.exists():
            folder.rename(history)
        print("  重新验收 " + sid + "，" + message, flush=True)


def run(source_path, out, model, sam_dir, limit, segmenter=None):
    if limit < 0:
        raise ValueError("每件的尝试上限不能是负数，0 表示持续重画")
    digest = hashlib.sha256(source_path.read_bytes()).hexdigest()
    root = out or ROOT / "runs" / (source_path.stem + "-" + digest[:10])
    root.mkdir(parents=True, exist_ok=True)
    state_file = root / "run.json"
    with Image.open(source_path) as opened:
        source = ImageOps.exif_transpose(opened).convert("RGBA")
    identity = {"source_sha256": digest, "size": list(source.size), "vision": model.vision, "artist": model.artist}
    if state_file.exists():
        state = read_json(state_file)
        if any(state.get(k) != v for k, v in identity.items()):
            raise ValueError("输出目录属于其他图片或模型，请指定新的 --out")
    else:
        if any(root.iterdir()):
            raise ValueError("输出目录内有其他文件，请指定新的 --out")
        state = {**identity, "parts": {}}
        save_json(state_file, state)
    if not (root / "source.png").exists():
        atomic_image(root / "source.png", source)
    print(f"输出目录 {root.resolve()}", flush=True)
    plan_file = root / "plan.json"
    if plan_file.exists():
        plan = validate_plan(read_json(plan_file), source.size)
    else:
        print("看图规划大部件和遮挡关系…", flush=True)
        plan = checked_vision(model, PLAN_PROMPT, [on_background(source)], lambda value: validate_plan(value, source.size, require_type=True))
        save_json(plan_file, plan)
    if plan.get("hidden_check_version") != 2:
        print("复查完全不可见的活动部件…", flush=True)
        plan = check_hidden_groups(model, source, plan)
        save_json(plan_file, plan)
    if plan.get("character_type"):
        state["anatomy"] = {"character_type": plan["character_type"], "exceptions": plan.get("anatomy_exceptions", [])}
    parts = front_first(plan["parts"])
    check_cached_ownership(root, state, parts)
    manifest = update_manifest(root, state, parts)
    print(f"方案含 {len(parts)} 个大部件", flush=True)
    if manifest["finished"]:
        verify_export(root, manifest, source)
        preview(root, manifest)
        return root, manifest
    segmenter = segmenter if segmenter is not None else Segmenter(sam_dir)
    accepted = {name: root / "parts" / name / "visible.png" for name, row in state["parts"].items()
                if row["status"] in ("accepted", "done")}
    raw = extract_views(source, parts, segmenter, accepted)
    occupied = np.zeros((source.height, source.width), dtype=bool)
    for p in parts:
        sid = p["id"]
        p = dict(p, appearance=completion_appearance(p), siblings=[q["label"] for q in parts if q["id"] != sid])
        x, y, ex, ey = part_crop(p, source.size)
        window = occupied[y:ey, x:ex]
        info = state["parts"].setdefault(sid, {"status": "waiting", "attempts": 0})
        # 较早的试验曾只记录服务结束原因，续跑时也区分服务拒绝与美术退回。
        if info["status"] == "rejected":
            for n in range(info["attempts"], 0, -1):
                receipt = root / "attempts" / sid / str(n) / "review.json"
                recorded = read_json(receipt)
                if recorded.get("pass"):
                    break
                if recorded.get("fix") == "provider" or "结束原因 PROHIBITED_CONTENT" in recorded.get("reason", ""):
                    info.update(status="provider_blocked", reason=recorded["reason"],
                                provider_review=receipt.relative_to(root).as_posix())
                    save_json(state_file, state)
                    break
        missing_front = [f for f in p["occluded_by"] if state["parts"].get(f, {}).get("status") not in ("done", "accepted")]
        if missing_front:
            info.update(status="waiting_front", reason="等待前层完成验收：" + "、".join(missing_front))
            save_json(state_file, state)
            update_manifest(root, state, parts)
            continue
        out_part = root / "parts" / sid
        out_part.mkdir(parents=True, exist_ok=True)
        if info["status"] not in ("done", "accepted", "provider_blocked"):
            view = part_view(p, raw)
            for i in itertools.count(info["attempts"] + 1):
                if limit and i > limit:
                    break
                folder = root / "attempts" / sid / str(i)
                folder.mkdir(parents=True, exist_ok=True)
                previous = folder.with_name(str(i-1)) if i > 1 else None
                print(f"  {sid} · {p['visibility']} · 第 {i} 稿", flush=True)
                if (folder / "review.json").exists():
                    verdict = read_json(folder / "review.json")
                else:
                    try:
                        verdict = attempt_part(model, p, source.size, view, folder, previous, window,
                                               info.get("pending_feedback", ""))
                    except ProviderRefusal as error:
                        verdict = {"pass": False, "fix": "provider", "reason": str(error), "feedback": ""}
                        save_json(folder / "review.json", verdict)
                info.update(attempts=i, reason=verdict["reason"], review=f"attempts/{sid}/{i}/review.json")
                print(("    通过  " if verdict["pass"] else "    退回  ") + verdict["reason"], flush=True)
                if verdict["pass"]:
                    for fr, to in (("visible.png", "visible.png"), ("composite.png", "complete.png"),
                                   ("inferred.png", "inferred.png")):
                        if (folder / fr).is_file():
                            atomic_image(out_part / to, Image.open(folder / fr).convert("RGBA"))
                    info["status"] = "accepted"
                    info.pop("pending_feedback", None)
                    if verdict.get("occlusion_correction"):
                        info["visibility"] = "partial"
                        info["occlusion_correction"] = verdict["occlusion_correction"]["by"]
                elif verdict["fix"] == "provider":
                    info["status"] = "provider_blocked"
                else:
                    info["status"] = "rejected"
                save_json(state_file, state)
                update_manifest(root, state, parts)
                if verdict["pass"] or info["status"] == "provider_blocked":
                    break
        if info["status"] in ("accepted", "done"):
            crop, guide, _ = raw[sid]
            raw[sid] = (crop, guide, np.asarray(Image.open(out_part / "visible.png").getchannel("A")) > 0)
            window |= raw[sid][2]
        if info["status"] == "accepted":
            whole = Image.open(out_part / "complete.png").convert("RGBA")
            try:
                names = finish_children(model, p, whole, segmenter, out_part)
            except ValueError as error:
                info["fine_error"] = str(error)
                print(f"    细切需重试  {error}", flush=True)
            else:
                info.pop("fine_error", None)
                info.update(status="done", children=names)
                print(f"    完成  {sid}，{max(0, len(names)-1)} 个子片", flush=True)
            save_json(state_file, state)
            update_manifest(root, state, parts)
    manifest = update_manifest(root, state, parts)
    verify_export(root, manifest, source)
    preview(root, manifest)
    return root, manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path, help="新立绘原图")
    parser.add_argument("--out", type=Path, help="输出与续跑目录，默认按原图名称和内容生成")
    parser.add_argument("--max-attempts", type=int, default=6, help="每部件累计最多尝试次数，默认 6；0 表示一直重画至通过")
    parser.add_argument("--vision-model", default="gemini-3.8-flash")
    parser.add_argument("--image-model", default="gemini-3.1-flash-image")
    parser.add_argument("--sam", type=Path, default=ROOT / "models/slimsam")
    args = parser.parse_args()
    try:
        _, manifest = run(args.image, args.out, Gemini(args.vision_model, args.image_model), args.sam, args.max_attempts)
    except (OSError, ModelError, ValueError) as error:
        print(f"执行中断：{error}", file=sys.stderr, flush=True)
        return 1
    if not manifest["finished"]:
        pending = "、".join(r["label"] for r in manifest["parts"] if r["status"] != "done")
        print("已保存进度，待通过的部件：" + pending, flush=True)
        return 2
    print("全部大部件通过，已完成细切。", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
