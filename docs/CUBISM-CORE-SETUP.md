# Live2D Cubism Core 放置说明

本仓库**不包含** `resources/app/vendor/live2dcubismcore.min.js`（207,155 B）。
该文件是 Live2D Inc. 的专有软件，不能以 MIT 随源码仓库分发，已在 `.gitignore` 中排除。

缺少它时程序能启动，但 Live2D 画布会显示「Live2D core 未加载」并停在该提示上
（`src/renderer.js:765`）。其余功能（控制面板、输入面板、会话桥接）不受影响。

注意启动顺序：`boot()` 先读 `assets/model/manifest.json`（`src/renderer.js:758`），
再检查 Core（`:765`）。所以若**模型目录也缺失**，你看到的第一条提示会是
「manifest 加载失败」，而不是 Core 那条。两样都补齐后才会有画面。

---

## 获取

1. 打开 Live2D 官方 SDK 页面：
   https://www.live2d.com/en/sdk/download/web/
2. 下载 **Cubism SDK for Web**（任意近期版本，本项目在 5.x 上验证）。
3. 解压后取 `Core/live2dcubismcore.min.js`。
4. 复制到 `resources/app/vendor/live2dcubismcore.min.js`。

文件应以如下注释开头，用于确认拿对了文件：

```
/**
 * Live2D Cubism Core
 * (C) 2019 Live2D Inc. All rights reserved.
 * This file is licensed pursuant to the license agreement below.
 * This file corresponds to the "Redistributable Code" in the agreement.
 * https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
 */
```

校验大小：`(Get-Item resources\app\vendor\live2dcubismcore.min.js).Length` 应为 `207155`
（版本不同则大小不同，以注释头为准，不必强求字节数一致）。

---

## 备选：从 Release 压缩包提取

Release 里的成品压缩包已含该文件，可直接从
`DS鲸鱼娘桌宠-vX.Y.Z\resources\app\vendor\live2dcubismcore.min.js` 复制过来。

注意：该文件在 Release 中属于「随本程序分发」，仍受 Live2D EULA 约束。
把成品包里的 Core 单独取出用于**其他项目**，不在本项目的授权范围内，
须自行评估是否符合 Live2D EULA 的 Redistributable Code 条款。

---

## 你分发时必须做到

若你 fork 本仓库并发布自己的构建，使用 Cubism Core 时须满足：

1. **不得**把 Core 声明为 MIT 或任何开源许可证。保留其原始注释头，不要删。
2. **不得**让 Core 落入「要求公开源码或允许第三方修改」的许可证覆盖范围
   （EULA 5.3.2、6.8）。做法与本项目相同：在 `LICENSE` 里写明 carve-out。
3. **不得**用 Live2D 商标暗示官方认证或背书（EULA 5.3.1）。
   README、Release 说明里不要出现「官方」「认证」「推荐」等字样。
4. 你的程序必须对 Core 有**重要主要功能**（EULA 5.2.1）——单纯转手分发 Core 不合规。
5. 出版许可：个人或年营收低于 1000 万日元的主体属 General User，免签
   Publication License Agreement（EULA 2.2）。超过该门槛须向 Live2D 申报。
6. 若你的程序支持用户导入/切换/拖放任意模型，可能构成 **Expandable Application**
   （EULA 1.5），须事前取得 Live2D 批准。本项目只有一套固定模型，不属于此列。

EULA 全文：https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
