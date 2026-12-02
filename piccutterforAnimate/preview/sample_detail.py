"""依据白发原模型的通道，把当前试样拆成可拼回的五官、衣身与裙摆。"""
import cv2
import numpy as np
from PIL import Image

FACE_LABELS = {
    "face-base":"脸底", "ear-right":"右耳", "ear-left":"左耳",
    "white-right":"右眼白", "white-left":"左眼白", "iris-right":"右虹膜", "iris-left":"左虹膜",
    "lash-right":"右睫毛", "lash-left":"左睫毛", "brow-right":"右眉", "brow-left":"左眉",
    "nose":"鼻", "mouth":"嘴",
}

def registered_mask(ref, name, size):
    # 原模型的 PSD 在 1024 正方画板内等比居中，立绘保留自身长宽比。
    w,h=size
    side=max(w,h)
    with Image.open(ref/(name+".png")) as im:
        alpha=im.convert("RGBA").getchannel("A").resize((side,side),Image.Resampling.BILINEAR)
        x=(side-w)//2
        y=(side-h)//2
        return np.array(alpha.crop((x,y,x+w,y+h)))

def export_detail(out, name, label, pic, offset):
    bounds=pic.getchannel("A").getbbox()
    if not bounds:
        raise ValueError(f"细片为空 {label}")
    folder=out/"detail"
    folder.mkdir(exist_ok=True)
    pic.crop(bounds).save(folder/(name+".png"),optimize=True)
    x,y=offset
    return {"id":name,"label":label,"rect":[x+bounds[0],y+bounds[1],x+bounds[2],y+bounds[3]]}

def split_face(out, ref, size, head):
    x,y,r,b=head["crop"]
    folder=out/"pieces"/"head"
    raw=np.array(Image.open(folder/"complete.png").convert("RGBA"))
    h,w=raw.shape[:2]
    alpha=raw[:,:,3]
    solid=alpha>0
    mask=lambda name:registered_mask(ref,name,size)[y:b,x:r]
    def expand(mat,radius):
        return cv2.dilate(mat.astype(np.uint8),cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(radius*2+1,radius*2+1))).astype(bool)
    def sprite(region, rgb=None):
        out_pic=np.zeros_like(raw)
        out_pic[region]=raw[region]
        if rgb is not None:out_pic[region,:3]=rgb[region]
        return Image.fromarray(out_pic)

    layers,holes={},np.zeros((h,w),bool)
    for side,code in [("right","R"),("left","L")]:
        # 脸底包含耳廓，沿耳根切一层，依旧跟随同一头部骨骼。
        ear=[(120,263),(131,271),(139,288),(147,308),(162,329),(173,343),(175,354),(113,350),(102,293)]
        if side=="left":ear=[(552-a,b_) for a,b_ in ear]
        em=np.zeros((h,w),np.uint8);cv2.fillPoly(em,[np.int32(ear)],1)
        ear_mask=em.astype(bool)&solid
        layers["ear-"+side]=sprite(ear_mask)
        # 旧眼片只存了当时可见的碎块。按此试样的眼睑轮廓补足整眼的支撑区。
        def region(points):
            if side=="left":points=[(551-u,v) for u,v in points]
            m=np.zeros((h,w),np.uint8)
            cv2.fillPoly(m,[np.int32(points)],1)
            return m.astype(bool) & (alpha==255)
        eye_mask=region([(154,283),(159,276),(161,264),(165,255),(177,250),(185,250),
                         (194,244),(208,244),(225,246),(239,250),(245,259),(244,279),
                         (241,296),(233,310),(222,315),(199,315),(182,312),(170,305),(159,288)])
        lash_band=region([(153,282),(161,272),(167,256),(180,251),(193,245),(210,246),
                          (230,249),(244,260),(245,280),(237,274),(230,271),(221,269),
                          (210,268),(201,269),(191,271),(184,278),(178,284),(180,294),
                          (184,300),(178,298),(167,288)])
        lum=cv2.cvtColor(raw[:,:,:3],cv2.COLOR_RGB2GRAY)
        lashes=eye_mask & lash_band & ((lum<198)|(mask("lash_"+code)>185))
        oval=np.zeros((h,w),np.uint8)
        cv2.ellipse(oval,(212 if side=="right" else 339,287),(23,26),0,0,360,1,-1)
        iris=oval.astype(bool)&eye_mask&~lashes
        layers["iris-"+side]=sprite(iris);layers["lash-"+side]=sprite(lashes)
        eye_rgb=raw[:,:,:3].copy()
        blank=iris|lashes
        # 虹膜下垫眼白，关掉虹膜时不会露出旧瞳孔或透明孔。
        eye_rgb[blank]=[248,244,245]
        layers["white-"+side]=sprite(eye_mask,eye_rgb)
        holes |= eye_mask
        brow_area=region([(154,235),(169,223),(189,213),(205,208),(224,208),(239,212),
                          (241,219),(226,219),(211,217),(197,220),(178,226),(161,236)])
        dark=cv2.morphologyEx(lum,cv2.MORPH_CLOSE,np.ones((9,9),np.uint8)).astype(int)-lum
        brow=expand((dark>5)&brow_area,1)&brow_area
        layers["brow-"+side]=sprite(brow)
        holes |= brow
    for key in ("nose","mouth"):
        mark=expand(mask(key)>4,3)&(alpha==255)
        layers[key]=sprite(mark);holes|=mark
    base=raw.copy()
    # 补脸时把共同包围的半透明碎点一并罩住，防止孤立的瞳孔色扩散回整张脸。
    bridge=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(13,13))
    support=cv2.dilate(cv2.morphologyEx(holes.astype(np.uint8),cv2.MORPH_CLOSE,bridge),bridge)
    clean=cv2.inpaint(raw[:,:,:3].copy(),support,5,cv2.INPAINT_TELEA)
    base[holes,:3]=clean[holes]
    for side in ("right","left"):
        ear=np.array(layers["ear-"+side].getchannel("A"))>0
        base[ear]=0
    layers["face-base"]=Image.fromarray(base)
    records=[export_detail(out,key,label,layers[key],(x,y)) for key,label in FACE_LABELS.items()]
    check=Image.new("RGBA",(w,h))
    for record in records:check.alpha_composite(layers[record["id"]])
    test=np.asarray(check)
    pixels=solid & (np.any(test[:,:,:3]!=raw[:,:,:3],axis=2)|(test[:,:,3]!=alpha))
    if np.any(pixels):raise ValueError(f"五官回拼差异 {np.count_nonzero(pixels)} 像素")
    return records

def split_dress(out, item):
    x,y,r,b=item["crop"]
    pic=np.array(Image.open(out/"pieces/dress/complete.png").convert("RGBA"))
    yy,xx=np.ogrid[y:b,x:r]
    upper=yy<(628+np.square((xx-541)/135)*1.25)
    # 沿白发试样原领结的外缘取原像素。衣领滚边和中线纽扣属于衣身。
    bx,by=371-x,401-y
    cy,cx=np.ogrid[:pic.shape[0],:pic.shape[1]]
    u,v=cx-bx,cy-by
    start=np.interp(abs(u-170),[0,6,12,18,26,37,51],[54,54,56,61,68,75,85])
    area=(u>=117)&(u<=223)&(v>=start)&(v<=180)&(pic[:,:,3]==255)
    for button_y in (102,143):
        area &= ((u-170)/7.5)**2+((v-button_y)/7.5)**2>1
    lum=cv2.cvtColor(pic[:,:,:3],cv2.COLOR_RGB2GRAY)
    ink=((lum<192)&area).astype(np.uint8)
    ribbon=cv2.dilate(ink,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(7,7))).astype(bool)&area
    clean=pic.copy()
    # 以同一行领结两边的浅色衣料插值，避免黑色缎带沿补底边缘渗入。
    for row in np.flatnonzero(ribbon.any(axis=1)):
        samples=[]
        for col in (109,230):
            patch=pic[max(0,row-2):row+3,bx+col-5:bx+col+6,:3]
            cloth=patch[patch.min(axis=2)>198]
            samples.append(np.median(cloth,axis=0) if len(cloth) else np.array([248,247,247]))
        cols=np.flatnonzero(ribbon[row]);weight=np.clip((cols-bx-109)/121,0,1)[:,None]
        clean[row,cols,:3]=np.rint(samples[0]*(1-weight)+samples[1]*weight).astype(np.uint8)
    bodice=export_detail(out,"bodice","上衣",Image.fromarray(np.where(upper[:,:,None],clean,0)),(x,y))
    bodice["occluded_by"]=["neck-bow"]
    return [bodice,
            export_detail(out,"skirt","下装",Image.fromarray(np.where(upper[:,:,None],0,pic)),(x,y)),
            export_detail(out,"neck-bow","领结",Image.fromarray(np.where(ribbon[:,:,None],pic,0)),(x,y))]


def split_shoe(out,item,side):
    # 从玛丽珍鞋口取实际露出的袜面；鞋面、搭带、扣环和鞋底一起跟随原脚关节。
    x,y,_,_=item["crop"]
    pic=np.array(Image.open(out/"pieces"/item["id"]/"complete.png").convert("RGBA"))
    h,w=pic.shape[:2]
    row,col=np.ogrid[:h,:w]
    light=(cv2.cvtColor(pic[:,:,:3],cv2.COLOR_RGB2GRAY)>135)&(pic[:,:,3]>0)
    window=(row<h*.52)&(col>w*.08)&(col<w*.92)
    _,labels,stats,_=cv2.connectedComponentsWithStats((light&window).astype(np.uint8))
    sock=labels==(1+np.argmax(stats[1:,cv2.CC_STAT_AREA]))
    prefix="右" if side=="right" else "左"
    ankle=export_detail(out,"ankle-"+side,prefix+"脚（袜面）",Image.fromarray(np.where(sock[:,:,None],pic,0)),(x,y))
    shoe=export_detail(out,"shoe-"+side,prefix+"鞋",Image.fromarray(np.where(sock[:,:,None],0,pic)),(x,y))
    ankle["occluded_by"]=[shoe["id"]]
    return [ankle,shoe]


def build_details(project,out,parts,size):
    ref=project.parent.parent/"WebCharacter"/"assets"/"source-layers"
    by_id={p["id"]:p for p in parts}
    face=split_face(out,ref,size,by_id["head"])
    dress=split_dress(out,by_id["dress"])
    return {"head":face,"dress":dress,
            **{"foot-"+side:split_shoe(out,by_id["foot-"+side],side) for side in ("right","left")}}
