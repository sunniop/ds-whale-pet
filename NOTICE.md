# NOTICE — DS鲸鱼娘桌宠

## 程序

本程序（Electron 主进程、控制面板、输入面板、`dsh-pet-link` / `dsh-session-memory` 两个插件、构建脚本）由发布者自行编写。

## Live2D 模型素材

- 皮套素材作者：**氵六青**
- 使用范围：已获作者同意，用于本桌宠的个人使用与分发
- 角色原作与二创来源如涉及其它作者，请以素材原始发布页的标注为准
- 该同意为个别授权，**不构成对下游二次分发者的再授权**。若你将本包内的模型素材单独提取并另作他用，请自行联系原作者确认

## 第三方组件

| 组件 | 版本 | 许可 |
|---|---|---|
| Electron | 33.4.11 | MIT |
| PIXI.js | 7.4.2 | MIT |
| pixi-live2d-display (Cubism 4) | 0.4.0 | MIT |
| Live2D Cubism Core | — | Live2D Inc. 专有软件，Redistributable Code |

`vendor/live2dcubismcore.min.js` 为 Live2D Inc. 的专有软件，其文件头标注为 Redistributable Code，随应用再分发的条款见：

https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html

## 运行时数据

窗口位置、端口令牌、API Key、调试日志一律存于 `%APPDATA%\ds-whale-pet\pet-data`，不写入程序目录，也不会随本包分发。
