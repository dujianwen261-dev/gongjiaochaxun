#构建脚本：设置 C++17、生成 bus_route 和 route_test
# 两个 exe、链接 ws2_32/线程库、静态链接、sync_web 同步前端、注册 ctest

cmake_minimum_required(VERSION 3.20)
project(bus_route LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(Threads REQUIRED)

add_executable(bus_route
    src/main.cpp
    src/transit.cpp
)

target_include_directories(bus_route PRIVATE third_party)
target_link_libraries(bus_route PRIVATE Threads::Threads)

if (WIN32)
    target_link_libraries(bus_route PRIVATE ws2_32)
endif ()

if (MINGW)
    # httplib 0.64 要求 _WIN32_WINNT >= Windows 10，否则 CreateFile2 不可见。
    target_compile_definitions(bus_route PRIVATE _WIN32_WINNT=0x0A00)
    # 只静态链接 gcc/stdc++，不整体 -static：CLion 自带 MinGW 是 MSVCRT 变体，
    # 整体静态会拉入 UCRT 专用符号 __intrinsic_setjmpex / __ms_vsnprintf 导致链接失败。
    target_link_options(bus_route PRIVATE -static-libgcc -static-libstdc++)
endif ()

if (MSVC)
    # 源代码是 UTF-8，保证中文站点名不乱码
    target_compile_options(bus_route PRIVATE /utf-8)
endif ()

# 每次构建都把前端复制到可执行文件旁边，CLion 里直接点 Run 就能找到 web/ 目录。
# 独立成 ALL 目标后，改动 HTML/CSS/JS 再构建也会同步，不依赖 C++ 代码是否变化。
file(GLOB WEB_FILES CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/web/*")
add_custom_target(sync_web ALL
    COMMAND ${CMAKE_COMMAND} -E copy_directory
            "${CMAKE_SOURCE_DIR}/web"
            "$<TARGET_FILE_DIR:bus_route>/web"
    DEPENDS ${WEB_FILES}
    COMMENT "Copying web assets..."
)
add_dependencies(sync_web bus_route)

# 把 libwinpthread-1.dll 复制到可执行文件旁边。
# 系统 PATH 上 D:\download 和 D:\download\ucrt64\bin 里的同名 DLL 是残缺版本，
# 会被优先加载，导致程序以 0xC0000139 (ENTRYPOINT_NOT_FOUND) 直接退出。
if (MINGW)
    get_filename_component(_mingw_bin "${CMAKE_CXX_COMPILER}" DIRECTORY)
    add_custom_target(copy_runtime ALL
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${_mingw_bin}/libwinpthread-1.dll"
                "$<TARGET_FILE_DIR:bus_route>/libwinpthread-1.dll"
        COMMENT "Copying libwinpthread-1.dll..."
    )
    add_dependencies(copy_runtime bus_route)
endif ()

# 可选的算法自检：遍历 9900 对起终点 × 3 种模式，检查路径合法性与目标函数性质。
option(BUS_ROUTE_BUILD_TESTS "Build the route self-test" ON)
if (BUS_ROUTE_BUILD_TESTS)
    enable_testing()
    add_executable(route_test
        tests/route_test.cpp
        src/transit.cpp
    )
    target_include_directories(route_test PRIVATE src)
    if (MINGW)
        target_compile_definitions(route_test PRIVATE _WIN32_WINNT=0x0A00)
        target_link_options(route_test PRIVATE -static-libgcc -static-libstdc++)
    endif ()
    add_test(NAME route_test COMMAND route_test)
endif ()
