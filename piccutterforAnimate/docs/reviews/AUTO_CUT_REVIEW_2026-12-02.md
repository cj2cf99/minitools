# 立绘换图自动切分复核

2026-12-02（东京）。结论为**有条件通过**。两张新图都从原画进入自动流程，已验证分组、遮挡判断、补绘、退稿重画和通过后的细切。封闭头盔全部通过，机械邮差仍有四组待处理。状态为**待用户确认**。

## 对象与基线

本次对照的用户原话为“先把第一步做成换张立绘也能自动跑的流程。让模型看图分组、判断哪些部位被挡住，再逐个补全，补得不合适就重画，合适了再往下细切。”复核对象是 `auto_cut.py` 的单图入口、Gemini 接口、本地分割、部件验收、细切、输出和续跑。用户要求的后续三个阶段另有规划。[需求原话](../../REQUIREMENTS.md) · [设计、框架及备忘录查阅记录](../DESIGN.md)

工作目录为 `E:\3dtest\live2d-workflow`。`git rev-parse --is-inside-work-tree` 返回 `fatal: not a git repository (or any of the parent directories): .git`。用 `Get-FileHash -Algorithm SHA256` 标识最终代码，并以各运行目录的 `run.json` 核对输入摘要。

| 文件 | SHA-256 |
| --- | --- |
| `auto_cut.py` | `d9d13fa7e8d9d6a11e606468bd772c628292a3b37c19850a75b8619609354c56` |
| `gemini_art.py` | `bef44a9d219b26b658aea3a5750dde0eb88bcccd27cab30849818c15a5d40f8b` |
| `cut_parts.py` | `bfeaddfe6807a39e375914a84b27001538a3a315394a7522534e9a2a910ce37c` |
| `test_auto_cut.py` | `b718e593f7e6e786f658a768a63f025ed7d02a84da01eef1e7047ecf0aa13534` |
| `study/postbot/source.png` | `a97e5bd912e04d0f3206662f30225b236f942228bcf7fbf7e8d9e1ffd07231b1` |
| `study/closed-helmet/source.png` | `1691e2b33953cb52fe7f6dad2206820e9f913ad0166ba34b078fd31c5ad9e2d7` |

## 方法和实测命令

从两张新原画启动，两图均没有附带角色模板、分组、人工点位、遮挡图或补绘候选。看图模型为 `gemini-3.8-flash`，绘图模型为 `gemini-3.1-flash-image`，在本机用 SlimSAM 和 OpenCV 分割、对齐。开发中保留首次识别的方案、逐稿反馈和变更后的续跑记录。控制流程的回归测试使用固定的模型应答，两张角色试验实际调用了图像与视觉服务。

下列命令在项目根目录运行，`--out` 指向各自独立的实跑结果。机械邮差先用默认上限，再在同一目录放宽至累计 8 稿。封闭头盔和邮差分别从已有进度重跑，未增加稿次。

```powershell
$rigPython = 'F:\Comfy-Desktop\ComfyUI-Installs\local\ComfyUI\.venv\Scripts\python.exe'
& $rigPython -X utf8 -u auto_cut.py study/closed-helmet/source.png --out study/closed-helmet/automatic
& $rigPython -X utf8 -u auto_cut.py study/postbot/source.png --out study/postbot/result
& $rigPython -X utf8 -u auto_cut.py study/postbot/source.png --out study/postbot/result --max-attempts 8
& $rigPython -X utf8 -m py_compile auto_cut.py gemini_art.py cut_parts.py test_auto_cut.py
& $rigPython -X utf8 -m unittest -q test_auto_cut
& $rigPython -X utf8 cut_parts.py --out .tools/legacy-stage-check
```

| 检查 | 结果和可回读证据 |
| --- | --- |
| 封闭头盔，两侧耳罩、盔壳、红色领口和头底 | 退出码 0，`方案含 5 个大部件`，`全部大部件通过，已完成细切。` 此图的方案将五组均视为最终片。头底的 `observed_px` 为 0，`inferred_px` 为 381760。中立姿势下，按二值轮廓计的外露比例 `uncovered_fraction` 为 0.0114。[预览](../../study/closed-helmet/automatic/preview.jpg) · [头底评判与测量](../../study/closed-helmet/automatic/attempts/inner_head/1/review.json) |
| 机械邮差，换图分组和门槛 | 退出码 2，`方案含 8 个大部件`，`已保存进度，待通过的部件：头部、躯干躯体、角色左腿与脚、角色右腿与脚`。帽子、包和两臂已进入正式输出，从左右臂各提取一只手，另存各臂余层。头部被服务拒绝，机身第八稿未通过，双腿等待机身。[预览](../../study/postbot/result/preview.jpg) · [进度](../../study/postbot/result/run.json) |
| 像素归属和细切回拼 | 两图已交付的图层中，保留原像素的差异、跨部件重复可见像素、同部件推测像素与可见像素重叠均为 0。机械邮差两只手分别和所在手臂的余层回拼，整张父件的 RGBA 差异均为 0。逐项读取两个 `layers.json`，均得到 `missing referenced files: []`。[头盔数值](../../study/closed-helmet/automatic/checks.json) · [邮差数值](../../study/postbot/result/checks.json) |
| 回归与旧样例 | 语法检查退出码 0。`Ran 13 tests in 1.462s`，`OK`。覆盖退稿后续跑、审图中断复用、空子片、错误方案、前层依赖、服务拒绝、像素重复、取消次数上限、透明背景、全隐藏和局部重画。旧入口输出与白发试样同名文件逐字节比较，得到 `legacy files 17 differ []`。 |

## 三轮复核发现

| 轮次、编号与级别 | 发现、证据及影响 | 修正与验证 |
| --- | --- | --- |
| 一，F01，高 | 原来的白发入口要读取事先做好的 `parts.json` 和候选，新角色无法独立开工。初次头盔方案还遗漏被盔壳完全盖住的头底 | 新入口先看整图生成分组，校验引用和坐标，再单独查看全隐藏部件。两张新图生成不同的 8 组和 5 组方案。头底在没有任何原画像素可提取时仍进入生成和审图。[头盔方案](../../study/closed-helmet/automatic/plan.json) · [邮差方案](../../study/postbot/result/plan.json) |
| 二，F02，高 | 初期肩甲混入机身线条，旧遮挡边界还会截断补绘的背带。若直接细切，子片会继承残线和断边 | 将原画可信像素与候选分别保存，允许模型圈出误归的原画区域。部分遮挡可先在原坐标移开前层，再从编辑后的图中切出整件。合成后用前层盖回、移开两种视图审图。回归验证圈定区允许重画，其他原画像素保持一致。 |
| 二，F03，中 | 部件的退稿、绘图服务拒绝和服务中断需要不同处理，否则会丢失已绘候选或继续请求遭拒的部件 | 保存逐稿输入、反馈和状态，审图中断会复用候选。服务拒绝会保留为 `provider_blocked`。邮差头部续跑未增加稿次，两条腿也未在机身退稿时提前细切。[服务原始结果](../../study/postbot/result/attempts/head/5/review.json) |
| 三，F04，高 | 对照头盔第 2 稿的旧导出与两侧耳罩，可见像素重复 30482 个。单看某个部件合成正确，仍会在移动时把同一块原画带走两次 | 依遮挡顺序与同层组件大小分配像素，续跑时检查旧输出。旧盔壳归回稿件历史，重新审图至第 4 稿通过。当次重算和最终导出检查均为 0 个重复像素。[旧盔壳原画层](../../study/closed-helmet/automatic/attempts/helmet_head/2/prior-export/visible.png) · [最终检查](../../study/closed-helmet/automatic/checks.json) |
| 三，F05，中，遗留 | 邮差机身重画第 8 稿仍多出中间一排扣子和竖缝，无法据此交付可信的机身和双腿。看图与绘图不保证对所有画风收敛 | 退稿理由、局部修补范围和候选均已保存。两只手正常导出，机身和双腿没有正式子片。保留当前未完成状态，可继续基于原画可见的双排扣检查后续稿。[第八稿评判](../../study/postbot/result/attempts/torso/8/review.json) |

## 保留问题和清理

- 头盔通过的是自动验收。蓝色头底的身份和五官完全缺乏原画依据，交付的是可摘盔检查的推测轮廓。目检仍能看到盔壳两侧的小突起、耳罩片边缘的短线。独立像素归属验证可以发现原画重复，生成模型也可能在另一层重新画出形似耳罩的部位。作为动画成品时，这些细节的美术取舍待用户确认。
- 机械邮差头部保留服务结束原因 `PROHIBITED_CONTENT`，机身和两腿的状态见上表。完全自动运行的两张新图均为机械风格，白发人物验证了旧试样的一致性；密集毛发与轻透明衣料在新入口的整体成功率仍未验证。
- 复核中修改了两个模型调用环节、本地切分与回归测试，补齐了运行说明。两个开发期邮差输出移入 `.tools/postbot-initial/` 和 `.tools/postbot-approval-trials/`，旧入口对照留在 `.tools/legacy-stage-check/`。逐稿图片保留作回查，正式清单只引用验收后的输出。本次交付在本地工作目录完成。
