//算法实现 系统真正的大脑：生成 100 站/17 线路网、建立“站+线路”状态图
//三种权重的 Dijkstra、路径回溯与乘车段压缩
#include "transit.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <limits>
#include <queue>
#include <stdexcept>
#include <utility>

namespace {
constexpr double WORLD_SCALE_METERS = 8.0;  // 1 画布单位 ≈ 8 米，只用于估算
constexpr long long LEAST_TRANSFER_BASE = 1000000LL;
constexpr long long INF = std::numeric_limits<long long>::max() / 4;

// 100 个虚构站点名，按 10×10 棋盘布局排列。
const char* const STATION_NAMES[100] = {
    // 第 0 行
    "北苑", "立水桥", "天通苑", "回龙观", "龙泽", "西二旗", "上地", "清河", "望京", "酒仙桥",
    // 第 1 行
    "奥林匹克公园", "森林公园", "安贞桥", "和平里", "雍和宫", "东直门", "三里屯", "朝阳公园", "石佛营", "常营",
    // 第 2 行
    "动物园", "西直门", "新街口", "鼓楼", "北海北", "南锣鼓巷", "国子监", "东四", "金台夕照", "大望路",
    // 第 3 行
    "公主坟", "军事博物馆", "复兴门", "西单", "天安门西", "天安门东", "王府井", "东单", "建国门", "国贸",
    // 第 4 行
    "六里桥", "北京西站", "广安门", "长椿街", "宣武门", "前门", "崇文门", "磁器口", "广渠门", "双井",
    // 第 5 行
    "丽泽桥", "菜户营", "陶然亭", "虎坊桥", "天桥", "永定门", "蒲黄榆", "方庄", "十里河", "劲松",
    // 第 6 行
    "丰台站", "看丹桥", "科怡路", "富丰桥", "花乡", "新发地", "大红门", "石榴庄", "肖村", "十八里店",
    // 第 7 行
    "五棵松", "万寿路", "玉泉路", "八宝山", "苹果园", "古城", "八角", "杨庄", "西黄村", "模式口",
    // 第 8 行
    "中关村", "海淀黄庄", "人民大学", "魏公村", "国家图书馆", "白石桥", "紫竹桥", "花园桥", "航天桥", "定慧寺",
    // 第 9 行
    "苏州街", "巴沟", "火器营", "长春桥", "车道沟", "慈寿寺", "五路居", "田村", "廖公庄", "杏石口"};
}  // namespace

TransitSystem::TransitSystem() {
    buildNetwork();
    buildStateGraph();
}

void TransitSystem::buildNetwork() {
    // 1. 生成 100 个站点。棋盘格 + 轻微抖动，既是规则路网，也不至于太呆板。
    stations_.reserve(100);
    for (int r = 0; r < 10; ++r) {
        for (int c = 0; c < 10; ++c) {
            const int id = r * 10 + c;
            const double jitterX = ((r * 31 + c * 17) % 11 - 5) * 1.2;
            const double jitterY = ((r * 13 + c * 29) % 9 - 4) * 1.1;
            Station s;
            s.id = id;
            s.name = STATION_NAMES[id];
            s.x = 96.0 + c * 88.0 + jitterX;
            s.y = 82.0 + r * 66.0 + jitterY;
            stations_.push_back(s);
        }
    }

    auto addLine = [&](const std::string& name, const std::string& color, int speed,
                       const std::vector<int>& stops) {
        Line line;
        line.id = static_cast<int>(lines_.size());
        line.name = name;
        line.color = color;
        line.speedKmh = speed;
        line.stops = stops;
        lines_.push_back(line);
    };

    auto rowStops = [](int row) {
        std::vector<int> stops;
        for (int c = 0; c < 10; ++c) stops.push_back(row * 10 + c);
        return stops;
    };
    auto colStops = [](int col) {
        std::vector<int> stops;
        for (int r = 0; r < 10; ++r) stops.push_back(r * 10 + col);
        return stops;
    };

    // 2. 10 条东西向普通线路（1~10 路），覆盖每一行的全部站点。
    const char* horizontalColors[10] = {
        "#38BDF8", "#2DD4BF", "#34D399", "#A3E635", "#FACC15",
        "#FB923C", "#F87171", "#F472B6", "#C084FC", "#818CF8"};
    for (int r = 0; r < 10; ++r) {
        addLine(std::to_string(r + 1) + "路", horizontalColors[r], 20, rowStops(r));
    }

    // 3. 5 条南北向主干线（11~15 路），只走奇数列，形成换乘枢纽。
    const char* verticalColors[5] = {"#7DD3FC", "#F9A8D4", "#FCD34D", "#6EE7B7", "#D8B4FE"};
    const int verticalCols[5] = {1, 3, 5, 7, 9};
    for (int i = 0; i < 5; ++i) {
        addLine(std::to_string(11 + i) + "路", verticalColors[i], 20,
                colStops(verticalCols[i]));
    }

    // 4. 两条斜穿全城的大站快线（16、17 路），速度更快，用来制造“快但多换乘”的方案。
    std::vector<int> diagonal;
    for (int i = 0; i < 10; ++i) diagonal.push_back(i * 10 + i);
    addLine("16路快线", "#FF4D6D", 45, diagonal);

    std::vector<int> antiDiagonal;
    for (int i = 0; i < 10; ++i) antiDiagonal.push_back(i * 10 + (9 - i));
    addLine("17路快线", "#B388FF", 45, antiDiagonal);

    // 5. 预先算好每条线路相邻两站之间的行驶时间（整数分钟）。
    lineEdgeMinutes_.resize(lines_.size());
    for (const Line& line : lines_) {
        std::vector<int> times;
        times.reserve(line.stops.size() > 0 ? line.stops.size() - 1 : 0);
        for (std::size_t i = 0; i + 1 < line.stops.size(); ++i) {
            const Station& a = stations_[line.stops[i]];
            const Station& b = stations_[line.stops[i + 1]];
            const double meters =
                std::hypot(a.x - b.x, a.y - b.y) * WORLD_SCALE_METERS;
            const double metersPerMinute = line.speedKmh * 1000.0 / 60.0;
            int minutes = static_cast<int>(std::llround(meters / metersPerMinute));
            times.push_back(std::max(1, minutes));
        }
        lineEdgeMinutes_[line.id] = std::move(times);
    }
}

void TransitSystem::buildStateGraph() {
    // 每个“状态”= 某条线路上的某一站。
    // 例：西直门同时被 3 路和 12 路经过，就会有 (3路,西直门) 与 (12路,西直门) 两个状态。
    const int stationCount = static_cast<int>(stations_.size());
    stationLines_.assign(stationCount, {});
    stationStates_.assign(stationCount, {});

    lineStateStart_.reserve(lines_.size());
    for (const Line& line : lines_) {
        const int start = stateCount();
        lineStateStart_.push_back(start);
        for (int pos = 0; pos < static_cast<int>(line.stops.size()); ++pos) {
            const int state = stateCount();
            stateLine_.push_back(line.id);
            statePos_.push_back(pos);
            stateStation_.push_back(line.stops[pos]);
            stationStates_[line.stops[pos]].push_back(state);
        }
        for (int stop : line.stops) {
            stationLines_[stop].push_back(line.id);
        }
    }
}

RouteResult TransitSystem::query(int from, int to, Mode mode) const {
    RouteResult result;
    if (from < 0 || from >= static_cast<int>(stations_.size()) || to < 0 ||
        to >= static_cast<int>(stations_.size())) {
        result.message = "站点编号不在有效范围内";
        return result;
    }
    if (from == to) {
        result.message = "起点和终点相同，请选择不同的站点";
        return result;
    }

    long long transferCost = 0;
    switch (mode) {
        case Mode::Fastest:
            transferCost = TRANSFER_WAIT_MINUTES;
            break;
        case Mode::LeastTransfer:
            // 大常数把“换乘次数”放在高位，时间放在低位：
            // 先比换乘次数，换乘次数相同再比总时间。
            transferCost = LEAST_TRANSFER_BASE + TRANSFER_WAIT_MINUTES;
            break;
        case Mode::Best:
            transferCost = TRANSFER_WAIT_MINUTES + 4;
            break;
    }

    const int n = stateCount();
    std::vector<long long> dist(n, INF);
    std::vector<int> parent(n, -1);
    using HeapNode = std::pair<long long, int>;
    std::priority_queue<HeapNode, std::vector<HeapNode>, std::greater<HeapNode>> heap;

    // 起点可以上任意一条经过它的线路，不额外计首次候车时间。
    for (int state : stationStates_[from]) {
        dist[state] = 0;
        heap.push({0, state});
    }

    while (!heap.empty()) {
        const auto [currentDist, state] = heap.top();
        heap.pop();
        if (currentDist != dist[state]) continue;

        const int line = lineOfState(state);
        const int pos = posOfState(state);
        const Line& currentLine = lines_[line];

        // (a) 同线路坐一站：普通边
        auto relax = [&](int nextState, long long extraCost) {
            if (dist[nextState] > currentDist + extraCost) {
                dist[nextState] = currentDist + extraCost;
                parent[nextState] = state;
                heap.push({dist[nextState], nextState});
            }
        };

        if (pos > 0) {
            const int nextState = lineStateStart_[line] + pos - 1;
            relax(nextState, rideMinutes(line, pos, pos - 1));
        }
        if (pos + 1 < static_cast<int>(currentLine.stops.size())) {
            const int nextState = lineStateStart_[line] + pos + 1;
            relax(nextState, rideMinutes(line, pos, pos + 1));
        }

        // (b) 在同一站点换到另一条线路：换乘边
        const int station = stationOfState(state);
        for (int nextState : stationStates_[station]) {
            if (nextState == state) continue;
            relax(nextState, transferCost);
        }
    }

    // 终点可以由任意一条经过它的线路“下车”，取代价最小的状态。
    int goal = -1;
    for (int state : stationStates_[to]) {
        if (dist[state] < INF && (goal == -1 || dist[state] < dist[goal])) {
            goal = state;
        }
    }
    if (goal == -1) {
        result.message = "两个站点之间暂无可达线路";
        return result;
    }

    // 从终点沿 parent 回溯，得到状态序列，再反转成起点到终点。
    std::vector<int> statePath;
    for (int state = goal; state != -1; state = parent[state]) {
        statePath.push_back(state);
    }
    std::reverse(statePath.begin(), statePath.end());

    // 把状态序列压缩成“乘车段 + 换乘点”。
    std::vector<Leg> legs;
    Leg leg;
    leg.lineId = lineOfState(statePath.front());
    leg.stations.push_back(stationOfState(statePath.front()));

    for (std::size_t i = 1; i < statePath.size(); ++i) {
        const int currentLineId = lineOfState(statePath[i]);
        if (currentLineId == leg.lineId) {
            const int previousPos = posOfState(statePath[i - 1]);
            const int currentPos = posOfState(statePath[i]);
            leg.minutes += rideMinutes(currentLineId, previousPos, currentPos);
            leg.stations.push_back(stationOfState(statePath[i]));
        } else {
            // 在同站点换乘：结束上一段，开始下一段。
            legs.push_back(leg);
            leg = Leg{};
            leg.lineId = currentLineId;
            leg.stations.push_back(stationOfState(statePath[i]));
        }
    }
    legs.push_back(leg);

    result.found = true;
    result.legs = std::move(legs);
    result.rideMinutes = 0;
    for (const Leg& item : result.legs) {
        result.rideMinutes += item.minutes;
        for (std::size_t i = 0; i + 1 < item.stations.size(); ++i) {
            const Station& a = stations_[item.stations[i]];
            const Station& b = stations_[item.stations[i + 1]];
            result.distanceKm += std::hypot(a.x - b.x, a.y - b.y) * WORLD_SCALE_METERS / 1000.0;
        }
    }
    result.transfers = static_cast<int>(result.legs.size()) - 1;
    result.totalMinutes =
        result.rideMinutes + result.transfers * TRANSFER_WAIT_MINUTES;

    // 完整站点序列：换乘站只保留一次，方便统计“共经过多少站”。
    for (const Leg& item : result.legs) {
        for (int station : item.stations) {
            if (result.stationPath.empty() || result.stationPath.back() != station) {
                result.stationPath.push_back(station);
            }
        }
    }
    return result;
}

Mode TransitSystem::parseMode(const std::string& text) {
    if (text == "least" || text == "least_transfer") return Mode::LeastTransfer;
    if (text == "best") return Mode::Best;
    return Mode::Fastest;
}

const char* TransitSystem::modeName(Mode mode) {
    switch (mode) {
        case Mode::Fastest:
            return "fastest";
        case Mode::LeastTransfer:
            return "least";
        case Mode::Best:
            return "best";
    }
    return "fastest";
}
