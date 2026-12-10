# DS鲸鱼娘桌宠

一只常驻桌面的 Live2D 鲸鱼娘，通过 [DeepSeek Harness](https://github.com/deepseek-ai) 的插件机制
与你的编码会话联动：会说话、会换表情、会跟着会话状态动。

Windows x64，免安装，解压即用。

---

## 下载

成品在 **Releases** 页面，不在仓库里（仓库只放源码，见下方「为什么不把模型放进仓库」）。

- 下载 `DS鲸鱼娘桌宠-vX.Y.Z.zip`（约 113 MB）
- 解压到任意目录（不要放在 `Program Files` 下，避免权限问题）
- 双击 `DS鲸鱼娘桌宠.exe`

首次启动会在 `%APPDATA%\ds-whale-pet\pet-data` 建数据目录，存窗口位置、端口令牌与配置。

---

## 功能

- **桌面常驻**：无边框透明窗口，置顶但不抢焦点，可拖拽，右键菜单收起/退出。
- **44 个表情**、**8 组动作**（`idle`、`paopao`、`selfie`、`ketchup`、`spray`、`open`、`aidale`、`selfie_quick`）。
- **控制面板**：调模型缩放、透明度、置顶、开机自启，手动触发表情与动作。
- **输入面板**：直接对桌宠说话，回复走 DeepSeek API。
- **会话联动**：内置两个 DSH 插件（`dsh-pet-link` 2.1.2、`dsh-session-memory` 0.1.0），
  把 DSH 会话的思考/工具调用/完成状态推给桌宠，桌宠据此换表情与气泡。
- **单实例**：重复启动会激活已有窗口，不会开出第二只。

网络：除调用 `https://api.deepseek.com` 外，不向任何第三方服务器发送数据。

---

## 源码构建

```powershell
# 需要 Node.js 18+
npm install
npm start          # 开发运行

# 打包
npm run build
```

前置条件（两样东西不在仓库里，必须自己补）：

1. `resources/app/vendor/live2dcubismcore.min.js` — 见 [docs/CUBISM-CORE-SETUP.md](docs/CUBISM-CORE-SETUP.md)
2. `resources/app/assets/model/` — 见 [docs/MODEL-SETUP.md](docs/MODEL-SETUP.md)

两者都缺失时程序仍能启动，只是没有 Live2D 画面。

### 目录结构

```
resources/app/
├── src/                      主进程、渲染进程、控制面板、输入面板
│   ├── main.js               Electron 主进程（窗口、托盘、IPC、单实例）
│   ├── preload.js            渲染进程预加载
│   ├── index.html            桌宠窗口
│   ├── renderer.js           Live2D 渲染与表情/动作调度
│   ├── style.css
│   ├── panel.html/.js/.css   控制面板
│   ├── panel-preload.js
│   ├── compose.html/.js/.css 输入面板
│   └── compose-preload.js
├── vendor/
│   ├── pixi.min.js                PIXI.js 7.4.2（MIT）
│   ├── cubism4.min.js             pixi-live2d-display 0.4.0（MIT）
│   ├── live2dcubismcore.min.js    Live2D Cubism Core（专有，不进仓库）
│   ├── dsh-pet-link/              DSH 插件：会话 → 桌宠
│   └── dsh-session-memory/        DSH 插件：会话记忆
└── assets/model/                  Live2D 素材（CC BY-NC-SA 4.0，不进仓库）
```

---

## 为什么不把模型放进仓库

两样东西被 `.gitignore` 排除，原因不同：

**Live2D Cubism Core** 是 Live2D Inc. 的专有软件。它的 EULA（5.3.2、6.8）禁止把
Redistributable Code 置于「要求公开源码或允许第三方修改」的许可证之下。本仓库以 MIT
发布源码，所以 Core 不能进仓库。这不影响你使用——从 Live2D 官网下载即可。

**模型素材** 的授权来自皮套作者 **氵六青** 的个别同意，范围是「随本程序免费公开分发」，
不是「以源码仓库形式公开再分发」。放进公开仓库会让任何人对素材任意 fork，超出同意范围。
打包进 Release 压缩包仍属「随本程序分发」，在范围内。

---

## 授权

| 范围 | 许可 |
|---|---|
| 程序源码（`src/`、`vendor/dsh-*`、构建脚本） | **MIT**，见 [LICENSE](LICENSE) |
| Live2D 模型素材 | **CC BY-NC-SA 4.0** + 氵六青个别授权，见 [LICENSE-MODEL.txt](LICENSE-MODEL.txt) |
| Live2D Cubism Core | Live2D Proprietary Software License Agreement，见 [NOTICE.md](NOTICE.md) §3 |
| PIXI.js、pixi-live2d-display | MIT，见 [NOTICE.md](NOTICE.md) §4 |
| Electron | MIT + Chromium 第三方组件，见 Release 包内 `LICENSES.chromium.html` |

**`LICENSE` 里的 MIT 不覆盖模型素材与 Cubism Core。** 逐条范围说明在 `LICENSE` 末尾的
SCOPE 段与 [NOTICE.md](NOTICE.md)。

素材署名：**氵六青**（皮套）、**上善无形**（角色原作）、**ZipZipPipe**（二创）。

### 你可以做什么

- fork 源码、改代码、自己构建 —— MIT 允许，保留版权声明即可。
- 免费分享你的修改版 —— 可以，但模型素材仍须遵守非商业与署名要求。

### 你不可以做什么

- **商业使用**。付费下载、捆绑销售、广告变现、企业内部分发，均超出模型素材授权范围。
- **单独提取素材再分发**。不得把模型、纹理、Core 单独打包上传到素材站或模型站。
- **暗示官方认证**。不得使用 Live2D 商标暗示本程序获 Live2D Inc. 官方认可或推荐。

---

## 已知限制

- 仅 Windows x64。macOS / Linux 未测试。
- 模型只有一套，不支持导入或切换。想换模型见 [docs/MODEL-SETUP.md](docs/MODEL-SETUP.md) 方式 C。
- 依赖 DeepSeek API Key，需自行在控制面板填写。
- 未做代码签名，SmartScreen 可能提示「未知发布者」。

---

## 致谢

- 角色原作：[上善无形](https://github.com/a8chann/dsh-pet-live2d)
- 二创：ZipZipPipe
- 皮套：[氵六青]
- 渲染：[pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) by Guan
- 运行时：[Electron](https://www.electronjs.org/)
