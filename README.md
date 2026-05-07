
# Calendar Scheduler

一个基于 FastAPI 的个人日历与日程管理小应用，提供黄历/节假日信息展示、日程增删改查，以及日历和日程数据的导入导出能力。

![桌面端示例](./example-desktop.png)
![移动端示例](./example-mobile.png)

## 功能特性

- 月历视图，支持切换月份与快速回到今天
- 日期详情展示，包括农历、节气、节假日、宜忌等信息
- 日程管理，支持全天/上午/下午/晚上/凌晨快捷时段
- 日程完成状态切换、编辑与删除
- 日历数据导入/导出
- 日程数据导入/导出
- 首次启动自动初始化 `data/` 目录和基础文件

## 技术栈

- 后端：FastAPI
- 前端：原生 HTML / CSS / JavaScript
- 数据存储：SQLite + JSON 导入导出文件
- 运行方式：本地 Python 或 Docker

## 项目结构

```text
cal/
├─ app.py                   # FastAPI 入口与全部接口逻辑
├─ requirements.txt         # Python 依赖
├─ Dockerfile               # 容器构建配置
├─ templates/
│  └─ index.html            # 页面模板
├─ static/
│  ├─ app.js                # 前端交互逻辑
│  └─ style.css             # 页面样式
└─ data/                    # 运行时数据目录
   ├─ calendar.json         # 原始/同步后的日历数据
   ├─ schedule.json         # 原始/同步后的日程数据
   └─ calendar_schedule.db  # SQLite 数据库
```

## 本地运行

### 1. 安装依赖

```bash
python3 -m pip install -r requirements.txt -i https://pypi.mirrors.ustc.edu.cn/simple
```

### 2. 启动服务

```bash
python3 app.py
```

或使用：

```bash
python3 -m uvicorn app:app --host 0.0.0.0 --port 8000 --reload
```

### 3. 访问页面

```text
http://localhost:8000
```

## Docker 运行

### 构建镜像

```bash
docker build -t hky3535/cal:latest .
```

### 启动容器

```bash
docker run -d \
  --name cal \
  --restart always \
  -p 3025:8000 \
  -v /data/app/cal:/app/data \
  crpi-h0wwm9z8sgymi77k.cn-shanghai.personal.cr.aliyuncs.com/hky3535/server:cal
```

## 数据说明

应用会使用以下几个数据文件：

- `data/calendar_schedule.db`：主数据库，日程和日历数据都会写入这里
- `data/calendar.json`：日历 JSON 备份/同步文件
- `data/schedule.json`：日程 JSON 备份/同步文件
- `data/calendar.export.json`：导出日历时生成
- `data/schedule.export.json`：导出日程时生成

应用启动时会自动执行以下行为：

- 若 `data/` 不存在则自动创建
- 若 `schedule.json` 不存在则初始化为空日程结构
- 若 `calendar.json` 不存在则初始化为空对象
- 若数据库为空，则自动从已有 JSON 文件迁移数据

## API 概览

### 页面与初始化

- `GET /`：返回前端页面
- `GET /api/config`：返回当前年份日历和全部日程
- `GET /api/calendar/{year}`：获取指定年份日历数据

### 日程接口

- `GET /api/schedules`：获取全部日程
- `GET /api/schedules?date=YYYY-MM-DD`：按日期筛选日程
- `POST /api/schedules`：创建日程
- `PUT /api/schedules/{id}`：更新日程
- `DELETE /api/schedules/{id}`：删除日程

### 导入导出接口

- `GET /api/export/calendar`：导出日历 JSON
- `GET /api/export/schedule`：导出日程 JSON
- `POST /api/import/calendar`：导入日历 JSON
- `POST /api/import/schedule`：导入日程 JSON

## 日程字段说明

创建和更新日程时使用的主要字段如下：

```json
{
  "date": "2026-05-07",
  "start_time": "09:00",
  "end_time": "10:30",
  "period_label": null,
  "content": "和客户开会",
  "completed": false
}
```

说明：

- `date`：日期，格式为 `YYYY-MM-DD`
- `start_time` / `end_time`：具体时间，格式为 `HH:MM`
- `period_label`：快捷时段，可选值为 `all_day`、`morning`、`afternoon`、`evening`、`late_night`
- `content`：日程内容
- `completed`：是否完成，仅更新时使用

当未填写 `start_time` 和 `end_time` 时，后端会根据 `period_label` 自动补全：

- `all_day` -> `00:00` ~ `24:00`
- `late_night` -> `00:00` ~ `06:00`
- `morning` -> `06:00` ~ `12:00`
- `afternoon` -> `12:00` ~ `18:00`
- `evening` -> `18:00` ~ `24:00`

## 生成日历数据

项目中的日历数据可以通过第三方节假日/黄历接口预生成后导入。你原本写的脚本思路可以继续使用，下面整理成一个更完整的版本：

```python
import json
import time

import requests

app_id = "..."

calendar = {}
for year in ["2022", "2023", "2024", "2025", "2026"]:
    url = (
        f"https://www.mxnzp.com/api/holiday/list/year/{year}"
        f"?ignoreHoliday=false&app_id={app_id}"
    )
    data = requests.get(url, timeout=30).json()["data"]
    calendar[year] = data
    time.sleep(3)

with open("calendar.json", "w", encoding="utf-8") as file:
    json.dump(calendar, file, ensure_ascii=False, indent=2)
```

生成后的 `calendar.json` 可以通过页面中的“导入日历”功能导入，或者直接放到 `data/calendar.json` 后重启应用。
