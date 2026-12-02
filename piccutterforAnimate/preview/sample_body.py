"""白发试样的原像素与遮挡候选。这里的接点只属于这张试样。"""
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageOps
from sample_detail import registered_mask


def build_parts(study, data, actor, out):
    h, w = actor.height, actor.width
    raw = np.asarray(actor)
    yy, xx = np.ogrid[:h, :w]
    full = (h, w, 4)
    remaining = raw[:, :, 3] > 0
    layers = {}
    masks = {}
    children = {}
    keep_crop = {}
    priorities = ["hair-back", "thigh-right", "thigh-left", "shin-right", "shin-left", "foot-right", "foot-left",
                  "pelvis", "torso", "neck", "upperarm-right", "upperarm-left", "forearm-right", "forearm-left",
                  "dress", "hand-right", "hand-left", "head", "hair-front"]

    def put(name, visible, inferred=None):
        layers[name] = visible.copy()
        masks[name] = np.zeros_like(visible) if inferred is None else inferred.copy()

    def polygon(coords):
        im = Image.new("1", (w, h))
        ImageDraw.Draw(im).polygon(coords, fill=1)
        return np.asarray(im, dtype=bool)

    for item in data["parts"]:
        name = item["id"]
        x, y, r, b = item["crop"]
        folder = study/"result"/name
        def load(tag):
            a = np.zeros(full, np.uint8)
            f = folder/(tag+".png")
            if f.exists():
                with Image.open(f) as im:
                    a[y:b,x:r] = np.array(im.convert("RGBA"))
            return a
        seen, extra = load("visible"), load("inferred")
        remaining &= seen[:, :, 3] == 0
        if name in ("head", "torso"):
            child, cut = ("neck", (yy >= 389) & (xx >= 489) & (xx <= 598)) if name == "head" else ("pelvis", np.broadcast_to(yy >= 762, (h,w)))
            put(child, np.where(cut[:,:,None],seen,0), np.where(cut[:,:,None],extra,0))
            seen[cut]=0
            extra[cut]=0
        put(name, seen, extra)
        if item.get("children"):
            children[name] = item["children"]
            keep_crop[name] = item["crop"]

    def pick(name, region):
        nonlocal remaining
        chosen = remaining & region
        a = np.zeros(full, np.uint8)
        a[chosen] = raw[chosen]
        remaining &= ~chosen
        if name in layers:
            chosen &= masks[name][:,:,3] == 0
            layers[name][chosen] = a[chosen]
        else:
            put(name, a)

    # 依据该立绘的肘、腕、膝、踝接点，将可见原像素分配给唯一的部件。
    skin = (raw[:,:,0].astype(int)-raw[:,:,1].astype(int)>9) & (raw[:,:,1].astype(int)>=raw[:,:,2].astype(int)-3)
    for side in ("right","left"):
        mirror = lambda p: p if side=="right" else [(1083-x,y) for x,y in p]
        arm_band = polygon(mirror([(377,565),(447,581),(400,719),(354,803),(339,868),(323,906),
                                   (277,905),(273,858),(303,784),(323,730),(346,646)]))
        region = cv2.morphologyEx((arm_band & skin).astype("uint8"),cv2.MORPH_CLOSE,np.ones((5,5),np.uint8))
        region = cv2.dilate(region,np.ones((3,3),np.uint8)).astype(bool) & arm_band
        pick("hand-"+side, region & (yy >= 800))
        pick("forearm-"+side, region & (yy >= 667))
        pick("upperarm-"+side, region)
        region = (xx < 543) if side == "right" else (xx >= 543)
        region = region & (xx>=418) & (xx<=666)
        pick("foot-"+side, region & (yy>=1321))
        pick("shin-"+side, region & (yy>=1080))
        pick("thigh-"+side, region & (yy>=979))

        # 本例的大腿上段和肩位被服装覆盖；候选仅使用邻接原图的纹理，单独保存为推测层。
        for name,pts,row in [
            ("thigh-"+side,[(451,811),(491,794),(523,845),(521,981),(509,1009),(448,1009),(436,973)],1005),
            ("upperarm-"+side,[(409,486),(436,476),(453,515),(437,584),(421,612),(381,595),(382,554)],604)]:
            poly=polygon(mirror(pts))
            seen=layers[name][:,:,3]>0
            sample=layers[name][row]
            valid=np.where(sample[:,3]>0)[0]
            if len(valid):
                idx=np.linspace(valid[0],valid[-1],w)
                x_in=np.flatnonzero(poly.any(axis=0))
                idx[x_in]=np.linspace(valid[0],valid[-1],len(x_in))
                rgb=sample[np.clip(idx.astype(int),0,w-1),:3]
                extra=masks[name]
                color=np.broadcast_to(rgb,(h,w,3))
                filled=poly & ~seen
                extra[filled,:3]=color[filled]
                extra[filled,3]=255

    # 裙摆下缘与短袖保留在衣料层，两侧余下的长发归入后发。
    garment=polygon([(494,405),(592,404),(658,433),(709,522),(702,578),(638,598),(638,635),
                     (761,950),(765,968),(710,989),(648,984),(592,995),(465,995),(385,985),
                     (322,966),(318,940),(447,635),(447,598),(371,567),(371,518),(417,443)])
    pick("dress", garment)
    # 旧试样未分配的像素也可能属于前发或脸，按原模型覆盖关系归还。
    ref = study.parents[3]/"WebCharacter"/"assets"/"source-layers"
    face_area=(xx>=375)&(xx<=706)&(yy>=65)&(yy<=391)
    front_hair=registered_mask(ref,"hair_front",(w,h))
    front=remaining & face_area & (front_hair>128)
    layers["hair-front"][front]=raw[front]
    remaining &= ~front
    face=remaining & face_area & (registered_mask(ref,"face",(w,h))>96)
    layers["head"][face]=raw[face]
    masks["head"][face]=0
    remaining &= ~face
    pick("hair-back", remaining.copy())

    info = []
    for name in priorities:
        front, back = map(Image.fromarray,(layers[name],masks[name]))
        complete = Image.alpha_composite(back,front)
        bbox = complete.getchannel("A").getbbox()
        if not bbox:
            raise ValueError(f"缺少试样部件 {name}")
        crop = keep_crop.get(name, bbox)
        folder = out/"pieces"/name
        folder.mkdir(parents=True,exist_ok=True)
        for tag,img in [("complete",complete),("visible",front),("inferred",back)]:
            img.crop(crop).save(folder/(tag+".png"),optimize=True)
        for child in children.get(name,[]):
            with Image.open(study/"result"/name/child) as im:
                im.save(folder/child)
        ImageOps.contain(complete.crop(bbox),(100,112),Image.Resampling.LANCZOS).save(out/(name+"-thumb.webp"),lossless=True)
        info.append({"id":name,"crop":list(crop),"bounds":list(bbox),"observed":int(np.count_nonzero(layers[name][:,:,3])),
                     "inferred":int(np.count_nonzero(masks[name][:,:,3])),"children":children.get(name,[])})
    Image.new("RGBA",(w,h)).save(out/"base.webp",lossless=True)
    return info
