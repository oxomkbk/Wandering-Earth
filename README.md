<div align="center">

# 流浪地球 · 宇宙场景

**THE WANDERING EARTH · 实时电影级宇宙场景 / Real-time Cinematic Space Scene**

用 Three.js 在浏览器里实时重现《流浪地球》的行星发动机阵列、冰封地球、太空电梯与深空舰队。
22.27M 顶点 · 167 个网格 · 17 个电影机位 · 13 段影院巡游 · 零 npm 依赖。

![Three.js](https://img.shields.io/badge/Three.js-r160-black)
![WebGL2](https://img.shields.io/badge/WebGL-2.0-red)
![Blender](https://img.shields.io/badge/Blender-5.3-orange)
![License](https://img.shields.io/badge/license-MIT-green)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

[中文](#中文) · [English](#english)

<sub>by <a href="https://github.com/oxomkbk">@oxomkbk</a> · <a href="https://human.rlybtd.com/31333.html">原文链接 / Original article</a></sub>

</div>

<p align="center">
  <a href="screenshot/01-cosmic-epic.jpg"><img src="screenshot/01-cosmic-epic.jpg" alt="宇宙史诗 · 主镜头 / Cosmic Epic" width="100%"></a>
</p>

<p align="center"><sub><b>宇宙史诗 · 主镜头</b> — 行星发动机阵列、轨道设施与恒星同框<br>Cosmic Epic — the planetary engine array, orbital structures and the star in one frame</sub></p>

---

# 中文

> 源工程：`The_Wandering_Earth_V10_Protected.blend`（Blender 5.3）。全部模型几何原样保留，经空间分块与 4 级 LOD 流式载入；材质、体积星云、大气散射、发动机等离子与 HDR 后期全部在浏览器端实时计算。

## ✨ 特性

- **17 个 Blender 原始机位** — 保留源工程的镜头参数，切换时走「拉远 → 掠过 → 推近」的电影式运镜，FOV 随窗口宽高比自适应。
- **13 段影院巡游（约 5 分钟）** — Catmull-Rom / Hermite 时间参数化样条，占用网格 + 球体避障，覆盖全部机位与图层主体；支持播放 / 暂停 / 跳段 / 退出恢复。
- **行星发动机** — 逐台点火状态机、湍流等离子尾焰、喷口辉光、光柱、粒子与热扰动；开场从阵列中心向外依次点火。
- **冰封地球** — 冰壳地表、夜面灯网、双层云（含云影与夜面雷暴）、大气散射、冰雾与极光。
- **深空环境** — 烘焙天空与环境反射、星点、体积星云、星系、太阳、12 颗行星与行星环。
- **太空基建** — 太空电梯、轨道空间站、舰队、小行星带、电梯轿厢与星际尘埃。
- **常驻工业活动** — 维护无人机、焊接火花、施工机械臂、赤道能量环、无线输能束。
- **环境事件导演** — 舰队通过、近距掠过、碎石漂流、彗星、太阳耀斑、停靠、增压波、重新点火、集热阵列对准。
- **HDR 后期** — SSAO、Bloom、宽银幕拉丝、体积光、镜头鬼影、景深、运动模糊、自动曝光、ACES 调色与 FXAA。
- **性能** — 4 级 LOD + 空间分块 + 视锥 / 地平线剔除 + 自适应画质与动态分辨率；22.27M 顶点、10.4M 三角形可交互浏览。
- **零 npm 依赖** — three.js r160、Draco 解码器全部本地化，只需要一个静态 HTTP 服务。

## 📸 截图

<p align="center"><sub>以下均为实际运行画面，包含指挥界面（约 1900×900）。<br>All stills are captured from the running app, including the command UI.</sub></p>

<table>
  <tr>
    <td width="50%">
      <a href="screenshot/02-planetary-engine.jpg"><img src="screenshot/02-planetary-engine.jpg" alt="行星发动机 · 特写" width="100%"></a>
      <br><sub><b>行星发动机 · 特写</b><br>Planetary Engine Close-up</sub>
    </td>
    <td width="50%">
      <a href="screenshot/03-space-elevator.jpg"><img src="screenshot/03-space-elevator.jpg" alt="太空电梯 · 地球轨道" width="100%"></a>
      <br><sub><b>太空电梯 · 地球轨道</b><br>Space Elevator over Earth</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="screenshot/04-frozen-earth.jpg"><img src="screenshot/04-frozen-earth.jpg" alt="冰封地球 · 轨道视角" width="100%"></a>
      <br><sub><b>冰封地球 · 轨道视角</b><br>Frozen Earth from Orbit</sub>
    </td>
    <td width="50%">
      <a href="screenshot/05-lunar-rescue.jpg"><img src="screenshot/05-lunar-rescue.jpg" alt="月球救援 · 深空星云" width="100%"></a>
      <br><sub><b>月球救援 · 深空星云</b><br>Lunar Rescue in the Nebula</sub>
    </td>
  </tr>
</table>

## 🚀 快速开始

环境：支持 **WebGL2** 的现代浏览器；建议使用独立显卡（RTX 3060 级别可在 1080p 流畅运行）。首次载入会从本地流式读取约 390 MB 资产，请等待进度条走完。

```bash
git clone https://github.com/oxomkbk/Wandering-Earth.git
cd Wandering-Earth
python tools/serve.py 8199
```

打开 <http://127.0.0.1:8199/>。

- Windows 可直接双击 **`启动.bat`**。
- macOS / Linux 使用 `python3 tools/serve.py 8199`。
- 请勿直接双击 `index.html`：ES Module、`fetch` 与几何流式加载需要 HTTP 服务。

## 🎮 操作

| 操作 | 按键 |
| :--- | :--- |
| 切换机位 | `1`–`0`（第 1–10 机位），`←` `→` 前后切换全部 17 个机位 |
| 复位视角 | `R` |
| 隐藏 / 显示界面 | `H` |
| 全屏 | `F` |
| 发动机点火序列 | `I` |
| 影院巡游 | `Space` 开始 / 暂停；巡游中 `←` `→` 上一段 / 下一段，`Esc` 退出并恢复原视角 |
| 自由视角 | 左键拖拽环绕 · 滚轮推拉 · 右键平移 |

## 🔗 URL 参数

| 参数 | 说明 | 默认 |
| :--- | :--- | :--- |
| `cam` | 起始机位，`0`–`16` | `0` |
| `q` | 画质档位：`auto` / `high` / `medium` / `low` | `auto` |
| `drift` | `0` 关闭空闲漂移 | `1` |
| `bloom` | `0` 关闭 HDR 后期 | `1` |
| `dpr` | 画布像素比 | 设备 DPR（上限 2） |
| `fovscale` | 视场角缩放 | `1.0` |
| `lite` | `1` 低画质兼容模式 | `0` |

示例：`http://127.0.0.1:8199/?cam=10&q=high&drift=0`

## 🧱 项目结构

| 文件 | 职责 |
| :--- | :--- |
| `app.js` | 入口编排：加载 → 组装 → 主循环 → 自动化接口 `window.__APP__` |
| `src/loader.js` | manifest / 二进制流式加载，零拷贝几何 |
| `src/hull.js` | 机械结构：调色板单材质、程序化工业细节、视锥 + 地平线剔除、LOD |
| `src/lighting.js` | 统一灯光：太阳 / 冷 key / 冰面回照 / 发动机 3D 光场 / 阴影采样 |
| `src/shadows.js` | 两张静态阴影图（太阳、key） |
| `src/earth.js` | 冰封地表、夜面灯网、两层云（含云影与夜面雷暴）、大气散射、冰雾、极光 |
| `src/space.js` | 烘焙天空与环境反射、星点、体积星云、星系、太阳、12 颗行星、行星环 |
| `src/engines.js` | 发动机状态机（逐台点火序列）、湍流尾焰、喷口辉光、光柱、粒子、热扰动 |
| `src/life.js` | 星际尘埃 |
| `src/activity.js` | 常驻工业活动：维护无人机、焊接火花、施工机械臂、赤道能量环、无线输能束 |
| `src/events.js` | 环境事件导演：舰队通过、近距掠过、碎石漂流、彗星、太阳耀斑、停靠、增压波、重新点火、集热阵列对准 |
| `src/world.js` | 世界扩建：深空星云幕布、小行星带、轨道设施、太空交通、电梯轿厢 |
| `src/post.js` | HDR 后期：SSAO、辉光、宽银幕拉丝、体积光、镜头鬼影、景深、运动模糊、自动曝光、ACES、调色、FXAA |
| `src/quality.js` | 自适应画质：动态分辨率 + 档位 + 三角形预算 |
| `src/cameras.js` | 17 机位的电影式运镜 |
| `src/ui.js` | 指挥界面 DOM |
| `src/tour/targets.js` | SceneTargetResolver：从模型数据解析巡游主体 |
| `src/tour/shots.js` | CameraShotManager：13 段分镜表 |
| `src/tour/path.js` | CameraPathController：时间参数化 Catmull-Rom / Hermite 样条 |
| `src/tour/collision.js` | CameraCollisionController：占用网格 + 球体避障 |
| `src/tour/timeline.js` | CinematicTimeline：转场时长、碰撞修正、段落区间 |
| `src/tour/director.js` | CinematicDirector：播放控制、相机驱动、进入 / 退出恢复 |
| `src/tour/ui.js` | 播放条、片名、入口按钮 |
| `tools/build_scene.mjs` | GLB → 空间分块 + 4 级 LOD + 量化 |
| `_original/` | 改造前的 `app.js` / `postfx.js` / `index.html` / `style.css` |

## 🛠️ 重新生成几何资产

`assets/scene/` 由原始 `assets/model.glb` 预处理得到（空间分块 + 4 级 LOD + 量化，无 npm 依赖）：

```bash
node --max-old-space-size=6000 tools/build_scene.mjs
```

| 资产 | 规模 |
| :--- | :--- |
| `assets/model.glb` | 84.75 MB · 22.27M 顶点 · 167 网格 · 82 材质 |
| `assets/scene/` | 599 个空间分块 · 4 级 LOD · 流式载入 |
| 现场数据 | 10.42M 三角形 · 17 机位 · 13 段巡游 |

## 🤝 友情链接 / Friend Links

| 站点 Site | 链接 Link |
| :--- | :--- |
| 🤖 Ai 资源网 | [https://human.rlybtd.com/](https://human.rlybtd.com/) |

## 📄 许可证

代码以 **MIT License** 开源，详见 [LICENSE](LICENSE)。

《流浪地球》的名称、设定与相关素材版权归原著作者及电影版权方所有。本项目为非商业的技术演示 / 同人作品，与版权方无关联。

---

# English

**The Wandering Earth — a real-time, browser-native cinematic space scene built with Three.js.**

A faithful interactive recreation of the film's planetary engine array, frozen Earth, space elevator and deep-space fleet. All geometry from the original Blender project is preserved and streamed in spatial chunks with four LOD levels; materials, volumetric nebulae, atmospheric scattering, engine plasma and HDR post-processing run in real time on the GPU.

**22.27M vertices · 167 meshes · 17 cinematic cameras · 13-shot guided tour · zero npm dependencies.**

## Highlights

- **17 original Blender cameras** with cinematic pull-back / fly-by / push-in transitions and aspect-adaptive FOV.
- **13-shot cinematic tour (~5 min)** on time-parameterized Catmull-Rom / Hermite splines, with occupancy-grid and sphere collision avoidance.
- **Planetary engines** — per-engine ignition state machine, turbulent plasma plumes, nozzle glow, light shafts, particles and heat distortion.
- **Frozen Earth** — ice crust, night-side city lights, two cloud layers with shadows and night thunderstorms, atmospheric scattering, ice fog and aurora.
- **Deep space** — baked sky and environment reflections, stars, volumetric nebulae, galaxies, the Sun, 12 planets and planetary rings.
- **Orbital infrastructure** — space elevator, stations, fleet, asteroid belt, elevator cars and interstellar dust.
- **Ambient industry** — maintenance drones, welding sparks, construction arms, equatorial energy ring and wireless power beams.
- **Event director** — fleet pass, close flyby, debris drift, comet, solar flare, docking, pressure wave, re-ignition and collector-array alignment.
- **HDR post-processing** — SSAO, bloom, anamorphic streaks, volumetric light, lens ghosts, depth of field, motion blur, auto exposure, ACES tone mapping and FXAA.
- **Performance** — four LOD levels, spatial chunking, frustum / horizon culling, adaptive quality and dynamic resolution.
- **Zero npm dependencies** — Three.js r160 and the Draco decoder are vendored locally; a static HTTP server is all you need.

## Quick Start

Requires a modern **WebGL2** browser and preferably a discrete GPU. About 390 MB of local assets are streamed on first load.

```bash
git clone https://github.com/oxomkbk/Wandering-Earth.git
cd Wandering-Earth
python tools/serve.py 8199
```

Open <http://127.0.0.1:8199/>. On Windows, double-click **`启动.bat`**. Do not open `index.html` directly — ES modules and binary streaming need an HTTP server.

## Controls

| Action | Key |
| :--- | :--- |
| Cameras | `1`–`0` (cameras 1–10), `←` `→` cycle all 17 |
| Reset view | `R` |
| Hide / show UI | `H` |
| Fullscreen | `F` |
| Engine ignition | `I` |
| Cinematic tour | `Space` play / pause; `←` `→` previous / next shot; `Esc` exit and restore view |
| Free look | Drag to orbit · wheel to dolly · right-drag to pan |

## Screenshots

[Cosmic Epic](screenshot/01-cosmic-epic.jpg) · [Planetary Engine Close-up](screenshot/02-planetary-engine.jpg) · [Space Elevator](screenshot/03-space-elevator.jpg) · [Frozen Earth from Orbit](screenshot/04-frozen-earth.jpg) · [Lunar Rescue](screenshot/05-lunar-rescue.jpg)

## URL Parameters

`?cam=0..16` · `?q=auto|high|medium|low` · `?drift=0` · `?bloom=0` · `?dpr=1` · `?fovscale=1` · `?lite=1`

## Rebuilding the Geometry

```bash
node --max-old-space-size=6000 tools/build_scene.mjs
```

`assets/scene/` is generated from `assets/model.glb` by spatial chunking, four LOD levels and quantization — no npm required.

## Friend Links

| Site | Link |
| :--- | :--- |
| 🤖 Ai 资源网 | [https://human.rlybtd.com/](https://human.rlybtd.com/) |

## License

Code is released under the **MIT License**; see [LICENSE](LICENSE). *The Wandering Earth* names, settings and related assets remain the property of their respective rights holders. This is a non-commercial technical demo / fan project, not affiliated with the rights holders.
