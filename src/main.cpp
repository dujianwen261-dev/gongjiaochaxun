//后端代码 服务包装把 C++ 算法变成浏览器能调用的 API，本身不参与路径计算
//程序入口和 Web 层：启动 HTTP 服务、注册 /api/network、/api/route、/api/ping、手写 JSON、托管 web/、自动打开浏览器
//api 两个软件沟通的规则
#include "httplib.h"
#include "transit.h"

#include <cstdlib>
#include <filesystem>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#endif

namespace {

std::string jsonEscape(const std::string& text) {
    std::ostringstream out;
    for (unsigned char c : text) {
        switch (c) {
            case '"':
                out << "\\\"";
                break;
            case '\\':
                out << "\\\\";
                break;
            case '\n':
                out << "\\n";
                break;
            case '\r':
                out << "\\r";
                break;
            case '\t':
                out << "\\t";
                break;
            default:
                if (c < 0x20) {
                    out << "\\u" << std::hex << std::setw(4) << std::setfill('0')
                        << static_cast<int>(c) << std::dec;
                } else {
                    out << static_cast<char>(c);
                }
        }
    }
    return out.str();
}

std::string networkJson(const TransitSystem& system) {
    std::ostringstream out;
    out << std::fixed << std::setprecision(1);
    out << "{\"stations\":[";
    const auto& stations = system.stations();
    for (std::size_t i = 0; i < stations.size(); ++i) {
        const Station& s = stations[i];
        if (i) out << ',';
        out << "{\"id\":" << s.id << ",\"name\":\"" << jsonEscape(s.name)
            << "\",\"x\":" << s.x << ",\"y\":" << s.y << ",\"lines\":[";
        const auto& lineIds = system.linesAtStation(s.id);
        for (std::size_t j = 0; j < lineIds.size(); ++j) {
            if (j) out << ',';
            out << lineIds[j];
        }
        out << "]}";
    }

    out << "],\"lines\":[";
    const auto& lines = system.lines();
    for (std::size_t i = 0; i < lines.size(); ++i) {
        const Line& line = lines[i];
        if (i) out << ',';
        out << "{\"id\":" << line.id << ",\"name\":\"" << jsonEscape(line.name)
            << "\",\"color\":\"" << line.color << "\",\"speed\":" << line.speedKmh
            << ",\"stops\":[";
        for (std::size_t j = 0; j < line.stops.size(); ++j) {
            if (j) out << ',';
            out << line.stops[j];
        }
        out << "]}";
    }

    out << "],\"meta\":{\"stationCount\":" << stations.size()
        << ",\"lineCount\":" << lines.size()
        << ",\"transferWait\":" << TransitSystem::TRANSFER_WAIT_MINUTES
        << ",\"world\":{\"w\":1000,\"h\":760}}}";
    return out.str();
}

std::string routeJson(const TransitSystem& system, int from, int to, Mode mode) {
    const RouteResult result = system.query(from, to, mode);
    std::ostringstream out;
    out << std::fixed << std::setprecision(1);
    out << "{\"ok\":" << (result.found ? "true" : "false")
        << ",\"mode\":\"" << TransitSystem::modeName(mode) << "\"";

    if (!result.found) {
        out << ",\"message\":\"" << jsonEscape(result.message) << "\"}";
        return out.str();
    }

    out << ",\"totalMinutes\":" << result.totalMinutes
        << ",\"rideMinutes\":" << result.rideMinutes
        << ",\"transfers\":" << result.transfers
        << ",\"distanceKm\":" << result.distanceKm
        << ",\"transferWait\":" << TransitSystem::TRANSFER_WAIT_MINUTES
        << ",\"legs\":[";
    for (std::size_t i = 0; i < result.legs.size(); ++i) {
        const Leg& leg = result.legs[i];
        const Line& line = system.lines()[leg.lineId];
        if (i) out << ',';
        out << "{\"lineId\":" << line.id << ",\"lineName\":\""
            << jsonEscape(line.name) << "\",\"color\":\"" << line.color
            << "\",\"minutes\":" << leg.minutes
            << ",\"stopCount\":" << (leg.stations.size() - 1) << ",\"stations\":[";
        for (std::size_t j = 0; j < leg.stations.size(); ++j) {
            if (j) out << ',';
            out << leg.stations[j];
        }
        out << "]}";
    }
    out << "],\"stationPath\":[";
    for (std::size_t i = 0; i < result.stationPath.size(); ++i) {
        if (i) out << ',';
        out << result.stationPath[i];
    }
    out << "]}";
    return out.str();
}

std::filesystem::path findWebRoot(const char* argv0) {
    namespace fs = std::filesystem;
    std::vector<fs::path> candidates;
    candidates.emplace_back("web");
    candidates.emplace_back("../web");
    candidates.emplace_back("../../web");

    std::error_code ec;
#ifdef _WIN32
    // argv[0] 是按 ANSI 代码页编码的窄字符串，路径含中文时 std::filesystem
    // 直接由 char* 构造会抛 "Illegal byte sequence"。改用宽字符接口取路径。
    wchar_t modulePath[MAX_PATH];
    const DWORD length = ::GetModuleFileNameW(nullptr, modulePath, MAX_PATH);
    if (length > 0 && length < MAX_PATH) {
        const fs::path exeDir = fs::path(modulePath).parent_path();
        candidates.push_back(exeDir / "web");
        candidates.push_back(exeDir / "../web");
        candidates.push_back(exeDir / "../../web");
    }
#else
    const fs::path executable = fs::absolute(argv0, ec);
    if (!ec) {
        const fs::path exeDir = executable.parent_path();
        candidates.push_back(exeDir / "web");
        candidates.push_back(exeDir / "../web");
        candidates.push_back(exeDir / "../../web");
    }
#endif
    for (const fs::path& candidate : candidates) {
        if (fs::exists(candidate / "index.html", ec)) {
            return fs::weakly_canonical(candidate, ec);
        }
    }
    return {};
}

void openBrowser(int port) {
#ifdef _WIN32
    const std::string command = "start \"\" http://localhost:" + std::to_string(port);
#elif defined(__APPLE__)
    const std::string command = "open http://localhost:" + std::to_string(port);
#else
    const std::string command = "xdg-open http://localhost:" + std::to_string(port) + " >/dev/null 2>&1";
#endif
    std::system(command.c_str());
}

int readIntParam(const httplib::Request& req, const char* name, bool& ok) {
    if (!req.has_param(name)) {
        ok = false;
        return -1;
    }
    try {
        std::size_t used = 0;
        const std::string value = req.get_param_value(name);
        const int result = std::stoi(value, &used);
        if (used != value.size()) {
            ok = false;
            return -1;
        }
        return result;
    } catch (...) {
        ok = false;
        return -1;
    }
}

void setCommonHeaders(httplib::Response& res) {
    res.set_header("Cache-Control", "no-store");
    res.set_header("X-Content-Type-Options", "nosniff");
}

}  // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
#endif

    bool openPage = true;
    for (int i = 1; i < argc; ++i) {
        if (std::string(argv[i]) == "--no-open") openPage = false;
    }

    const std::filesystem::path webRoot = findWebRoot(argv[0]);
    if (webRoot.empty()) {
        std::cerr << "找不到前端目录 web/。请在项目根目录运行，或先执行 CMake 构建。\n";
        return 1;
    }

    TransitSystem system;
    httplib::Server server;
    server.set_default_headers({{"Cache-Control", "no-store"}});
    server.set_file_extension_and_mimetype_mapping("html", "text/html; charset=utf-8");
    server.set_file_extension_and_mimetype_mapping("css", "text/css; charset=utf-8");
    server.set_file_extension_and_mimetype_mapping("js", "application/javascript; charset=utf-8");
    server.set_file_extension_and_mimetype_mapping("svg", "image/svg+xml");

    server.Get("/api/network", [&](const httplib::Request&, httplib::Response& res) {
        setCommonHeaders(res);
        res.set_content(networkJson(system), "application/json; charset=utf-8");
    });

    server.Get("/api/route", [&](const httplib::Request& req, httplib::Response& res) {
        setCommonHeaders(res);
        bool ok = true;
        const int from = readIntParam(req, "from", ok);
        const int to = readIntParam(req, "to", ok);
        if (!ok) {
            res.status = 400;
            res.set_content("{\"ok\":false,\"message\":\"参数 from / to 必须是整数\"}",
                            "application/json; charset=utf-8");
            return;
        }
        const std::string modeText = req.has_param("mode") ? req.get_param_value("mode") : "best";
        const Mode mode = TransitSystem::parseMode(modeText);
        res.set_content(routeJson(system, from, to, mode),
                        "application/json; charset=utf-8");
    });

    server.Get("/api/ping", [&](const httplib::Request&, httplib::Response& res) {
        setCommonHeaders(res);
        res.set_content("{\"ok\":true,\"service\":\"bus-route\"}",
                        "application/json; charset=utf-8");
    });

    if (!server.set_mount_point("/", webRoot.string())) {
        std::cerr << "无法挂载前端目录: " << webRoot << "\n";
        return 1;
    }

    constexpr int port = 8080;
    // 只监听本机回环地址：浏览器能访问，外部设备不能访问，也不会触发局域网防火墙提示。
    if (!server.bind_to_port("127.0.0.1", port)) {
        std::cerr << "端口 " << port << " 被占用，请关闭占用程序后重试。\n";
        return 1;
    }

    std::cout << "\n==============================================\n";
    std::cout << "  城市公交查询系统  City Bus Router\n";
    std::cout << "  站点 100 个 / 线路 17 条 / 换乘算法 Dijkstra\n";
    std::cout << "  http://localhost:" << port << "\n";
    std::cout << "  按 Ctrl+C 结束服务\n";
    std::cout << "==============================================\n\n";

    if (openPage) openBrowser(port);
    if (!server.listen_after_bind()) {
        std::cerr << "HTTP 服务启动失败。\n";
        return 1;
    }
    return 0;
}
