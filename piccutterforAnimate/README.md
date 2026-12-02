# piccutterforAnimate

`piccutterforAnimate` 是 `minitools`（饰品铺子）下的立绘自动切图子项目。输入一张立绘，程序用看图模型规划大部件和遮挡关系，在本机分割可见像素，逐件补全并审图。通过后才在完整部件上定位和提取子片。

## 一张图运行

在 PowerShell 执行以下命令，将最后的路径换成自己的立绘。这个命令会把原图和必要的局部参考图发送到 Google 官方 Gemini API。本机已经配置模型凭据和 SlimSAM 权重。

```powershell
Set-Location 'G:\selftool\minitools\piccutterforAnimate'
$rigPython = 'F:\Comfy-Desktop\ComfyUI-Installs\local\ComfyUI\.venv\Scripts\python.exe'
& $rigPython -X utf8 -u auto_cut.py 'D:\我的立绘\角色.png'
```

默认结果放在 `runs/图片名-内容摘要/`。先看 `preview.jpg` 的逐件结果，再用 `layers.json` 读取状态、坐标和相对输出目录的文件路径。`checks.json` 记录像素归属和回拼误差。每个部件的 `visible.png` 保留原图像素，`inferred.png` 保存新增区域，`complete.png` 是完整部件。子片及余层均与父部件共用画布。

- `plan.json` 是模型针对本图给出的分组、遮挡物、原图坐标、图像特征和建议细切的子片。
- `attempts/部件/稿次/` 保存实际改图、合成稿和 `review.json`。半遮挡件优先在原画上移去遮挡物，再切出整个部件；全隐藏件直接生成。退回时保留理由。连续失败后可改用模型绘制的轮廓底稿，或独立绘制后用共同特征点对齐。
- `run.json` 保存进行到哪一步。再次执行同一命令会续跑。服务中断时最近已落盘的稿件会被复用。
- 默认每件累计最多 6 稿。`--max-attempts 0` 会持续调用模型重画直到通过，也可以给更高的有限次数。退出码 0 表示全图通过并细切完成，1 表示输入或服务中断，2 表示还有部件待通过。续跑保留已经通过的部件。
- 若图像服务明确拒绝某个请求，该部件会记录为 `provider_blocked`，其他独立部件仍可继续。被退回、等待前层或被服务拒绝的部件都不会进入正式细切。

```powershell
& $rigPython -X utf8 -u auto_cut.py 'D:\我的立绘\角色.png' --max-attempts 8
```

## 模型和环境

看图、审图和细切定位使用 `gemini-3.8-flash`，补绘使用 `gemini-3.1-flash-image`。切换可用代号时使用 `--vision-model`、`--image-model`，并给新的 `--out`。程序从环境变量读取凭据，优先 `GEMINI_API_KEY`，也识别 `GOOGLE_API_KEY` 和这台机器既有的 Gemini 变量。[Google 图像理解文档](https://ai.google.dev/gemini-api/docs/image-understanding) · [图像编辑文档](https://ai.google.dev/gemini-api/docs/image-generation)

本机沿用 ComfyUI 的 Python 和现有的 PyTorch、Torchvision、Transformers、Pillow、NumPy、OpenCV。其他机器需提供上述库及 SlimSAM 权重，将 `config.json`、`preprocessor_config.json`、`model.safetensors` 放到 `models/slimsam/`，也可用 `--sam` 指定目录。本次使用修订 `79c09c1ce6b4ae51f00634ed171d9b8e888f6911`。[SlimSAM 权重](https://huggingface.co/Zigeng/SlimSAM-uniform-77/tree/79c09c1ce6b4ae51f00634ed171d9b8e888f6911)

## 样例和验证

换图实测使用原创机械邮差和封闭头盔立绘。邮差检验局部遮挡，头盔检验透明原图和原本完全不可见的头底。较早的白发试样保留了有原图真值的遮指对照与躯干转动检查。[机械邮差原图](study/postbot/source.png) · [头盔原图](study/closed-helmet/source.png) · [两张测试原画的生成提示](study/test-art-prompts.json) · [白发角色对照](study/silver-twin/result/comparison.jpg)

| 输入 | 实跑结果 | 查看输出 |
| --- | --- | --- |
| 封闭头盔 | 5 组通过。盔内头底从零个可见像素生成，单独保留推测层 | [预览](study/closed-helmet/automatic/preview.jpg) · [头底验收](study/closed-helmet/automatic/attempts/inner_head/1/review.json) |
| 机械邮差 | 8 组中 4 组通过，两只手分别从验收后的手臂提取。头部遇到服务拒绝，机身第 8 稿多出一排扣子，双腿等待机身 | [预览](study/postbot/result/preview.jpg) · [部件进度](study/postbot/result/run.json) · [机身退稿](study/postbot/result/attempts/torso/8/review.json) |

```powershell
& $rigPython -X utf8 -m unittest -v test_auto_cut
& $rigPython -X utf8 cut_parts.py
& $rigPython -X utf8 study/silver-twin/check_pilot.py
```

`cut_parts.py` 同时提供 SlimSAM 分割和旧试样入口。`trial/` 保留了从旧 PSD 导出播放器的早期复现。早期研究缓存归档在 `E:\3dtest\live2d-workflow\.tools`。[需求原话](REQUIREMENTS.md) · [设计与验收](docs/DESIGN.md) · [换图实跑复核](docs/reviews/AUTO_CUT_REVIEW_2026-12-02.md)
