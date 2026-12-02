# piccutterforAnimate 命名与归属复核

2026-12-02（东京）。结论为**通过**，状态为**待用户确认**。

用户要求“这个项目叫做 piccutterforAnimate ,归属minitools项目下”。复核范围为目录归属、大小写、需求与设计文档、父项目入口和迁入后的本机可运行性。[需求原话](../../REQUIREMENTS.md) · [项目说明](../../README.md)

## 基线和变更

父项目 `G:\selftool\minitools` 的 `package.json` 标识为 `minitools`，README 标题为「饰品铺子」。归入时父项目 `main` 的提交为 `1a51a61bc7e196d1eb46be523f55a1e4cf0f671b`。父项目 README 的 SHA-256 从 `1a086c777b98b00e797d0a4a42d5981ea4165d5f2f9a5fd8785d9951c00ea55d` 变为 `75eb23a82104bbb1cc201b5896db09d6bf411ff3724c5f0c5e2c80e4ad0559b2`。

| 发现 | 影响和处理 | 验证 |
| --- | --- | --- |
| N01，中。原切图试验目录位于 `E:\3dtest\live2d-workflow`，名称和归属未体现在文档 | 在实际父项目下建立 `piccutterforAnimate/`，加入代码、模型权重、历史样例和文档，统一说明标题并保存用户原话 | 对 362 个迁入文件逐个比较 SHA-256，全部一致，合计 144717853 字节。切图入口摘要为 `d9d13fa7e8d9d6a11e606468bd772c628292a3b37c19850a75b8619609354c56` |
| N02，低。旧链接指向试验目录，父项目中也缺少入口 | 在父项目 README 的「本地工具」增加相对子项目链接，并在旧 README 标出正式工作位置 | 父项目入口回读 `ParentREADME : True`。迁入时五份项目文档的 33 个本地文件链接均可打开 |

## 实测与清理

从新目录的绝对路径运行以下命令，退出码均为 0。

```powershell
$rigPython = 'F:\Comfy-Desktop\ComfyUI-Installs\local\ComfyUI\.venv\Scripts\python.exe'
& $rigPython -B -X utf8 'G:\selftool\minitools\piccutterforAnimate\auto_cut.py' --help
& $rigPython -B -X utf8 'G:\selftool\minitools\piccutterforAnimate\test_auto_cut.py' -q
```

帮助首行为 `usage: auto_cut.py [-h] [--out OUT] [--max-attempts MAX_ATTEMPTS]`。回归输出 `Ran 13 tests in 1.266s`、`OK`。在新目录回读了 SlimSAM 权重、头盔与机械邮差的结果预览，以及白发试样的 PSD。此次工作只调整项目归属和说明，上轮真实服务的逐稿结果随工程保留，本次未重新调用绘图服务。

原工作区保留作历史存档，早期工具缓存继续存放在原目录的 `.tools/`。复核结束时，命名、父项目入口和可运行性方面无遗留问题。切图算法的既有美术限制见[上一轮复核](AUTO_CUT_REVIEW_2026-12-02.md)。
