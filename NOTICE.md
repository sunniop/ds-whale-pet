# NOTICE — DS鲸鱼娘桌宠

本文件是授权声明的唯一权威来源。任何二次分发、fork、打包都必须保留本文件。

---

## 1. 程序本体

本程序（Electron 主进程、渲染进程、控制面板、输入面板、构建脚本，以及
`vendor/dsh-pet-link`、`vendor/dsh-session-memory` 两个 DSH 插件）由**本仓库发布者自行编写**，
以 **MIT License** 发布，全文见 `LICENSE`。

MIT 只覆盖上面这些源码。仓库里还有两样东西**不是 MIT**，见 §2 与 §3。

---

## 2. Live2D 模型素材

| 项 | 内容 |
|---|---|
| 皮套素材作者 | **氵六青** |
| 角色原作 | **上善无形** |
| 二创来源 | **ZipZipPipe** |
| 上游公开页标注 | **CC BY-NC-SA 4.0** |
| 本仓库内的实际授权 | 发布者已获 **氵六青** 同意，用于本桌宠的**免费公开分发**；全文见 `LICENSE-MODEL.txt` |

要点：

- 模型**不通过本仓库分发**。仓库里没有 `resources/app/assets/model/`，
  用户需按 `docs/MODEL-SETUP.md` 自行放置素材。
- 模型**不是 MIT**，也**不能**并入 MIT。任何 fork 都必须把模型当作独立作品处理。
- **禁止商业使用**。接赞助、付费下载、捆绑销售、企业内部分发，均超出本授权范围。
- **必须署名**：氵六青（皮套）、上善无形（原作）、ZipZipPipe（二创）。
- **相同方式共享**：若你修改了模型并公开，须以 CC BY-NC-SA 4.0 发布。
- 氵六青的同意是**个别授权**，不构成对下游的再授权。你若要把素材另作他用，
  请自行联系原作者确认，不要以本文件作为依据。

---

## 3. Live2D Cubism Core

`resources/app/vendor/live2dcubismcore.min.js`（约 207 KB）是
**Live2D Inc. 的专有软件**，文件头自带：

```
Live2D Cubism Core
(C) 2019 Live2D Inc. All rights reserved.
This file is licensed pursuant to the license agreement below.
This file corresponds to the "Redistributable Code" in the agreement.
https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
```

它不是 MIT，**也不能以 MIT 发布**。适用条款：

- 适用协议：Live2D Proprietary Software License Agreement（Version 2.1，2025-02-03 修订）
  https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
- 该文件属协议 1.15 定义的 **Redistributable Code**，允许随 Derivative Work 原样再分发（5.1、5.2.4）。
- 协议 5.3.2 与 6.8 禁止把 Redistributable Code 置于「要求公开源码或允许第三方修改」的
  许可证之下。**MIT 不强制公开源码，本身不落入该禁止范围**，但前提是必须把 Core 明确排除在
  MIT 声明之外——这正是本文件与 `LICENSE` 的 SCOPE 段在做的事。
- 协议 5.2.1 要求 Derivative Work 必须「添加使用该代码的重要主要功能」。本程序用 Core
  渲染 Live2D 模型并驱动 44 个表情 / 8 组动作，满足该条件。
- 协议 5.3.1 禁止在未签 Publication License Agreement 的情况下使用 Live2D 商标暗示官方认证。
  本仓库的描述、README、Release 说明**不得**出现「官方」「认证」「推荐」等字样。
- 出版许可：发布者为个人、年营收低于 1000 万日元，依协议 2.2 属 **General User**，
  免签 Publication License Agreement。若年营收超过 1000 万日元，须在次次月底前向 Live2D 申报
  并追溯签约。
- 本程序只有一套固定模型，不支持导入 / 切换 / 拖放，不属于协议 1.5 的
  **Expandable Application**，无需事前申请批准。

**本仓库不分发 Core。** 用户需按 `docs/CUBISM-CORE-SETUP.md` 自行从 Live2D 官网获取。

---

## 4. 其他第三方组件

| 组件 | 版本 | 许可证 | 版权 |
|---|---|---|---|
| Electron | 33.4.11 | MIT | © Electron contributors；© 2013-2020 GitHub Inc. |
| PIXI.js | 7.4.2 | MIT | © PIXI.js contributors |
| pixi-live2d-display (Cubism 4 build) | 0.4.0 | MIT | © 2020 Guan |

`vendor/pixi.min.js` 与 `vendor/cubism4.min.js` 以**未修改的原样**随包分发，
其 MIT 全文如下：

```
MIT License

Copyright (c) 2020 Guan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Electron 的 MIT 与 Chromium 第三方组件清单随 Release 压缩包内的
`LICENSE` 与 `LICENSES.chromium.html` 一并提供，请勿删除。

---

## 5. 运行时数据

窗口位置、端口令牌、API Key、调试日志一律存于 `%APPDATA%\ds-whale-pet\pet-data`，
不写入程序目录，也不随本包分发。本程序除调用 `https://api.deepseek.com` 外不向任何
第三方服务器发送数据。
