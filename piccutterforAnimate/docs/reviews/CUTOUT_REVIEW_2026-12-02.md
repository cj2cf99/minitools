# 自动切图与遮挡补全试样复核

日期为 2026-12-02（东京）。状态为 **待用户确认**。结论为 **有条件通过，限当前单图试样**。

## 对象与基线

原始目标为个人控制角色、先做自动切图。用户进一步指定了先按语言分组、补全被挡住的头和手、生成原画完全看不见的身体，再细切。验收对照 [需求原话](../../REQUIREMENTS.md) 和 [第一阶段设计](../DESIGN.md)。本次仅验收单图切分、补绘来源管理及可检查性。

本地目录未初始化 Git。运行 `git rev-parse --is-inside-work-tree` 返回 `fatal: not a git repository (or any of the parent directories): .git`。以下 SHA-256 由 PowerShell 的 `Get-FileHash -Algorithm SHA256` 取得。

| 文件 | SHA-256 |
| --- | --- |
| 原画 `study/silver-twin/source.png` | `1539ad074226d257ceffcc3d5423edc8079674ebeb7884fad7dfc21e0bd1900d` |
| 旧 PSD，历史对照 | `586cd6fa67a9c2107571a9b95a68357fe55a7c89f4f371c11ca8385fe701d1f1` |
| SlimSAM 权重 | `b0ee221e3d33935807a820c157fec81a537b3b9979edc88b148a8dae8bbdd5d2` |
| `cut_parts.py` | `1e7f93f85718bd78dc88134544f3ab3d134db2b12e9dfd6f0918ec324fa84aeb` |
| `study/silver-twin/parts.json` | `d138a051f28ab1f2672330f998de3e286fc892c12c4f036daa758d460b6d3c7c` |
| `study/silver-twin/check_pilot.py` | `7322ca98eea5613c3ada392c108fc93ea31492c69e2f2d8fe81610bedff808f9` |

## 方式与实测

从原图局部单独生成了头、右手、躯干三张透明候选，检查输入裁区、模型输出和叠图；运行分割、细切、像素回拼、遮指对照、三档姿态遮挡检查。手的原貌只参与事后验收。衣下身体没有真值，以接点、衣片和姿势评估候选。所有结果使用本机文件，查看原图、补绘后头底、衣片及对照拼图完成目检。

实际执行的重跑命令如下。切图和样例检查均返回退出码 0。

```powershell
& 'F:\Comfy-Desktop\ComfyUI-Installs\local\ComfyUI\.venv\Scripts\python.exe' -X utf8 cut_parts.py
& 'F:\Comfy-Desktop\ComfyUI-Installs\local\ComfyUI\.venv\Scripts\python.exe' -X utf8 'study\silver-twin\check_pilot.py'
```

最终切图程序输出摘录（非零透明度像素数）：

```text
hair-front: 75237 observed, 0 inferred
head: 25740 observed, 66930 inferred
dress: 144934 observed, 0 inferred
hand-right: 4043 observed, 1438 inferred
torso: 0 observed, 84720 inferred
```

检查数值原样保存在 [checks.json](../../study/silver-twin/result/checks.json)。PNG 读取核对得到 `head-guide.png original crop OK`、`torso-guide.png original crop OK`、`hand-original.png original crop OK`。三张候选均为 `RGBA (1254, 1254) (0, 255)`。Pillow 回读动图得到 `frames 20 size (600, 344) loop 0`。导览、设计和需求文档中的本地相对链接已核对。

## 复核记录

| 轮次与编号 | 发现、影响及对照依据 | 处理与实测 |
| --- | --- | --- |
| 第一轮 F01，中 | 头发的原始分割带入部分脸颊，头底有刘海线，抽出的皮肤随头发移动。与可独立活动的大部件要求冲突 | 在原画上用 GrabCut 吸附边缘，并扣除前发；保留独立透明图层，便于单看检查 |
| 第一轮 F02，中 | 手的候选在已知挡板外会出现第二条腕部边缘。与保住原图可见形态的要求冲突 | 在这个有真值的试验中将补绘严格限制在挡板内，检查原画和生成的像素没有重叠 |
| 第二轮 F03，中 | 扣除刘海后，露出的额头仍残留细线。固定衣片时，躯干在 0° 外露 1228 像素，其中一条连通区域有 1193 像素，位置与黑色腰带重合 | 圈出带发丝的额头交界作为补绘区，保留原眼和脸；利用腰带上下连续衣片补回断口。复测时额头无原先的刘海轮廓，0° 显露降至 0 |
| 第三轮 F04，低 | 分割实验与实际交给模型的手部参考图使用了略有差别的蓝灰色，会影响可复现性 | 将实际挡板 RGB 记录到方案，加入参考图逐像素检查；复跑后 `hand_guide_mismatches_px` 为 0 |
| 第三轮，结果与范围 | 除当轮参考图校正外，保留的原画像素全数一致。头底分成两眼和余层后，子片重叠、重建像素差均为 0 | 运行原命令核对五个部件，并对照用户指定的四阶段。试样仅使用一个切图脚本和一个样例验收脚本；完整绑定和动作库留在后续阶段 |

## 美术判断与遗留

- 头部在移走刘海后有完整额头。耳朵到脸颊交界还可看到小段接线，极近距离露耳时要重新选取局部边缘。两瞳用于对齐，拟合残差为 0 仅描述这对锚点。
- 手指遮挡区域中，原画参考轮廓 1196 像素，生成轮廓 1336 像素，交集 1032，合并区域 1500，交并比为 0.688。原画参考轮廓由验收脚本独立提取。指尖弯曲和长度有偏差，精确复原手势仍待选择或重绘。
- 躯干所有像素均来自生成。静止时完全在裙层内。固定衣片时，绕腰转 −15° 外露 1493 像素（约 1.8%），+15° 外露 1662 像素（约 2.0%），按透明度 128 二值化计数。三个肩腰接点的最大拟合残差为 10.13 像素。静止造型可供试用，身体转动时仍需核对衣服跟随及侧缘轮廓。
- 跨角色自动生成语义方案、自动调用补绘服务、整套参数绑定及正式独立动作库均未测试。本次已实际用会话看图和 ImageGen 生成该样例，命令行从保存的方案与候选开始。
- 复核期间修改了切图算法、样例和检查程序。中间分割、边缘诊断图和早期 PSD 复现放在忽略目录 `.tools/` 与 `trial/` 以供对照；最终成品集中在 `study/silver-twin/result/`。临时 HTTP 预览进程已关闭。
