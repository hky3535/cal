from __future__ import annotations

import json
import sqlite3
import threading
from datetime import date
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator


BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"
SCHEDULE_JSON_FILE = DATA_DIR / "schedule.json"
CALENDAR_JSON_FILE = DATA_DIR / "calendar.json"
DB_FILE = DATA_DIR / "calendar_schedule.db"
EXPORT_CALENDAR_FILE = DATA_DIR / "calendar.export.json"
EXPORT_SCHEDULE_FILE = DATA_DIR / "schedule.export.json"
DB_LOCK = threading.Lock()


class ScheduleCreate(BaseModel):
    date: str = Field(..., description="YYYY-MM-DD")
    start_time: str | None = Field(default=None, description="HH:MM")
    end_time: str | None = Field(default=None, description="HH:MM")
    period_label: str | None = Field(default=None, description="all_day/morning/afternoon/evening/late_night")
    content: str = Field(..., min_length=1, max_length=200)

    @field_validator("date")
    @classmethod
    def validate_date(cls, value: str) -> str:
        parts = value.split("-")
        if len(parts) != 3 or any(not item.isdigit() for item in parts):
            raise ValueError("date must be YYYY-MM-DD")
        return value

    @field_validator("start_time", "end_time")
    @classmethod
    def validate_time(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        parts = value.split(":")
        if len(parts) != 2 or any(not item.isdigit() for item in parts):
            raise ValueError("time must be HH:MM")
        hour, minute = map(int, parts)
        if hour == 24 and minute == 0:
            return "24:00"
        if hour not in range(24) or minute not in range(60):
            raise ValueError("time is out of range")
        return f"{hour:02d}:{minute:02d}"

    @field_validator("period_label")
    @classmethod
    def validate_period_label(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        allowed = {"all_day", "morning", "afternoon", "evening", "late_night"}
        if value not in allowed:
            raise ValueError("invalid period label")
        return value

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("content cannot be empty")
        return cleaned


class ScheduleUpdate(BaseModel):
    start_time: str | None = Field(default=None, description="HH:MM")
    end_time: str | None = Field(default=None, description="HH:MM")
    period_label: str | None = Field(default=None, description="all_day/morning/afternoon/evening/late_night")
    content: str = Field(..., min_length=1, max_length=200)
    completed: bool = False

    @field_validator("start_time", "end_time")
    @classmethod
    def validate_time(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        parts = value.split(":")
        if len(parts) != 2 or any(not item.isdigit() for item in parts):
            raise ValueError("time must be HH:MM")
        hour, minute = map(int, parts)
        if hour == 24 and minute == 0:
            return "24:00"
        if hour not in range(24) or minute not in range(60):
            raise ValueError("time is out of range")
        return f"{hour:02d}:{minute:02d}"

    @field_validator("period_label")
    @classmethod
    def validate_period_label(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        allowed = {"all_day", "morning", "afternoon", "evening", "late_night"}
        if value not in allowed:
            raise ValueError("invalid period label")
        return value

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("content cannot be empty")
        return cleaned


def ensure_base_files() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STATIC_DIR.mkdir(parents=True, exist_ok=True)
    TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)

    if not SCHEDULE_JSON_FILE.exists():
        SCHEDULE_JSON_FILE.write_text(
            json.dumps({"items": []}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    if not CALENDAR_JSON_FILE.exists():
        CALENDAR_JSON_FILE.write_text("{}", encoding="utf-8")


def read_json(path: Path, fallback: dict[str, Any] | None = None) -> dict[str, Any]:
    default_value = {} if fallback is None else fallback
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return default_value


def write_json(path: Path, payload: dict[str, Any]) -> None:
    temp_path = path.with_suffix(f"{path.suffix}.tmp")
    temp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    temp_path.replace(path)


def get_db_connection() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_FILE)
    connection.row_factory = sqlite3.Row
    return connection


def init_db() -> None:
    with get_db_connection() as connection:
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS schedules (
                id INTEGER PRIMARY KEY,
                date TEXT NOT NULL,
                start_time TEXT NOT NULL,
                end_time TEXT NOT NULL,
                period_label TEXT,
                content TEXT NOT NULL,
                completed INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS calendar_years (
                year TEXT PRIMARY KEY,
                payload TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_schedules_date_time
            ON schedules (date, start_time, end_time, id)
            """
        )
        connection.commit()


def migrate_json_to_db_if_needed() -> None:
    with DB_LOCK:
        with get_db_connection() as connection:
            schedule_count = connection.execute("SELECT COUNT(*) FROM schedules").fetchone()[0]
            calendar_count = connection.execute("SELECT COUNT(*) FROM calendar_years").fetchone()[0]

            if schedule_count == 0:
                payload = read_json(SCHEDULE_JSON_FILE, fallback={"items": []})
                items = payload.get("items", [])
                if isinstance(items, list):
                    for item in items:
                        if not isinstance(item, dict):
                            continue
                        connection.execute(
                            """
                            INSERT OR REPLACE INTO schedules
                            (id, date, start_time, end_time, period_label, content, completed)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                item.get("id"),
                                item.get("date", ""),
                                item.get("start_time", ""),
                                item.get("end_time", ""),
                                item.get("period_label"),
                                item.get("content", ""),
                                1 if item.get("completed") else 0,
                            ),
                        )

            if calendar_count == 0:
                payload = read_json(CALENDAR_JSON_FILE, fallback={})
                if isinstance(payload, dict):
                    for year, months in payload.items():
                        if not isinstance(months, list):
                            continue
                        connection.execute(
                            """
                            INSERT OR REPLACE INTO calendar_years (year, payload)
                            VALUES (?, ?)
                            """,
                            (str(year), json.dumps(months, ensure_ascii=False)),
                        )

            connection.commit()


def export_schedule_payload() -> dict[str, Any]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT id, date, start_time, end_time, period_label, content, completed
            FROM schedules
            ORDER BY date, start_time, end_time, id
            """
        ).fetchall()

    return {
        "items": [
            {
                "id": row["id"],
                "date": row["date"],
                "start_time": row["start_time"],
                "end_time": row["end_time"],
                "period_label": row["period_label"],
                "content": row["content"],
                "completed": bool(row["completed"]),
            }
            for row in rows
        ]
    }


def export_calendar_payload() -> dict[str, Any]:
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT year, payload FROM calendar_years ORDER BY year"
        ).fetchall()

    result: dict[str, Any] = {}
    for row in rows:
        try:
            result[row["year"]] = json.loads(row["payload"])
        except json.JSONDecodeError:
            result[row["year"]] = []
    return result


def load_schedules() -> list[dict[str, Any]]:
    return export_schedule_payload()["items"]


def get_calendar_months_for_year(year: int) -> list[dict[str, Any]]:
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT payload FROM calendar_years WHERE year = ?",
            (str(year),),
        ).fetchone()

    if row is None:
        return []

    try:
        payload = json.loads(row["payload"])
    except json.JSONDecodeError:
        return []

    return payload if isinstance(payload, list) else []


def validate_uploaded_json(upload: UploadFile, expected_key: str | None = None) -> dict[str, Any]:
    try:
        payload = json.loads(upload.file.read().decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="invalid json file") from exc

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="json root must be an object")

    if expected_key and expected_key not in payload:
        raise HTTPException(status_code=400, detail=f"missing required key: {expected_key}")

    return payload


def replace_calendar_from_payload(payload: dict[str, Any]) -> None:
    with DB_LOCK:
        with get_db_connection() as connection:
            connection.execute("DELETE FROM calendar_years")
            for year, months in payload.items():
                if not isinstance(months, list):
                    continue
                connection.execute(
                    """
                    INSERT INTO calendar_years (year, payload)
                    VALUES (?, ?)
                    """,
                    (str(year), json.dumps(months, ensure_ascii=False)),
                )
            connection.commit()
    write_json(CALENDAR_JSON_FILE, payload)


def replace_schedules_from_payload(payload: dict[str, Any]) -> None:
    items = payload.get("items", [])
    if not isinstance(items, list):
        raise HTTPException(status_code=400, detail="items must be a list")

    with DB_LOCK:
        with get_db_connection() as connection:
            connection.execute("DELETE FROM schedules")
            for item in items:
                if not isinstance(item, dict):
                    continue
                connection.execute(
                    """
                    INSERT INTO schedules
                    (id, date, start_time, end_time, period_label, content, completed)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item.get("id"),
                        item.get("date", ""),
                        item.get("start_time", ""),
                        item.get("end_time", ""),
                        item.get("period_label"),
                        item.get("content", ""),
                        1 if item.get("completed") else 0,
                    ),
                )
            connection.commit()
    write_json(SCHEDULE_JSON_FILE, payload)


def resolve_schedule_time(
    start_time: str | None,
    end_time: str | None,
    period_label: str | None,
) -> tuple[str, str, str | None]:
    if start_time and end_time:
        return start_time, end_time, None

    period_map = {
        "all_day": ("00:00", "24:00"),
        "late_night": ("00:00", "06:00"),
        "morning": ("06:00", "12:00"),
        "afternoon": ("12:00", "18:00"),
        "evening": ("18:00", "24:00"),
    }
    selected_label = period_label or "all_day"
    resolved = period_map.get(selected_label)
    if resolved is None:
        raise HTTPException(status_code=400, detail="invalid schedule time")
    return resolved[0], resolved[1], selected_label


ensure_base_files()
init_db()
migrate_json_to_db_if_needed()

app = FastAPI(title="Personal Scheduler")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", response_class=HTMLResponse)
def index() -> str:
    index_file = TEMPLATES_DIR / "index.html"
    return index_file.read_text(encoding="utf-8")


@app.get("/api/config")
def get_config() -> dict[str, Any]:
    current_year = date.today().year
    return {
        "calendar": {
            "year": current_year,
            "months": get_calendar_months_for_year(current_year),
        },
        "schedules": {"items": load_schedules()},
    }


@app.get("/api/calendar/{year}")
def get_calendar_by_year(year: int) -> dict[str, Any]:
    months = get_calendar_months_for_year(year)
    return {"year": year, "months": months}


@app.get("/api/schedules")
def get_schedules(date: str | None = None) -> dict[str, Any]:
    items = load_schedules()
    if date:
        items = [item for item in items if item["date"] == date]
    items.sort(key=lambda item: (item["date"], item["start_time"], item["end_time"], item["id"]))
    return {"items": items}


@app.post("/api/schedules")
def create_schedule(payload: ScheduleCreate) -> dict[str, Any]:
    start_time, end_time, period_label = resolve_schedule_time(
        payload.start_time,
        payload.end_time,
        payload.period_label,
    )

    with DB_LOCK:
        with get_db_connection() as connection:
            duplicate = connection.execute(
                """
                SELECT id, date, start_time, end_time, period_label, content, completed
                FROM schedules
                WHERE date = ? AND start_time = ? AND end_time = ? AND content = ?
                LIMIT 1
                """,
                (payload.date, start_time, end_time, payload.content),
            ).fetchone()

            if duplicate is not None:
                return {
                    "id": duplicate["id"],
                    "date": duplicate["date"],
                    "start_time": duplicate["start_time"],
                    "end_time": duplicate["end_time"],
                    "period_label": duplicate["period_label"],
                    "content": duplicate["content"],
                    "completed": bool(duplicate["completed"]),
                }

            cursor = connection.execute(
                """
                INSERT INTO schedules (date, start_time, end_time, period_label, content, completed)
                VALUES (?, ?, ?, ?, ?, 0)
                """,
                (payload.date, start_time, end_time, period_label, payload.content),
            )
            connection.commit()
            schedule_id = cursor.lastrowid

            row = connection.execute(
                """
                SELECT id, date, start_time, end_time, period_label, content, completed
                FROM schedules
                WHERE id = ?
                """,
                (schedule_id,),
            ).fetchone()

    return {
        "id": row["id"],
        "date": row["date"],
        "start_time": row["start_time"],
        "end_time": row["end_time"],
        "period_label": row["period_label"],
        "content": row["content"],
        "completed": bool(row["completed"]),
    }


@app.delete("/api/schedules/{schedule_id}")
def delete_schedule(schedule_id: int) -> dict[str, Any]:
    with DB_LOCK:
        with get_db_connection() as connection:
            cursor = connection.execute("DELETE FROM schedules WHERE id = ?", (schedule_id,))
            connection.commit()
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="schedule not found")
    return {"ok": True}


@app.put("/api/schedules/{schedule_id}")
def update_schedule(schedule_id: int, payload: ScheduleUpdate) -> dict[str, Any]:
    start_time, end_time, period_label = resolve_schedule_time(
        payload.start_time,
        payload.end_time,
        payload.period_label,
    )

    with DB_LOCK:
        with get_db_connection() as connection:
            cursor = connection.execute(
                """
                UPDATE schedules
                SET start_time = ?, end_time = ?, period_label = ?, content = ?, completed = ?
                WHERE id = ?
                """,
                (start_time, end_time, period_label, payload.content, 1 if payload.completed else 0, schedule_id),
            )
            connection.commit()
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="schedule not found")

            row = connection.execute(
                """
                SELECT id, date, start_time, end_time, period_label, content, completed
                FROM schedules
                WHERE id = ?
                """,
                (schedule_id,),
            ).fetchone()

    return {
        "id": row["id"],
        "date": row["date"],
        "start_time": row["start_time"],
        "end_time": row["end_time"],
        "period_label": row["period_label"],
        "content": row["content"],
        "completed": bool(row["completed"]),
    }


@app.get("/api/export/calendar")
def export_calendar() -> FileResponse:
    payload = export_calendar_payload()
    write_json(CALENDAR_JSON_FILE, payload)
    write_json(EXPORT_CALENDAR_FILE, payload)
    return FileResponse(EXPORT_CALENDAR_FILE, media_type="application/json", filename="calendar.json")


@app.get("/api/export/schedule")
def export_schedule() -> FileResponse:
    payload = export_schedule_payload()
    write_json(SCHEDULE_JSON_FILE, payload)
    write_json(EXPORT_SCHEDULE_FILE, payload)
    return FileResponse(EXPORT_SCHEDULE_FILE, media_type="application/json", filename="schedule.json")


@app.post("/api/import/calendar")
def import_calendar(file: UploadFile = File(...)) -> dict[str, Any]:
    payload = validate_uploaded_json(file)
    replace_calendar_from_payload(payload)
    return {"ok": True}


@app.post("/api/import/schedule")
def import_schedule(file: UploadFile = File(...)) -> dict[str, Any]:
    payload = validate_uploaded_json(file, expected_key="items")
    replace_schedules_from_payload(payload)
    return {"ok": True}


if __name__ == "__main__":
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
