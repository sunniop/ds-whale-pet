# 桌宠直连

## 它做什么

在 Web GUI 宿主上开一个小信箱，让本机的桌面宠物（DS 鲸鱼娘）能命令 Harness 开新会话：

- `GET /pet-link/workspaces` — 列出全部工作区（id、标题、路径、会话数）。
- `POST /pet-link/open` — 请求在指定工作区开一个新会话。
- `GET /pet-link/pending` — 浏览器半边轮询此接口，取走请求后调用 `uiWorkspace.openWorkspace`。

服务端只监听回环地址；前两个接口要求 `x-pet-token` 请求头，随机令牌与宿主地址在宿主启动时写入 `~/.dsh/pet-link.json`，宿主退出即删除。

## 怎么用

1. 安装并启用本 bundle（宿主重启后生效）。
2. 桌宠读取 `~/.dsh/pet-link.json` 得到 `origin` 与 `token`。
3. 桌宠 `GET {origin}/pet-link/workspaces`，列出工作区供用户选择。
4. 桌宠 `POST {origin}/pet-link/open`，body 为 `{"workspaceId":"..."}`。
5. 页面在 1 秒内接走请求，导航到该工作区的新空白会话。

## 限制

- 只支持回环访问：远端机器无法使用。
- 令牌按宿主进程生成，宿主重启后桌宠必须重新读取交接文件。
- 请求是一次性的：页面若在两次轮询之间崩溃，请求丢失，桌宠需重发。
- 会话在所选工作区的空白会话上打开，因此会回到该空白会话中未发送的草稿。
