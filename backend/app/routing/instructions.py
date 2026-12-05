"""English turn-by-turn instructions from OSRM route steps (for the crew app's navigation view).

OSRM returns maneuvers as {type, modifier, exit, bearing_after} plus the road `name` / `ref`; this builds the text
("Turn right onto Breiter Weg", "At the roundabout, take the 2nd exit", "You have arrived at Klinikum Magdeburg").
A small subset of the osrm-text-instructions rules: enough for spoken and on-screen guidance in a demo.
"""
from __future__ import annotations

_COMPASS = ("north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest")


def ordinal(n: int) -> str:
    if 10 <= n % 100 <= 20:
        return f"{n}th"
    suffix = {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def compass(bearing: float | None) -> str:
    if bearing is None:
        return ""
    return _COMPASS[int(((bearing % 360) + 22.5) // 45) % 8]


def road_name(step: dict) -> str:
    name = (step.get("name") or "").strip()
    ref = (step.get("ref") or "").strip()
    if name and ref and ref not in name:
        return f"{name} ({ref})"
    return name or ref


def _side(modifier: str | None) -> str:
    """'slight left' / 'sharp left' / 'left' -> 'left' (same for right); else ''."""
    m = modifier or ""
    return "left" if "left" in m else "right" if "right" in m else ""


def instruction(step: dict, destination: str | None = None) -> str:
    """One English sentence for an OSRM step (`step["maneuver"]` holds type / modifier / exit / bearing_after)."""
    man = step.get("maneuver") or {}
    kind = man.get("type") or "turn"
    mod = man.get("modifier")
    road = road_name(step)
    onto = f" onto {road}" if road else ""
    towards = (step.get("destinations") or "").strip()
    side = _side(mod)

    if kind == "depart":
        d = compass(man.get("bearing_after"))
        head = f"Head {d}" if d else "Start"
        return f"{head} on {road}" if road else head
    if kind == "arrive":
        where = f"You have arrived at {destination}" if destination else "You have arrived at your destination"
        return f"{where}, on the {side}" if side else where
    if kind in ("roundabout", "rotary"):
        place = f"the {step['rotary_name']} roundabout" if step.get("rotary_name") else "the roundabout"
        n = man.get("exit")
        return f"At {place}, take the {ordinal(int(n))} exit{onto}" if n else f"Enter {place}{onto}"
    if kind == "roundabout turn":
        return f"At the roundabout, turn {side}{onto}" if side else f"At the roundabout, continue straight{onto}"
    if kind in ("exit roundabout", "exit rotary"):
        return f"Exit the roundabout{onto}"
    if kind == "merge":
        return f"Merge {side}{onto}" if side else f"Merge{onto}"
    if kind in ("on ramp", "ramp"):
        base = f"Take the ramp on the {side}" if side else "Take the ramp"
        return f"{base} towards {towards}" if towards else f"{base}{onto}"
    if kind == "off ramp":
        base = f"Take the exit on the {side}" if side else "Take the exit"
        return f"{base} towards {towards}" if towards else f"{base}{onto}"
    if kind == "fork":
        base = f"Keep {side} at the fork" if side else "Keep straight at the fork"
        return f"{base}{onto}"
    if kind == "end of road":
        return f"At the end of the road, turn {side}{onto}" if side else f"At the end of the road, continue{onto}"
    if mod == "uturn":
        return f"Make a U-turn{onto}"
    if kind == "new name":
        return f"Continue onto {road}" if road else "Continue"
    if kind == "continue":
        if side and "slight" not in (mod or ""):
            return f"Turn {side} to stay on {road}" if road else f"Turn {side}"
        if side:
            return f"Keep {side}{onto}"
        return f"Continue straight on {road}" if road else "Continue straight"
    if kind in ("use lane", "notification"):
        return f"Continue on {road}" if road else "Continue"
    # "turn" and anything unknown
    if not mod or mod == "straight":
        return f"Continue straight{onto}"
    return f"Turn {mod}{onto}"


def steps_from_osrm(route: dict, destination: str | None = None) -> list[dict]:
    """Flat step list for the app: one entry per maneuver of every leg of an OSRM route."""
    out: list[dict] = []
    for leg in route.get("legs") or []:
        for st in leg.get("steps") or []:
            man = st.get("maneuver") or {}
            loc = man.get("location") or [None, None]
            out.append({
                "instruction": instruction(st, destination),
                "type": man.get("type") or "turn",
                "modifier": man.get("modifier"),
                "exit": man.get("exit"),
                "name": road_name(st),
                "distance_m": round(float(st.get("distance") or 0.0), 1),
                "duration_s": round(float(st.get("duration") or 0.0), 1),
                "location": [round(float(loc[0]), 6), round(float(loc[1]), 6)] if loc[0] is not None else None,
                "bearing_after": man.get("bearing_after"),
            })
    return out
