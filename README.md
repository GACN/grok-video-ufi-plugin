# Grok Video UFI Plugin

随身 WiFi / UFI-TOOLS 用的 Grok 视频生成插件，以及可独立运行的本地网页服务。

这个项目包含两部分：

- `Grok视频生成API插件.txt`：可上传到 UFI-TOOLS 插件管理器的单文件插件。
- `index.html` + `server.py`：Grok 图生视频网页工作台和本地 API 转发服务。

## 功能

- 在 UFI-TOOLS 主页显示一个可折叠的 `Grok视频生成` 插件栏。
- 插件内置安装、启动、重启、停止、打开页面、开机自启、日志、卸载。
- 生成视频时调用上游 OpenAI 风格视频接口，默认 API 地址为 `https://api.kegeai.top/v1`。
- 图片先上传到图床，再把公网图片 URL 传给视频生成接口。
- 查询到视频结果后，可下载视频到路由器本地保存目录。
- 保存目录可配置，默认优先自动检测内存卡/外置存储，例如 `/sdcard/GrokVideoLocal`、`/mnt/media_rw/*/GrokVideoLocal`，找不到才回退到 `/data/grok_video_local/downloads`。

## UFI-TOOLS 安装

1. 打开随身 WiFi 后台的 UFI-TOOLS 插件管理器。
2. 上传 `Grok视频生成API插件.txt`。
3. 刷新后台首页，展开 `Grok视频生成`。
4. 点 `安装/修复Grok`。
5. 点 `自动检测存储` 或 `保存位置` 设置视频保存目录。
6. 点 `启动Grok`，再点 `打开页面`。

如果改了保存位置，点一次 `重启Grok` 后生效。

## 本地运行

在普通 Python 环境中也可以直接运行：

```bash
cd /storage/emulated/0/Music/GrokVideoLocal
sh start.sh
```

浏览器打开：

```text
http://127.0.0.1:8787
```

## 重新生成插件

修改 `index.html`、`server.py` 或插件安装逻辑后，运行：

```bash
node build_ufi_plugin.js
```

会重新生成：

```text
Grok视频生成API插件.txt
```

## 保存位置

插件会在路由器上写入：

```text
/data/grok_video_local/download_dir
```

这个文件记录视频保存目录。服务启动时会读取它，也可以通过插件里的 `保存位置` 按钮修改。

## 安全说明

- API 密钥只保存在浏览器 `localStorage`，不会写进服务端文件。
- 日志会隐藏常见 API key 和 Bearer token。
- 仓库不包含真实后台密码、API 密钥或生成的视频文件。

## 文件说明

- `index.html`：视频生成网页界面。
- `server.py`：本地 HTTP 服务，负责图片上传、创建任务、查询任务、下载视频。
- `start.sh`：本地启动脚本。
- `build_ufi_plugin.js`：把网页、服务和安装脚本打包成 UFI-TOOLS 单文件插件。
- `Grok视频生成API插件.txt`：生成后的插件文件。
- https://github.com/aigem/ComfyUI_KuAi_Power 参考这个开源项目 然后API的地址是https://api.kegeai.top/v1 挺便宜的，这个网站。
