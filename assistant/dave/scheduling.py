"""Schedule complete tasks using DayPilot's priority, deadline, and creation order."""

from datetime import datetime, timedelta, timezone

PRIORITY = {"high": 0, "medium": 1, "low": 2}


def ordered_windows(windows):
    windows = sorted(windows)
    if not windows:
        raise ValueError("Choose at least one working window.")
    for index, (start, end) in enumerate(windows):
        if start >= end or (index and start < windows[index - 1][1]):
            raise ValueError("Working windows must have positive duration and cannot overlap.")
    return windows


def free_windows(windows, busy):
    """Subtract half-open busy intervals without joining separate work windows."""
    merged = []
    for start, end in sorted(busy):
        if start >= end:
            raise ValueError("Busy intervals must have positive duration.")
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))

    for start, end in windows:
        cursor = start
        for left, right in merged:
            if left >= end or cursor >= end:
                break
            if right <= cursor:
                continue
            if cursor < left:
                yield cursor, left
            cursor = max(cursor, right)
        if cursor < end:
            yield cursor, end


def allocate(tasks, windows, break_minutes, busy=()):
    windows = ordered_windows(windows)
    available = list(free_windows(windows, busy))

    slots = []
    unscheduled = []
    cursor = windows[0][0]
    no_deadline = datetime.max.replace(tzinfo=timezone.utc)
    ranked = sorted(tasks, key=lambda t: (
        PRIORITY[t.priority], datetime.fromisoformat(t.deadline) if t.deadline else no_deadline, t.id,
    ))
    for task in ranked:
        for start, end in available:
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
