//定义核心数据结构：Station、Line、Leg、RouteResult、Mode
//以及 TransitSystem 类接口

//transit.h 是“接口说明书”，不写算法；
#pragma once

#include <string>
#include <vector>

// -----------------------------------------------------------------------------
// 公交查询系统 —— 数据层与算法层
//
// 核心思路：
//   普通最短路把“站点”当作节点，无法知道乘客当前坐在哪条线路上，
//   因此无法统计换乘。这里把状态扩展为 (线路, 在线路中的位置)：
//   同一个站点属于多条线路时，会出现多个状态，状态之间用“换乘边”连接。
//   之后在这张“线路分层图”上跑 Dijkstra，三种查询模式只是边权不同。
// -----------------------------------------------------------------------------

enum class Mode {
    Fastest,        // 最快到达：行驶时间 + 每次换乘等待 4 分钟
    LeastTransfer,  // 最少换乘：换乘次数优先，再比较总时间
    Best            // 综合最优：等待 4 分钟 + 换乘额外惩罚 4 分钟
};

struct Station {
    int id = 0;
    std::string name;
    double x = 0;  // 画布坐标，仅用于地图展示与估算距离
    double y = 0;
};

struct Line {
    int id = 0;
    std::string name;
    std::string color;
    int speedKmh = 20;
    std::vector<int> stops;  // 顺序表：该线路依次经过的站点
};

// 一段“不下车”的乘车记录。换乘点会同时出现在前后两段中。
struct Leg {
    int lineId = -1;
    std::vector<int> stations;
    int minutes = 0;
};

struct RouteResult {
    bool found = false;
    std::string message;
    int totalMinutes = 0;
    int rideMinutes = 0;
    int transfers = 0;
    double distanceKm = 0.0;
    std::vector<Leg> legs;
    std::vector<int> stationPath;  // 完整经过的站点（换乘站只保留一次）
};

class TransitSystem {
public:
    static constexpr int TRANSFER_WAIT_MINUTES = 4;

    TransitSystem();

    const std::vector<Station>& stations() const { return stations_; }
    const std::vector<Line>& lines() const { return lines_; }
    const std::vector<int>& linesAtStation(int stationId) const {
        return stationLines_[stationId];
    }

    // 三种模式共用同一个 Dijkstra，只是换乘边的权值不同。
    RouteResult query(int from, int to, Mode mode) const;

    static Mode parseMode(const std::string& text);
    static const char* modeName(Mode mode);

private:
    // 状态编号 = lineStateStart_[lineId] + 站点在线路中的下标
    int stateCount() const { return static_cast<int>(stateStation_.size()); }
    int lineOfState(int state) const { return stateLine_[state]; }
    int posOfState(int state) const { return statePos_[state]; }
    int stationOfState(int state) const { return stateStation_[state]; }

    int rideMinutes(int lineId, int leftPos, int rightPos) const {
        return lineEdgeMinutes_[lineId][leftPos < rightPos ? leftPos : rightPos];
    }

    void buildNetwork();
    void buildStateGraph();

    std::vector<Station> stations_;
    std::vector<Line> lines_;

    std::vector<int> lineStateStart_;             // 线路 -> 第一个状态的编号
    std::vector<std::vector<int>> lineEdgeMinutes_;  // 相邻站点之间的行驶分钟数
    std::vector<std::vector<int>> stationLines_;  // 站点 -> 经过它的线路
    std::vector<std::vector<int>> stationStates_; // 站点 -> (线路,位置) 状态

    // 为每个状态预存三个字段，避免在算法里反复做除法拆状态。
    std::vector<int> stateLine_;
    std::vector<int> statePos_;
    std::vector<int> stateStation_;
};
