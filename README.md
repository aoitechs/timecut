# TimeCut — NAS 监控精华生成

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.0.0-7c6cff.svg)]()
[![Python 3.12](https://img.shields.io/badge/Python-3.12-blue.svg)](https://www.python.org/)
[![Docker](https://img.shields.io/badge/Docker-GHCR-blue.svg)](https://ghcr.io/aoitechs/timecut)

<p align="center"><img src="logo.png" width="120" alt="TimeCut Logo"></p>

跑在 NAS Docker 上的监控摄像头录像管理：循环录像、每日自动剪出「精华视频」，
浏览器里看直播、回看录像、按日历补生成缺失日期，生成结果微信通知。

> 本仓库是 [foodpm/timecut](https://github.com/foodpm/timecut) 的 fork，
> 在上游基础上持续维护，镜像由 GitHub Actions 自动构建到
> `ghcr.io/aoitechs/timecut`。

## 与上游的差异

| 能力 | 上游 | 本 fork |
| --- | --- | --- |
| 场景检测解码 | CPU 全量解码 | **VAAPI 硬件解码**（可选，失败自动回退 CPU） |
| 精华补生成 | 只能生成最近一天 | **日历点选任意日期** + 缺失列表 + 一键串行补生成 |
| 缺失自检 | 无 | 每日自检有录像无精华的日期并报警 |
| 通知 | 无 | **Server酱（微信）/ 通用 Webhook**：成功/失败/无录像/缺失提醒 |
| 界面 | 深色侧边栏面板 | **玻璃拟态桌面高密度界面**：概览三栏、日历控件、小缩略图列表、响应式收栏 |
| 性能 | — | GZip、录像统计缓存、孤儿清理节流、缩略图缓存头、静态资源 no-cache |
| 版本 | — | 语义化版本（界面与 `/api/health` 显示），tag 触发带版本号镜像 |

## 功能

- **实时画面**：go2rtc 接入 RTSP/小米流，浏览器低延迟查看（MSE）
- **循环录像**：FFmpeg 分段录制、时段/间隔规则、按天保留自动清理
- **精华剪辑**：运动检测 + YOLO 人物过滤（无人自动回退），可选大模型筛选画面价值
- **日历视图**：绿=有精华、黄=有录像未生成、灰=无录像，点选生成/播放
- **大模型日记**：每日分析运动片段生成可读日记（可选）
- **通知**：Server酱 / Webhook，配置见 [docs/通知配置.md](docs/通知配置.md)
- **Web 管理**：摄像头、录像策略、精华参数全在面板配置并持久化

## 部署

需要 Docker + Docker Compose。准备 `docker-compose.yml`、`go2rtc.yaml`、`.env`：

```yaml
services:
  go2rtc:
    image: alexxit/go2rtc:latest
    container_name: timecut-go2rtc
    restart: unless-stopped
    network_mode: host          # 小米摄像头 P2P 需要直连
    volumes:
      - ./go2rtc.yaml:/config/go2rtc.yaml
      - ./storage/go2rtc:/config
  timecut:
    image: ghcr.io/aoitechs/timecut:latest
    container_name: timecut
    restart: unless-stopped
    ports:
      - "8090:8090"
    environment:
      - TZ=Asia/Shanghai
      - DATA_DIR=/data
      - GO2RTC_URL=http://host.docker.internal:1984
    devices:
      - /dev/dri:/dev/dri       # VAAPI 硬解（无核显可删）
    volumes:
      - ./storage:/data
      - /var/run/docker.sock:/var/run/docker.sock   # go2rtc 自愈重启
    extra_hosts:
      - "host.docker.internal:host-gateway"
    env_file:
      - .env
    depends_on:
      - go2rtc
```

`.env` 关键项（完整示例见 `.env.example`）：

```ini
CAMERA_RTSP_URL=rtsp://...        # 或在 Web UI 里选 go2rtc 流
TIMECUT_FFMPEG_HWACCEL=vaapi      # 开启 VAAPI 硬解（需 /dev/dri 直通）
SERVERCHAN_SENDKEY=               # Server酱 SendKey，微信通知（可选）
NOTIFY_WEBHOOK_URL=               # 通用 Webhook（可选）
```

启动：`docker compose up -d`，浏览器打开 `http://NAS地址:8090`。

国内拉取 ghcr 慢时可用镜像站：
`docker pull ghcr.nju.edu.cn/aoitechs/timecut:latest` 后 retag 为
`ghcr.io/aoitechs/timecut:latest` 再 `up -d`。

更新：`docker compose pull timecut && docker compose up -d timecut`
（数据在 `./storage`，升级不受影响）。

## 更新日志

### v1.1.1（2026-12-19）
- 多文件并行分析（默认 4 路，`TIMECUT_ANALYZE_WORKERS` 可调）：4K 硬解单路吞吐有限，并行后整天生成时间约降至 1/4

### v1.1.0（2026-12-19）
- 瘦身版：RTSP 录制默认关（不启动录制、不做 30 秒周期全盘扫描，生成前按需扫一次），
  日记默认关且导航隐藏；两者设置里保留开关。适合「摄像机转存 + 外部整理录像 →
  timecut 只生成精华」的工作流，平时零占用
- 生成提速：scene 检测降采样（fps=2 抽帧 + 缩到 640 宽，VAAPI 路径 GPU 缩放）
- 生成可停止：界面停止按钮 + `POST /api/highlights/cancel`（终止 ffmpeg、清空补生成队列）
- 进度实时更新：概览/精华页轮询任务进度，数字与进度条自动刷新
- 概览指标卡：录制状态卡改为下次自动生成/最近精华


### v1.0.0（2026-12-19）
- 界面重做：玻璃拟态、桌面高密度概览（指标卡 + 日历 + 精华列表 + 任务状态三栏）
- 精华页日历控件：按月查看每天状态，点选生成/播放；小缩略图高密度列表
- 新增 `GET /api/highlights/calendar`、`GET /api/recordings/stats` 磁盘用量
- 版本号单一来源（`app/version.py`），界面与 `/api/health` 同步显示
- 静态资源 no-cache，升级后不再看旧界面
- 含此前 fork 全部改动：VAAPI 硬解、按日期补生成、缺失自检、
  Server酱/Webhook 通知、性能优化

## 致谢

上游项目 [foodpm/timecut](https://github.com/foodpm/timecut)，MIT 协议。
