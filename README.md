项目说明：CLion/命令行运行方法、功能、技术栈、API、目录结构
# 城市公交 · 换乘查询系统

一个用 **C++17** 实现的公交换乘路线规划系统，配套一张可缩放、可点击的交互式线网地图。
为数据结构课程设计「题目二：数据结构在网络编程中的应用」制作。

![系统概览](docs/screenshots/01-overview.png)

## 功能一览

- **100 个站点、17 条线路**的虚构城市路网：10 条东西向普通线、5 条南北向主干线、2 条斜穿全城的大站快线。
- **三种查询目标**，自动同时计算并对比：
  - 最快：行驶时间 + 每次换乘 4 分钟候车；
  - 最少换乘：先比换乘次数，再比总耗时；
  - 综合最优：候车之外，每次换乘再加 4 分钟“折腾成本”。
- **地图交互**：滚轮缩放、拖拽平移、悬浮查看站名和经过线路、点击地图直接填起点/终点。
- **路线展示**：按线路颜色高亮乘车段、换乘点、起终点标签和移动光点；侧栏按乘车段展开途经站点。
- **三套方案对比卡**：点击卡片即可切换，直观看到“快 1 分钟但多换 2 次”这类取舍。
- **系统原理弹层**：答辩时一键展示状态扩展、三种模式和数据结构。
- **算法自检程序**：遍历 9900 对站点 × 3 种模式，检查路径合法性、目标函数性质和时间统计。

## 在 CLion 中运行（推荐）

1. 打开 CLion，选择 `File → Open`，打开本目录（包含 `CMakeLists.txt` 的 `bus-route` 文件夹）。
2. 等待右下角 CMake 加载完成。
3. 右上角运行配置选择 **bus_route**，点击绿色三角形 Run。
4. 程序启动后会自动打开浏览器；如果没有自动打开，访问：

   <http://localhost:8080>

> CMake 构建完成后会把 `web/` 复制到可执行文件旁边，因此 CLion 的默认工作目录也能直接找到前端页面。
> 如果 8080 端口被占用，请关闭占用该端口的程序后重新运行。

启动后会默认加载一条能体现三种方案差异的演示路线：**望京 → 大红门**。

## 关于可执行文件

仓库只提交源码，不包含编译产物：`release/`、`cmake-build-*/` 已在 `.gitignore` 中忽略，
所以 clone 下来看不到 `bus_route.exe`。需要运行时按下面「命令行构建 / 运行」编译一次即可，
或者在 CLion 里直接点 Run。免编译的 Windows 演示包请单独向作者索取。

## 命令行构建 / 运行

Windows + MinGW 示例：

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/bus_route.exe
```

（如果电脑装了 Ninja，也可以加 `-G Ninja`；CLion 会自动选择工具链，不需要手动输入这些命令。）

服务器参数：

```bash
./build/bus_route.exe --no-open   # 不自动打开浏览器
```

运行算法自检：

```bash
./build/route_test.exe
# 或
ctest --test-dir build --output-on-failure
```

自检会遍历 9900 对起终点，输出换乘统计和测试结果。

## 技术栈

| 层 | 使用技术 |
|---|---|
| 核心算法 | C++17、STL（`vector`、`priority_queue`、`pair`） |
| 本地服务 | 单文件头 cpp-httplib 0.64.0，提供 REST 风格 JSON API |
| 前端 | 原生 HTML / CSS / JavaScript，无框架、无外部 CDN |
| 地图 | HTML5 Canvas 2D 手绘线网图，自实现缩放/平移/命中检测/标签避让 |
| 构建 | CMake + CLion（兼容 MinGW / MSVC） |
| 数据 | 启动时生成 100 站 / 17 线的确定性虚构路网，无数据库、无需联网 |

## 项目结构

```text
bus-route/
├── CMakeLists.txt
├── src/
│   ├── transit.h            # 数据结构与算法接口
│   ├── transit.cpp          # 100 站路网生成、状态图、Dijkstra、路径还原
│   └── main.cpp             # HTTP 服务、JSON API、静态页面托管
├── web/
│   ├── index.html           # 页面结构 / 系统原理弹层
│   ├── style.css            # 深色交通指挥中心风格
│   ├── app.js               # Canvas 地图、搜索、方案对比、交互
│   └── favicon.svg
├── tests/
│   └── route_test.cpp       # 9900×3 次查询的自检
├── third_party/
│   └── httplib.h            # cpp-httplib 0.64.0（MIT）
├── docs/
│   ├── 设计说明与答辩.md     # ★ 数据结构、算法、答辩问答
│   ├── 实验报告模板.md       # 可直接改写的报告结构
│   └── screenshots/
└── README.md
```

## 核心设计一句话

普通最短路把“站点”当节点，无法知道乘客坐在哪条线路上，因此无法统计换乘。
本系统把状态扩展成：

```text
( 线路编号 , 站点在线路中的位置 )
```

同一个站点被 3 条线路经过，就拆成 3 个状态；同线相邻站之间连“行驶边”，同站不同线路之间连“换乘边”。
在这张含 170 个状态、约 466 条有向边的隐式状态图上跑 Dijkstra，三种模式只是换乘边权不同。

更完整的推导、复杂度分析、演示脚本和答辩问答见：

**[设计说明与答辩手册 →](docs/设计说明与答辩.md)**  
**[实验报告模板 →](docs/实验报告模板.md)**

## API

- `GET /api/network`：站点、线路、坐标、每条线路的站序。
- `GET /api/route?from=8&to=66&mode=fastest|least|best`：返回总时间、换乘次数、里程和按线路拆分的乘车段。
- `GET /api/ping`：服务健康检查。

示例（望京 → 大红门，综合最优）：

```json
{
  "ok": true,
  "mode": "best",
  "totalMinutes": 21,
  "rideMinutes": 13,
  "transfers": 2,
  "distanceKm": 4.6,
  "legs": [
    {"lineName": "1路", "minutes": 2, "stations": [8, 7]},
    {"lineName": "14路", "minutes": 9, "stations": [7, 17, 27, 37, 47, 57, 67]},
    {"lineName": "7路", "minutes": 2, "stations": [67, 66]}
  ]
}
```

## 说明

- 站名、坐标、线路均为课程演示用的**虚构路网**，不代表真实城市。
- 换乘候车按 4 分钟估算；普通线路速度 20 km/h，16/17 路快线速度 45 km/h。
- 所有数据在内存中生成，重启即恢复初始状态；没有数据库依赖。
- 需要换成真实数据时，只需替换 `TransitSystem::buildNetwork()` 中的 `stations_` 与 `lines_`，算法和界面无需修改。
