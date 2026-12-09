# NOTICE — DS鲸鱼娘桌宠（应用内副本）

本文件随程序分发，位于 `resources/app/NOTICE.md`。与仓库根目录的 `NOTICE.md` 内容一致。

## 1. 程序本体

Electron 主进程、渲染进程、控制面板、输入面板、构建脚本，以及
`vendor/dsh-pet-link`、`vendor/dsh-session-memory` 两个 DSH 插件，
由本程序发布者自行编写，以 **MIT License** 发布。

## 2. Live2D 模型素材

- 皮套素材作者：**氵六青**
- 角色原作：**上善无形**
- 二创：**ZipZipPipe**
- 上游公开页标注：**CC BY-NC-SA 4.0**

本程序对素材的使用已获 **氵六青** 同意，范围限「随本程序免费公开分发」。

- 禁止商业使用（付费下载、捆绑销售、广告变现、企业内部分发）。
- 必须保留三方署名。
- 修改后公开须以 CC BY-NC-SA 4.0 发布。
- 不得单独提取素材再分发。
- 该同意为个别授权，不构成对下游的再授权。

## 3. Live2D Cubism Core

`vendor/live2dcubismcore.min.js`

```
Live2D Cubism Core
(C) 2019 Live2D Inc. All rights reserved.
This file is licensed pursuant to the license agreement below.
This file corresponds to the "Redistributable Code" in the agreement.
https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
```

Live2D Inc. 专有软件，**不是 MIT**，不得以 MIT 或其他开源许可证声明。

## 4. 其他第三方组件

| 组件 | 版本 | 许可证 | 版权 |
|---|---|---|---|
| Electron | 33.4.11 | MIT | © Electron contributors；© 2013-2020 GitHub Inc. |
| PIXI.js | 7.4.2 | MIT | © PIXI.js contributors |
| pixi-live2d-display (Cubism 4) | 0.4.0 | MIT | © 2020 Guan |

Electron 的 MIT 与 Chromium 第三方组件清单见本目录同级
`LICENSE` 与 `LICENSES.chromium.html`，请勿删除。

## 5. 运行时数据

窗口位置、端口令牌、API Key、调试日志存于 `%APPDATA%\ds-whale-pet\pet-data`，
不写入程序目录。本程序除调用 `https://api.deepseek.com` 外不向第三方服务器发送数据。
