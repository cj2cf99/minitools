"""白发试样的可改色运动底衣。原画裁片和补绘证据始终单独保留。"""
import cv2
import numpy as np
from PIL import Image


def build_sportswear(out, parts, size):
    w, h = size
    x = np.arange(w, dtype=np.float32)[None, :]
    y = np.arange(h, dtype=np.float32)[:, None]
    center = 541.5
    result = {}

    def contour(points):
        rows, cols = zip(*points)
        values = np.interp(y[:, 0], rows, cols).astype(np.float32)
        return cv2.GaussianBlur(values[:, None], (1, 9), 1.8).reshape(-1, 1)

    def export(name, gray, alpha, garment):
        alpha = np.uint8(np.clip(alpha, 0, 1)*255 + .5)
        tone = np.uint8(np.clip(gray, 0, 255))
        image = Image.fromarray(np.dstack((tone, tone, tone, alpha)))
        rect = image.getchannel("A").getbbox()
        image.crop(rect).save(out/"detail"/("tone-"+name+".png"), optimize=True)
        result[name] = {"rect": list(rect), "piece": garment}

    # 同一张裤料先画腰头、髋与两条裤管，再在骨盆、膝盖处留重叠裁片。
    # 相邻关节拿到一致的布纹，合拢后不会留下短裤边或跨两腿的裙摆像素。
    outer = contour([(708,438),(730,430),(762,423),(797,418),(826,419),(853,423),
                     (899,429),(951,434),(986,439),(1015,442),(1044,443),(1079,436),
                     (1122,425),(1162,425),(1208,431),(1263,437),(1308,437),(1331,438)])
    inner = contour([(809,542),(836,541),(849,535),(876,531),(913,525),(960,523),
                     (1000,523),(1036,521),(1080,512),(1119,505),(1174,500),
                     (1230,493),(1291,493),(1328,498)])
    near = np.minimum(x, 2*center-x)
    u = np.clip((near-outer)/np.maximum(1,inner-outer),0,1)
    waist = 716 + 10*(1-np.minimum(1,(np.abs(x-center)/113)**2))
    a = np.minimum(np.clip(near-outer+.5,0,1), np.where(y<838,1,np.clip(inner-near+.5,0,1)))
    a = a * np.clip(y-waist+.5,0,1) * np.clip(1326.5-y,0,1)
    hip = np.clip((y-805)/67,0,1)
    gray = 234+8*np.sin(np.pi*u)-12*(1-u)**3-5*hip*u**4
    gray -= 25*np.exp(-((near-outer-2)/2.2)**2)
    gray -= 18*np.exp(-((near-outer-7)/1.5)**2)
    gray -= hip*14*np.exp(-((inner-near-1.4)/1.7)**2)
    gray += 7*np.exp(-((near-outer-11)/2.5)**2)
    gray -= 13*((y>=waist)&(y<waist+19))
    gray -= 22*np.exp(-((y-waist-18)/1.6)**2)
    gray -= 13*np.exp(-((y-waist-3)/1.4)**2)
    gray -= 10*np.exp(-((y-1318)/1.6)**2)
    hip_width=np.maximum(1,center-outer)
    hip_edge=835+17*np.clip((near-outer)/hip_width,0,1)
    export("pelvis",gray,a*np.clip(hip_edge-y+.5,0,1),"bottom")
    cap=835-57*np.sqrt(np.maximum(0,1-((near-480)/63)**2))
    for side,mask in [("right",x<center),("left",x>=center)]:
        export("thigh-"+side,gray,a*mask*np.clip(y-cap+.5,0,1)*(y<=1090),"bottom")
        export("shin-"+side,gray,a*mask*(y>=1069),"bottom")

    # 躯干保留样例运动衣的原有布纹与领口，将下摆收在高腰裤的腰头。
    torso = next(p for p in parts if p["id"]=="torso")
    l,t,r,b = torso["crop"]
    im = np.array(Image.open(out/"pieces/torso/complete.png").convert("RGBA"))
    alpha = im[:,:,3]/255
    lum = cv2.cvtColor(im[:,:,:3],cv2.COLOR_RGB2GRAY)
    tone = np.clip(lum.astype(float)/np.percentile(lum[alpha>.6],70)*235,25,252)
    hem = waist[:,l:r]
    ys = y[t:b]
    tone -= 15*np.exp(-((ys-hem+3)/1.6)**2)
    panel = np.zeros((h,w),np.float32)
    coverage = np.zeros((h,w),np.float32)
    panel[t:b,l:r]=tone
    coverage[t:b,l:r]=alpha*np.clip(hem+1.5-ys,0,1)
    export("torso",panel,coverage,"top")

    # 两个短袖从肩部覆盖到原画可信的上臂接点，保留现有前臂和手。
    armouter=contour([(435,492),(445,461),(455,434),(472,415),(497,400),
                      (528,389),(560,378),(585,370),(603,366),(615,365)])
    arminner=contour([(435,492),(446,491),(463,479),(483,468),(515,460),
                      (548,454),(575,443),(601,432),(616,428)])
    u=np.clip((near-armouter)/np.maximum(1,arminner-armouter),0,1)
    hem=590+15*u
    sleeve=np.clip(near-armouter+.5,0,1)*np.clip(arminner-near+.5,0,1)*np.clip(y-434.5,0,1)*np.clip(hem-y+.5,0,1)
    gray=233+12*np.sin(np.pi*u)-9*(1-u)**3
    gray-=20*np.exp(-((near-armouter-1.5)/1.8)**2)+17*np.exp(-((y-hem+4)/1.7)**2)
    upper=466+18*(1-u)**2
    gray-=12*np.exp(-((y-upper)/1.6)**2)
    for side,mask in [("right",x<center),("left",x>=center)]:
        export("upperarm-"+side,gray,sleeve*mask,"top")
    return result
