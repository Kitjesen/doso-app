# DOSO UWB 人体跟随通用工程包（多机复用 & OTA 集成指南）

> 当前版本：`0.1.0`（源自四号机 `thunder4` 实机调优定版）  
> 核心思路：**与 `doso-brainstem` 底层零耦合**，只通过本地 gRPC `:13145`（`AcquireControl` + `WalkChecked`）和 HTTP `:5060` 对接，可无缝复用到任何搭载 **RK3588** 或 **RDK S100P** 的 DOSO 机器狗。

---

## 一、备份目录清单

```text
E:\Thunder\doso-uwb-follow\
├── VERSION                                  # 工程版本号 (0.1.0)
├── README_多机部署与OTA集成指南.md            # 本文档
├── robot/                                   # 通用版板端代码（已去掉单机序列号/标签硬编码）
│   ├── uwb_reader.py                        # BU04-Kit 串口采集（pyserial / Linux termios 双模）、防飞点滤波、断流重捕获
│   ├── follower_controller.py               # 融合跟随控制器（加速度限幅 + PDOA 相位卷绕方向锁）
│   ├── brainstem_client.py                  # :13145 轻量 gRPC 租约客户端（零 proto 编译依赖）
│   ├── uwb_follow_server.py                 # 20Hz 控制环 + :5060 JSON API（/health & /status 含 ok/version）
│   ├── config/
│   │   └── uwb_config.thunder4.json         # 四号机实测通过参数快照（max_vx=0.8, invert_angle=true）
│   ├── deploy/
│   │   ├── 99-doso-uwb.rules                # 通用 udev 规则（按 0483:5740 绑定 /dev/uwb 并按需拉起服务）
│   │   ├── doso-uwb-follow.service          # systemd 服务模板（按需触发：ConditionPathExists=/dev/uwb + BindsTo=dev-uwb.device）
│   │   ├── install_on_robot.sh              # 新狗一键部署脚本（自动找带 grpc 的 Python）
│   │   └── pair_bu03_bu04.py                # 桌面一键配对新购 BU03-Kit + BU04-Kit 工具
│   └── tests/
│       └── test_uwb_follow.py               # 7 项核心单元测试（含防飞点与相位翻转方向锁）
├── voice-patch/
│   └── usb_bridge_esp32_vid_only.patch      # 防止 doso-voice 误抢 UWB /dev/ttyACM0 的关键补丁
└── app/
    ├── DOSO-UWB-Follow-android.apk          # 共存版 Android 安装包（com.doso.robot.localtest）
    ├── doso-app-uwb-follow.diff             # 基于 doso-app-main 的已修改文件补丁
    └── src/                                 # App 新增源码文件备份
        ├── uwbFollow.ts
        ├── useUwbFollow.ts
        ├── UwbFollowPanel.tsx
        └── uwb-follow-service.test.mjs
```

> **源码分支保留**：完整 App 改动同时保存在 `E:\Thunder\doso-app-main` 的 **`feat/uwb-follow`** 分支（未推送远程、未触碰 `doso-app-0842be3`）。

---

## 二、迁移到任意新机器狗的标准 4 步流程

### 第 1 步：桌面配对新购的 `BU03-Kit` + `BU04-Kit`（约 1 分钟）
把新买的 `BU03-Kit` 和 `BU04-Kit` 的 **`TTL` 口** 同时插到电脑上，运行：
```powershell
python E:\Thunder\doso-uwb-follow\robot\deploy\pair_bu03_bu04.py COMx COMy
```
脚本会自动识别哪块是 `BU03` / `BU04`，一键完成 `PDOA` 模式切换、角色设定、绑定 `KList`、`AT+FILTER=1`、`AT+USER_CMD=0`（JSON）及 `AT+SAVE` 掉电保存，并打印出标签短地址 `a16`（如 `051F`）。

### 第 2 步：装机与物理朝向红线
* **`BU04-Kit`（基站）**：垂直立装在机头正前方非金属支架上（**禁用碳纤维打印件！**），背面**两个金色菱形天线一左一右水平并排、正朝机器狗前方**；
* **接线**：线插 `BU04-Kit` 的 **`USB` 口**（不是 `TTL` 口！）→ 机器狗主板的 USB 口；
* **`BU03-Kit`（随身标签）**：`TTL` 或 `USB` 任意一口供电即可（若用充电宝，务必开启小电流模式防止自动休眠）。

### 第 3 步：一键部署到新机器狗
1. **务必先检查 `doso-voice` 防抢串口补丁**：若该机器狗部署了 `doso-voice`，请先合入 [usb_bridge_esp32_vid_only.patch](./voice-patch/usb_bridge_esp32_vid_only.patch) 并重启 `doso-voice-audio.service`，防止未插 ESP32 时盲开 `/dev/ttyACM0` 抢占 UWB。
2. 将 `robot/` 文件夹上传至目标机器狗（如 `/tmp/uwb-robot`），执行：
```bash
sudo bash /tmp/uwb-robot/deploy/install_on_robot.sh
# 若现场多套 UWB 同频运行，可加第二个参数显式锁定本狗标签短地址：
# sudo bash /tmp/uwb-robot/deploy/install_on_robot.sh 051F
```
脚本会自动查找带 `grpc` 的 Python 解释器、写入 `/opt/doso-uwb-follow`、配置通用 `/dev/uwb` udev 规则（**事件驱动按需自启**：无 `/dev/uwb` 时 0 进程空转且对开机自检时间几乎零影响；插上 `BU04-Kit` 或热插时自动拉起服务并进入 `enabled: false` 待命，拔掉自动退出，绝不动狗）。

### 第 4 步：上机方向核验（不启动跟随即可验证）
1. 打开 App 点开 **`UWB 跟随`** 面板，拿着 `BU03-Kit` 站到狗头**右侧**：
   * 若 App 显示为「左」，发一条请求即可永久反转并掉电保存：
     ```bash
     curl -X POST http://<狗IP>:5060/config -H "Content-Type: application/json" -d '{"invert_angle": true}'
     ```
2. （可选）需要同步四号机已验证参数时，可将 `robot/config/uwb_config.thunder4.json` 复制为 `/opt/doso-uwb-follow/data/uwb_config.json` 后重启服务；
3. 按 **「平地模式 → 站立 → 纯转头（验方向）→ 低速跟随」** 顺序完成验收。

---

## 三、四号机实测关键参数基准

| 参数 | 数值 | 作用说明 |
| :--- | :---: | :--- |
| `mode` | `"full"` | 融合跟随（转向 + 前进一体） |
| `target_dist_m` / `stop_dist_m` | `1.10 m` / `0.90 m` | 0.9m 内站定不倒退，0.9~1.1m 滞回防抖 |
| `max_vx` | `0.80 m/s` | 最大跟随前进速度 |
| `max_accel_vx` / `max_decel_vx` | `0.40` / `0.65 m/s²` | 温柔起步与柔和刹车（防杂波猛蹿及母线过压） |
| `angle_deadband_deg` | `6.0°` | 正前方转向防抖死区 |
| `kp_vyaw` / `max_vyaw` / `max_accel_vyaw` | `0.030` / `1.05` / `1.80` | 跟手转向响应 |
| 大角度方向锁 | 内置 | `±35°` 跨界翻转自动锁方向防绕大圈（3s 超时保护） |
| 飞点过滤 | 内置 | 0~12m 物理范围、>1m 跳变过滤（5 帧确认重收敛） |
| 丢信号保护 | `0.5 s` | 断流 0.5s 自动刹车回待命；>1.5s 重捕获自动清空滤波器 |

> **现场排障速查**：若标签长期断电后 `BU04-Kit` 不再吐帧（`signal_fresh: false, fps: 0` 且 USB 总线 0 中断），给狗头 `BU04-Kit` **拔插 USB 线或按板载 `RESET` 键**即可 1 秒恢复 `40 Hz`。

---

## 四、后续接入 App 正式版 & DOSO OTA 远程升级路线

本备份包已提前为统一发布和远程升级预留好接口：

1. **App 正式版合入与远程升级（`doso-app`）**：
   * 在主仓库 `doso-app` 合入 `app/doso-app-uwb-follow.diff` 与 `app/src/` 四个文件即可。
   * App 采用 **自动探测 `:5060/status`**：没插 UWB 模块（服务未拉起）或没装 UWB 的机器狗会自动隐藏按钮，零兼容风险；只有检测到 `:5060/status` 响应时才显示入口（打开面板默认即 `full` 融合跟随）。
   * 合入后按现有 Android APK 发布流程推送至 OSS，用户端 App 自动提示更新。

2. **板端服务接入 DOSO OTA 组件远程升级（对齐 `/opt/doso/components/` 规范）**：
   * 四号机现有组件目录为：`/opt/doso/components/{brainstem,cloud-link,lingtu,ota,voice}`。
   * 后续只需把 `robot/` 打包为独立 OTA 组件 **`uwb-follow`**：
     * 安装路径：`/opt/doso/components/uwb-follow/current/`（持久化数据放在 `/opt/doso/data/uwb-follow/`，避免升级覆盖标定与参数）；
     * `doso-uwb-follow.service` 的 `WorkingDirectory` 与 `ExecStart` 指向 `current/`；
     * **自检接口已就绪**：`GET http://127.0.0.1:5060/health` 与 `/status` 已直接返回 `{"ok": true, "version": "0.1.0", ...}`，供 `doso-ota` 升级后做版本与健康度校验（异常自动回滚）。

3. **语音仓库同步（`E:\Thunder\doso-voice`）**：
   * 将 `voice-patch/usb_bridge_esp32_vid_only.patch` 合入 `E:\Thunder\doso-voice\askme\audio\usb_bridge.py`，确保后续任何机器狗 OTA 升级语音组件后都不会再回退抢占 UWB 串口。

4. **后续能力演进（避障 / 拐弯）**：
   * 等目标机器狗接入 Gemini 335 深度相机 / Mid-360 雷达并拉起 `LingTu` 导航栈后，只需把 `uwb_follow_server.py` 的输出目标从直发 `brainstem` 改接到导航避障层的速度/目标点接口，即可升级为「**UWB 锁人 + 雷达/深度避障绕墙角**」。
