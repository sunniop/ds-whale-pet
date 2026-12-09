# 模型素材放置说明

本仓库**不包含** Live2D 模型素材。仓库里的 `resources/app/assets/model/` 是空的，
且已被 `.gitignore` 排除。没有素材时程序能启动，但会显示「Live2D core 未加载」
或模型加载失败提示，不会崩溃（`src/renderer.js:765` 有降级分支）。

想在本仓库源码基础上跑起来，按下面任一方式补齐。

---

## 方式 A：从 Release 压缩包提取（推荐，素材已授权）

1. 打开本仓库的 Releases 页面，下载最新的 `DS鲸鱼娘桌宠-vX.Y.Z.zip`。
2. 解压，进入 `resources\app\assets\model\`。
3. 把整个 `model` 文件夹复制到本仓库的 `resources\app\assets\model\`。
4. 目录结构应如下（共 59 个文件，约 3.9 MB）：

```
resources/app/assets/model/
├── c_0120.cdi3.json          28,364 B
├── c_0120.moc3            2,119,552 B
├── c_0120.physics3.json      38,775 B
├── manifest.json              8,186 B
├── pet.model3.json            5,066 B
├── exp/        44 个 .json（e01.json … e44.json）
├── motion/      8 个 .json
│   ├── aidale.json
│   ├── idle.json
│   ├── ketchup.json
│   ├── open.json
│   ├── paopao.json
│   ├── selfie.json
│   ├── selfie_quick.json
│   └── spray.json
└── textures/
    ├── texture_00.png     1,768,051 B
    └── texture_01.png        90,177 B
```

5. 校验：`Get-ChildItem resources\app\assets\model -Recurse -File | Measure-Object Length -Sum`
   应得到 `Count : 59`，`Sum : 4110111`（±0）。

素材的使用受 `LICENSE-MODEL.txt` 约束：免费、非商业、保留三方署名。

---

## 方式 B：从上游素材页获取

素材的署名链是 **上善无形（角色原作）→ ZipZipPipe（二创）→ 氵六青（皮套）**，
上游公开页标注 CC BY-NC-SA 4.0：

https://github.com/a8chann/dsh-pet-live2d/blob/053f0837284c4997634842e77906c083b060f9d1/dsh-live2d-pet/README.md

从上游取得的素材，须自行确认文件名与本项目 `pet.model3.json` 中的引用一致
（模型文件名固定为 `c_0120`，含 44 个表情、8 组动作、2 张纹理）。
若上游文件名不同，需要同时改 `pet.model3.json` 与 `manifest.json` 中的路径。

**注意**：本项目对素材的授权来自氵六青针对本程序的个别同意，不能反过来
当作你从上游取用素材的授权依据。从上游取用时，你与上游权利人之间是另一层关系，
须遵守 CC BY-NC-SA 4.0。

---

## 方式 C：换成你自己的模型

本程序不限定必须用这套素材。换成自有 Live2D 模型（Cubism 4 格式）时：

1. 把模型文件放进 `resources/app/assets/model/`。
2. 改 `resources/app/assets/model/pet.model3.json`，使 `FileReferences.Moc`、
   `Textures`、`Motions`、`Expressions`、`Physics` 指向你的文件。
3. 若表情数量不是 44 或动作组不是这 8 个，需同步改 `src/renderer.js` 中读取
   `manifest.json` 的逻辑与 `src/panel.js` 的表情/动作列表。
4. 换成自有模型后，`LICENSE-MODEL.txt` 不再适用于你的模型，请自行替换该文件。

---

## 排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 提示「Live2D core 未加载」 | 缺 `vendor/live2dcubismcore.min.js` | 见 `CUBISM-CORE-SETUP.md` |
| 提示模型加载失败，控制台报 404 | `model/` 目录缺失或文件名不符 | 核对上面的目录结构与 `pet.model3.json` |
| 模型显示但一片白 | 缺 `textures/texture_00.png` | 补齐纹理 |
| 模型显示但不动 | `motion/` 缺失或 `pet.model3.json` 里 `Motions` 为空 | 补齐动作文件 |
