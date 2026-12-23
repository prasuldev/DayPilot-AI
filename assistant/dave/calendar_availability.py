"""Read only availability from Google Events.list, using the calendar's local dates."""

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo


def _local_instant(local, zone_name):
    if not isinstance(zone_name, str) or not zone_name:
        raise ValueError("Missing calendar time zone")
    zone = ZoneInfo(zone_name)
    # Without an explicit UTC offset a repeated or skipped wall time is unsafe.
    first = local.replace(tzinfo=zone, fold=0)
    if first.utcoffset() != local.replace(tzinfo=zone, fold=1).utcoffset():
        raise ValueError("Ambiguous or nonexistent local time")
    return first.astimezone(timezone.utc)


def _instant(boundary, calendar_zone):
    if not isinstance(boundary, dict) or ("date" in boundary) == ("dateTime" in boundary):
        raise ValueError("Invalid event boundary")
    if "date" in boundary:
        midnight = datetime.combine(date.fromisoformat(boundary["date"]), time.min)
        return _local_instant(midnight, calendar_zone)
    raw = boundary["dateTime"]
    if not isinstance(raw, str) or "T" not in raw:
        raise ValueError("Missing event time")
    stamp = datetime.fromisoformat(raw)
    if stamp.tzinfo is None:
        return _local_instant(stamp, boundary.get("timeZone"))
    return stamp.astimezone(timezone.utc)


def _intervals(page):
    for item in page["items"]:
        if not isinstance(item, dict):
            raise ValueError("Invalid calendar item")
        if item.get("status") == "cancelled" or item.get("transparency") == "transparent":
            continue
        start = _instant(item["start"], page.get("timeZone"))
        end = _instant(item["end"], page.get("timeZone"))
        if ("date" in item["start"]) != ("date" in item["end"]) or start >= end:
            raise ValueError("Invalid busy interval")
        yield start, end


async def read_busy(start, end, fetch_page):
    # Google ignores fractional seconds in query bounds. Round outwards.
    upper = end.replace(microsecond=0)
    if end.microsecond:
        upper += timedelta(seconds=1)
    params = {
        "timeMin": start.replace(microsecond=0).isoformat(),
        "timeMax": upper.isoformat(),
        "singleEvents": "true", "showDeleted": "false", "maxResults": 2500,
        "fields": "timeZone,nextPageToken,items(status,transparency,start,end)",
    }
    busy = []
    seen = set()
    while True:
        page = await fetch_page(dict(params))
        if not isinstance(page, dict) or "error" in page or not isinstance(page.get("items"), list):
            raise ValueError("Incomplete calendar page")
        busy.extend(_intervals(page))
        if "nextPageToken" not in page:
            return busy
        token = page["nextPageToken"]
        if not isinstance(token, str) or not token.strip() or token in seen:
            raise ValueError("Invalid calendar pagination")
        seen.add(token)
        params["pageToken"] = token
