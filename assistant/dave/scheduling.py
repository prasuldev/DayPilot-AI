"""Schedule complete tasks using DayPilot's priority, deadline, and creation order."""

from datetime import datetime, timedelta, timezone

PRIORITY = {"high": 0, "medium": 1, "low": 2}


def allocate(tasks, windows, break_minutes):
    windows = sorted(windows)
    for index, (start, end) in enumerate(windows):
        if start >= end or (index and start < windows[index - 1][1]):
            raise ValueError("Working windows must have positive duration and cannot overlap.")

    slots = []
    unscheduled = []
    cursor = windows[0][0]
    no_deadline = datetime.max.replace(tzinfo=timezone.utc)
    ranked = sorted(tasks, key=lambda t: (
        PRIORITY[t.priority], datetime.fromisoformat(t.deadline) if t.deadline else no_deadline, t.id,
    ))
    for task in ranked:
        for start, end in windows:
            slot_start = max(cursor, start)
            slot_end = slot_start + timedelta(minutes=task.minutes)
            if slot_end <= end:
                slots.append({
                    "task_id": task.id, "title": task.title,
                    "start": slot_start.isoformat(), "end": slot_end.isoformat(),
                })
                cursor = slot_end + timedelta(minutes=break_minutes)
                break
        else:
            unscheduled.append(task.id)
    return {"slots": slots, "unscheduled_task_ids": unscheduled}
