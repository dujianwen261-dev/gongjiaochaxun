//遍历全部 9900 对起终点 × 3 种模式，验证路线首尾正确、每段相邻、换乘连续、时间公式成立、三种模式的约束关系
//它不是演示程序，而是“证明算法没写错”的工具，运行后输出自检结果
#include "transit.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <iostream>
#include <string>
#include <vector>

namespace {

int failures = 0;

void check(bool condition, const std::string& message) {
    if (!condition) {
        ++failures;
        if (failures <= 20) std::cerr << "[FAIL] " << message << "\n";
    }
}

bool adjacentOnLine(const Line& line, int a, int b) {
    for (std::size_t i = 0; i + 1 < line.stops.size(); ++i) {
        if ((line.stops[i] == a && line.stops[i + 1] == b) ||
            (line.stops[i] == b && line.stops[i + 1] == a)) {
            return true;
        }
    }
    return false;
}

struct Signature {
    int minutes = 0;
    int transfers = 0;
    bool operator==(const Signature& other) const {
        return minutes == other.minutes && transfers == other.transfers;
    }
    bool operator!=(const Signature& other) const { return !(*this == other); }
};

}  // namespace

int main() {
    TransitSystem system;
    const auto& stations = system.stations();
    const auto& lines = system.lines();

    check(stations.size() == 100, "应生成 100 个站点");
    check(lines.size() == 17, "应生成 17 条线路");

    // 每个站点至少被一条线路覆盖；每条线路至少有两个站。
    for (const Station& station : stations) {
        check(!system.linesAtStation(station.id).empty(),
              "站点未被任何线路覆盖: " + station.name);
    }
    for (const Line& line : lines) {
        check(line.stops.size() >= 2, "线路站数过少: " + line.name);
    }

    int reachable = 0;
    int maxTransfers = 0;
    int threeTransferCases = 0;
    int allDistinctCases = 0;
    int fastestBeatsLeastTime = 0;
    int fastestSavesTransferTime = 0;

    const auto started = std::chrono::steady_clock::now();
    for (int from = 0; from < 100; ++from) {
        for (int to = 0; to < 100; ++to) {
            if (from == to) continue;
            const RouteResult fastest = system.query(from, to, Mode::Fastest);
            const RouteResult least = system.query(from, to, Mode::LeastTransfer);
            const RouteResult best = system.query(from, to, Mode::Best);

            const std::string pair =
                " (" + stations[from].name + " -> " + stations[to].name + ")";
            check(fastest.found && least.found && best.found, "站点不可达" + pair);
            if (!fastest.found) continue;
            ++reachable;

            for (const RouteResult* result : {&fastest, &least, &best}) {
                check(result->stationPath.front() == from, "起点不一致" + pair);
                check(result->stationPath.back() == to, "终点不一致" + pair);
                check(result->transfers == static_cast<int>(result->legs.size()) - 1,
                      "换乘次数与乘车段数不一致" + pair);
                check(result->totalMinutes ==
                          result->rideMinutes +
                              result->transfers * TransitSystem::TRANSFER_WAIT_MINUTES,
                      "总时间不等于乘车时间 + 候车时间" + pair);
                int sumMinutes = 0;
                for (const Leg& leg : result->legs) {
                    sumMinutes += leg.minutes;
                    check(leg.stations.size() >= 2, "出现了空乘车段" + pair);
                    check(leg.lineId >= 0 && leg.lineId < static_cast<int>(lines.size()),
                          "线路编号越界" + pair);
                    for (std::size_t i = 0; i + 1 < leg.stations.size(); ++i) {
                        check(adjacentOnLine(lines[leg.lineId], leg.stations[i],
                                             leg.stations[i + 1]),
                              "乘车段内出现不相邻站点" + pair);
                    }
                }
                check(sumMinutes == result->rideMinutes,
                      "乘车时间与各段之和不一致" + pair);
                check(result->distanceKm > 0.0, "里程应为正数" + pair);
                for (std::size_t i = 0; i + 1 < result->legs.size(); ++i) {
                    check(result->legs[i].stations.back() ==
                              result->legs[i + 1].stations.front(),
                          "换乘站不连续" + pair);
                }
            }

            check(least.transfers <= fastest.transfers,
                  "最少换乘方案的换乘次数反而更多" + pair);
            check(fastest.totalMinutes <= least.totalMinutes,
                  "最快方案比最少换乘方案更慢" + pair);
            check(fastest.totalMinutes <= best.totalMinutes,
                  "最快方案比综合方案更慢" + pair);
            if (fastest.totalMinutes < least.totalMinutes) ++fastestBeatsLeastTime;
            if (fastest.transfers > least.transfers) ++fastestSavesTransferTime;

            maxTransfers = std::max(maxTransfers, fastest.transfers);
            if (fastest.transfers >= 3) ++threeTransferCases;

            const Signature fs{fastest.totalMinutes, fastest.transfers};
            const Signature ls{least.totalMinutes, least.transfers};
            const Signature bs{best.totalMinutes, best.transfers};
            if (fs != ls && fs != bs && ls != bs) ++allDistinctCases;
        }
    }

    const auto ended = std::chrono::steady_clock::now();
    const auto elapsed =
        std::chrono::duration_cast<std::chrono::milliseconds>(ended - started)
            .count();

    check(reachable == 9900, "应验证 9900 对起终点");
    check(maxTransfers >= 2, "演示路网应存在多次换乘路线");
    check(threeTransferCases > 0, "应至少存在一条三次换乘路线");
    check(fastestSavesTransferTime > 0,
          "应存在“最快但换乘更多”的对比案例");
    check(allDistinctCases > 0, "应存在三套方案都不同的演示案例");

    int stateCount = 0;
    for (const Line& line : lines) stateCount += static_cast<int>(line.stops.size());
    std::cout << "Stations: " << stations.size() << ", Lines: " << lines.size()
              << ", State nodes: " << stateCount << "\n";
    std::cout << "Reachable OD pairs: " << reachable << " / 9900\n";
    std::cout << "Max transfers in fastest route: " << maxTransfers << "\n";
    std::cout << "3-transfer fastest cases: " << threeTransferCases << "\n";
    std::cout << "All-three-modes-different cases: " << allDistinctCases << "\n";
    std::cout << "Queries: " << (9900 * 3) << " in " << elapsed << " ms\n";

    if (failures == 0) {
        std::cout << "ALL ROUTE TESTS PASSED\n";
        return 0;
    }
    std::cerr << failures << " test assertion(s) failed.\n";
    return 1;
}
