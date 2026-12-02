# 本机流程预览

从子项目根目录启动。网页读取饰品铺子的本地外壳和样式。角色、视频及动作轨迹留在本机。

```powershell
node preview/serve.mjs --reference-dir '提供 01.jpg 和 03.mp4 的本机目录'
```

[开始制作](http://127.0.0.1:8837/minitools/#/piccutterforAnimate) · [直接查看爆炸图](http://127.0.0.1:8837/minitools/?view=exploded#/piccutterforAnimate)

- 在「素材分组」切换分组标记、爆炸图和原图。默认从左向右看「装饰 → 衣服 → 人物」。这套原装依次显示领结、上衣、下装、鞋履、前发、面部五官、手与脚、身体四肢、后发。换手后若指尖盖住裙摆，该手会独立排到衣物前。拖动「拆开距离」可以合拢或展开，拖动画布或按方向键可换视角。点击「面部五官」和「组内拆分」可单看脸底、耳、眉、眼白、虹膜、睫毛、鼻和嘴。
- 人形试样包含 16 个基本件和 3 个外观件。初始分件保留可见像素，未知区域另存补绘层。白发试样的解剖接点见 `sample_body.py`，新立绘的模型规划在项目根目录 `auto_cut.py`。
- 在「遮挡补全」并排查看原有部分和候选。填写退回意见并调整补绘偏移得到新稿，选择旧稿可恢复。这个预览用已有候选在本机重合成。
- 在「图层重构」按类别开关图层，可按左右单独开关面部细片。在「关节绑定」用同一角色已标定的骨架试摆。
- 在「动作调优」同步播放参考视频和角色，逐帧定位，在所选区间调整手势、表情或身体。可比较、保存若干稿，再到「动作入库」命名、回放、重新编辑。
- 进度存为 `runs/workbench-preview/project.json`。这里的进度、素材和视频派生数据在 Git 忽略范围内。点击项目名可看素材来源。

## 试衣与换图

[直接打开运动底衣](http://127.0.0.1:8837/minitools/?view=basewear#/piccutterforAnimate)。在「素材分组 → 试衣」切换「仅看底衣」，点击两个色块分别改变合身运动上衣和高腰长裤，再点「原图」对照。发型、鞋款和左右手可以单独试换，选定材质会进入关节试摆与动作回放。「动作调优」里的「区间手势」可以只换指定时间段的一只手。

用「导入替换图」选透明 PNG。手图按角色右手准备，腕端在上。正面右鞋成对镜像。发型分别提供前发和后发。新图写入 `runs/workbench-preview/wardrobe/`，项目存档保存其本地编号。内置试穿图位于 `preview/art/`。重新生成样例细片需要相邻 `WebCharacter/assets/source-layers` 目录。

## 重建本机素材

`prepare.py` 默认准备白发已验证试样的画布、缩略图和透明切片。Python 环境需要 Pillow、NumPy 和 OpenCV。指定视频时还需要 MediaPipe，以及对应的本机模型文件。参考视频通过 `--reference-dir` 中的 `03.mp4` 读入，请用同一个文件提取动作。

```powershell
$py = 'F:\Comfy-Desktop\ComfyUI-Installs\local\ComfyUI\.venv\Scripts\python.exe'
& $py -B -X utf8 preview/prepare.py
& $py -B -X utf8 preview/prepare.py --video '参考目录\03.mp4' --pose-model '模型目录\pose_landmarker_lite.task' --hand-model '模型目录\hand_landmarker.task' --face-model '模型目录\face_landmarker.task'
```

服务默认使用同级 `../public`、`../../WebCharacter` 与 `G:/cloudflare/myapp`。可通过 `--site-root` 和 `--character-root` 指定本机对应目录。运行目录中的切片从现有试样生成，动作文件按源视频的帧时间取样。
