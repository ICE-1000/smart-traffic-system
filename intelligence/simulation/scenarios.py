"""Traffic SCENARIOS: watch the smart controller decide, side by side with a fixed timer.

Research/simulation component only — no output to any real signal controller.

Each scenario replays a few minutes of traffic at the junction twice, with the
SAME cars arriving at the SAME moments at the SAME speeds:

  * smart   — this project's controller: congestion engine + priority engine +
              safe signal simulator (exactly the engines used live), and
  * fixed   — a conventional fixed-time plan (every road 25 s in turn).

Vehicles are simulated individually with the Intelligent Driver Model (IDM,
Treiber et al. 2000): every car has its own desired speed, accelerates, keeps a
safe gap and brakes for the car ahead or for a red light. Queues, waiting times
and the speeds of cars still approaching therefore come out of the model rather
than being scripted.

Congestion prediction from speed: for every road, cars that are still moving
(not yet queued) are projected forward — distance to the back of the queue
divided by their current speed. Cars that will reach the queue within the
horizon are added to it:

    predicted queue (30 s) = cars queued now + moving cars whose
                             (distance to queue tail ÷ speed) <= 30 s

A falling average approach speed is the early warning that congestion is
building before the queue itself is long.

The smart controller is given the same look-ahead over a short horizon
(LOOKAHEAD_S): a road's demand is its queued cars plus cars that will reach the
stop line queue within that time. So it gives green to the road that is — or is
about to be — most congested, and keeps a green running while a fast group of
cars is still arriving.

Everything here is a model estimate for explanation and decision support, not
a measurement.
"""
from __future__ import annotations

import copy
import math
import random
from dataclasses import dataclass, field

from intelligence.congestion.engine import CongestionEngine
from intelligence.evaluation.comparison import FixedTimeController, FixedTimePlan
from intelligence.priority.engine import LABEL, PriorityConfig, PriorityEngine
from intelligence.simulation.signal import TRAFFIC_STATE, SignalConfig, SignalSimulator
from intelligence.types import APPROACHES, ApproachMeasurement, SignalColour

# ----------------------------------------------------------------- model constants
SECTION_M = 150.0  # monitored approach length upstream of the stop line
DT = 0.5  # simulation step (s)
FRAME_S = 1.0  # one recorded frame per second of simulated time
PREDICT_S = 30.0  # prediction horizon shown on the dashboard
LOOKAHEAD_S = 8.0  # how far ahead the smart controller looks when ranking roads
QUEUED_MS = 2.0  # below this speed (7.2 km/h) a car counts as queued
EXIT_M = -30.0  # cars are dropped once this far past the stop line

# class: (length m, desired speed mean / sd km/h, max acceleration m/s², share)
CLASSES: dict[str, tuple[float, float, float, float, float]] = {
    "car": (4.5, 48.0, 5.0, 1.6, 0.70),
    "motorcycle": (2.2, 50.0, 6.0, 2.0, 0.12),
    "bus": (12.0, 40.0, 4.0, 1.0, 0.08),
    "truck": (10.0, 38.0, 4.0, 0.9, 0.10),
}
CLASS_IDX = {c: i for i, c in enumerate(CLASSES)}
IDM_B = 2.0  # comfortable deceleration (m/s²)
IDM_S0 = 2.0  # minimum standstill gap (m)
IDM_T = 1.4  # desired time headway (s)
STAGE_IDX = {"green": 0, "yellow": 1, "all_red": 2}


# ----------------------------------------------------------------- scenario catalogue
@dataclass
class Scenario:
    id: str
    title: str
    summary: str  # one line, shown on the scenario card
    watch: str  # what to look for while it plays
    duration_s: int
    # piecewise-constant demand: approach -> [(from_s, vehicles per minute), ...]
    demand: dict[str, list[tuple[float, float]]]
    # fast groups of cars: (time_s, approach, count, speed_kmh)
    platoons: list[tuple[float, str, int, float]] = field(default_factory=list)


SCENARIOS: list[Scenario] = [
    Scenario(
        "morning_rush", "Morning rush into town",
        "Heavy traffic from the North heading into the CBD; the other roads are moderate.",
        "The North road builds the longest queue, so the smart controller serves it first and gives it longer greens. "
        "The fixed timer gives every road the same 25 s, so North's queue keeps growing.",
        300, {"north": [(0, 13)], "south": [(0, 5)], "east": [(0, 4)], "west": [(0, 2.5)]},
    ),
    Scenario(
        "evening_rush", "Evening rush out of town",
        "South and East are busy with traffic leaving the CBD; North and West are light.",
        "Two roads compete. Watch the smart controller alternate between South and East and skip the light roads when "
        "nobody is waiting there.",
        300, {"north": [(0, 2.5)], "south": [(0, 10)], "east": [(0, 9)], "west": [(0, 2)]},
    ),
    Scenario(
        "east_surge", "Sudden surge on the East road",
        "Normal traffic, then a sudden wave of cars on the East road (e.g. an event or market closing).",
        "Before the East queue is long, the approaching cars slow down and the prediction turns red — the smart "
        "controller reacts to the surge; the fixed timer carries on as if nothing changed.",
        300, {"north": [(0, 5)], "south": [(0, 4)], "east": [(0, 3), (70, 20), (170, 3)], "west": [(0, 3)]},
    ),
    Scenario(
        "busy_everywhere", "Busy on every road",
        "All four roads carry similar, heavy traffic.",
        "With equal demand there is no single 'most congested' road; the fairness rule makes sure every road is served. "
        "The gain over the fixed timer is smaller here — and the comparison says so.",
        300, {"north": [(0, 6)], "south": [(0, 5.5)], "east": [(0, 5.5)], "west": [(0, 5)]},
    ),
    Scenario(
        "quiet_night", "Quiet night",
        "Very little traffic; most of the time some roads are empty.",
        "The smart controller only gives green where a car is actually waiting or arriving. The fixed timer makes "
        "cars sit at red while the green goes to an empty road.",
        300, {"north": [(0, 1.5)], "south": [(0, 1.2)], "east": [(0, 1.0)], "west": [(0, 0.8)]},
    ),
    Scenario(
        "west_platoon", "Fast group of cars approaching from the West",
        "Light traffic, then groups of fast cars come down the West road.",
        "The West queue is still short, but the prediction — based on the speed and distance of the moving cars — shows "
        "it will be the most congested road within seconds. The smart controller acts on that.",
        300, {"north": [(0, 4)], "south": [(0, 3.5)], "east": [(0, 3.5)], "west": [(0, 1.5)]},
        platoons=[(60, "west", 12, 52), (150, "west", 14, 55), (235, "west", 10, 50)],
    ),
]
SCENARIO_BY_ID = {s.id: s for s in SCENARIOS}


def catalogue() -> list[dict]:
    return [{"id": s.id, "title": s.title, "summary": s.summary, "watch": s.watch, "duration_s": s.duration_s} for s in SCENARIOS]


# ----------------------------------------------------------------- arrivals (shared by both worlds)
@dataclass
class Arrival:
    t: float
    approach: str
    cls: str
    v0: float  # desired speed m/s


def _rate_at(segments: list[tuple[float, float]], t: float) -> float:
    rate = 0.0
    for start, r in segments:
        if t >= start:
            rate = r
    return rate


def generate_arrivals(sc: Scenario, seed: int) -> list[Arrival]:
    rng = random.Random(seed)
    out: list[Arrival] = []

    def pick_class() -> str:
        r, acc = rng.random(), 0.0
        for c, (*_, share) in CLASSES.items():
            acc += share
            if r <= acc:
                return c
        return "car"

    for a in APPROACHES:
        t = 0.0
        while t < sc.duration_s:
            rate = _rate_at(sc.demand.get(a, [(0, 0)]), t) / 60.0  # veh/s
            if rate <= 0:
                t += 1.0
                continue
            t += rng.expovariate(rate)
            if t >= sc.duration_s:
                break
            c = pick_class()
            _, mean, sd, _, _ = CLASSES[c]
            out.append(Arrival(t, a, c, max(25.0, rng.gauss(mean, sd)) / 3.6))
    for t0, a, n, kmh in sc.platoons:
        for k in range(n):
            out.append(Arrival(t0 + k * 1.6 + rng.random() * 0.4, a, "car", max(30.0, rng.gauss(kmh, 3)) / 3.6))
    out.sort(key=lambda x: x.t)
    return out


# ----------------------------------------------------------------- microscopic world
@dataclass
class Car:
    id: int  # same id in both worlds: it is the same arriving car
    cls: str
    v0: float
    x: float  # metres to the stop line (positive = before it)
    v: float
    entered: float  # time it entered the section (or joined the entry backlog)
    wait: float = 0.0  # seconds spent queued
    stopped: bool = False
    departed: bool = False


class World:
    """One approach-section model per road under one controller."""

    def __init__(self) -> None:
        self.cars: dict[str, list[Car]] = {a: [] for a in APPROACHES}  # ordered: nearest the stop line first
        self.backlog: dict[str, list[Car]] = {a: [] for a in APPROACHES}  # could not enter: queue spilt back
        self.entries: dict[str, list[float]] = {a: [] for a in APPROACHES}
        self.exits: dict[str, list[float]] = {a: [] for a in APPROACHES}
        self.delays: dict[str, list[float]] = {a: [] for a in APPROACHES}
        self.stops = 0
        self.max_queue = {a: 0 for a in APPROACHES}
        self.queue_sum = 0.0
        self.queue_samples = 0

    # -- arrivals
    def add(self, arr: Arrival, t: float, car_id: int) -> None:
        self.backlog[arr.approach].append(Car(car_id, arr.cls, arr.v0, SECTION_M, arr.v0, t))

    def _admit(self, a: str, t: float) -> None:
        lane = self.cars[a]
        while self.backlog[a]:
            car = self.backlog[a][0]
            last = lane[-1] if lane else None
            if last is not None:
                gap = SECTION_M - last.x - CLASSES[last.cls][0]
                if gap < IDM_S0 + 3.0:
                    return  # no room: the queue reaches the edge of the section
                car.v = min(car.v0, last.v + 0.5 * math.sqrt(max(0.0, 2 * IDM_B * (gap - IDM_S0))))
            self.backlog[a].pop(0)
            car.x = SECTION_M
            lane.append(car)
            self.entries[a].append(t)

    # -- motion
    @staticmethod
    def _idm(car: Car, gap: float, dv: float) -> float:
        amax = CLASSES[car.cls][3]
        s_star = IDM_S0 + max(0.0, car.v * IDM_T + car.v * dv / (2 * math.sqrt(amax * IDM_B)))
        gap = max(gap, 0.1)
        return amax * (1 - (car.v / car.v0) ** 4 - (s_star / gap) ** 2)

    def step(self, t: float, dt: float, colours: dict[str, SignalColour]) -> None:
        for a in APPROACHES:
            self._admit(a, t)
            lane = self.cars[a]
            colour = colours[a]
            leader: Car | None = None
            for car in lane:
                acc = self._idm(car, 1e9, 0.0)  # free road
                if leader is not None:
                    gap = car.x - leader.x - CLASSES[leader.cls][0]
                    acc = min(acc, self._idm(car, gap, car.v - leader.v))
                if car.x >= 0:
                    must_stop = colour == SignalColour.RED or (
                        colour == SignalColour.YELLOW and car.x > car.v * car.v / (2 * 3.0) + 1.0)
                    if must_stop:
                        acc = min(acc, self._idm(car, car.x - 0.5, car.v))
                acc = max(-8.0, acc)
                v_new = max(0.0, car.v + acc * dt)
                car.x -= 0.5 * (car.v + v_new) * dt
                car.v = v_new
                if leader is not None:  # never overlap the car ahead
                    car.x = max(car.x, leader.x + CLASSES[leader.cls][0] + 0.5)
                if car.x >= 0 and car.v < QUEUED_MS:
                    car.wait += dt
                    car.stopped = True
                if not car.departed and car.x < 0:
                    car.departed = True
                    self.exits[a].append(t)
                    free = (SECTION_M / car.v0)
                    self.delays[a].append(max(0.0, (t - car.entered) - free))
                    if car.stopped:
                        self.stops += 1
                leader = car
            self.cars[a] = [c for c in lane if c.x > EXIT_M]
            for b in self.backlog[a]:
                b.wait += dt
            for dq in (self.entries[a], self.exits[a]):
                while dq and t - dq[0] > 60.0:
                    dq.pop(0)
            q = self.queued(a)
            self.max_queue[a] = max(self.max_queue[a], q)
        self.queue_sum += sum(self.queued(a) for a in APPROACHES)
        self.queue_samples += 1

    # -- observations
    def queued_cars(self, a: str) -> list[Car]:
        return [c for c in self.cars[a] if c.x >= 0 and c.v < QUEUED_MS]

    def queued(self, a: str) -> int:
        return len(self.queued_cars(a)) + len(self.backlog[a])

    def moving_cars(self, a: str) -> list[Car]:
        return [c for c in self.cars[a] if c.x >= 0 and c.v >= QUEUED_MS]

    def queue_tail_m(self, a: str) -> float:
        q = self.queued_cars(a)
        return max((c.x + CLASSES[c.cls][0] for c in q), default=0.0)

    def arriving_within(self, a: str, horizon: float) -> int:
        """Moving cars that will reach the back of the queue (or the stop line) within `horizon` seconds."""
        tail = self.queue_tail_m(a)
        return sum(1 for c in self.moving_cars(a) if (c.x - tail) / max(c.v, 0.5) <= horizon)

    def measurement(self, a: str, t: float, lookahead: float = 0.0) -> ApproachMeasurement:
        q = self.queued_cars(a) + self.backlog[a]
        waits = [c.wait for c in q]
        extra = self.arriving_within(a, lookahead) if lookahead > 0 else 0
        in_view = [c for c in self.cars[a] if c.x >= 0]
        heavy = sum(1 for c in in_view if c.cls in ("bus", "truck"))
        window = min(60.0, max(1.0, t))
        return ApproachMeasurement(
            a, len(q) + extra, round(self.queue_tail_m(a) + 6.5 * len(self.backlog[a]), 1),  # type: ignore[arg-type]
            round(sum(waits) / len(waits), 1) if waits else 0.0, round(max(waits), 1) if waits else 0.0,
            round(len(self.entries[a]) * 60.0 / window, 1), round(len(self.exits[a]) * 60.0 / window, 1),
            round(sum(1 for c in in_view if c.v >= QUEUED_MS) / len(in_view), 2) if in_view else 0.0,
            len(in_view), heavy, len(in_view) - heavy, False, "model",
        )

    def summary(self, t: float) -> dict:
        delays = [d for a in APPROACHES for d in self.delays[a]]
        # cars still waiting at the end count with the delay they have had so far
        residual = [max(0.0, (t - c.entered) - (SECTION_M - c.x) / c.v0) for a in APPROACHES
                    for c in self.cars[a] + self.backlog[a] if not c.departed]
        all_d = delays + residual
        through = len(delays)
        return {
            "vehicles_through": through,
            "mean_wait_s": round(sum(all_d) / len(all_d), 1) if all_d else 0.0,
            "longest_queue": max(self.max_queue.values()),
            "avg_queue": round(self.queue_sum / self.queue_samples, 1) if self.queue_samples else 0.0,
            "stop_share": round(self.stops / through, 2) if through else 0.0,
            "per_road": {a: {
                "through": len(self.delays[a]),
                "mean_wait_s": round(sum(self.delays[a]) / len(self.delays[a]), 1) if self.delays[a] else 0.0,
                "longest_queue": self.max_queue[a],
            } for a in APPROACHES},
        }


# ----------------------------------------------------------------- prediction
def _state(cat: str) -> str:
    return TRAFFIC_STATE.get(cat, "moderate")


def predict(world: World, a: str, t: float, congestion: CongestionEngine, green: bool) -> dict:
    """Congestion forecast for one road from the speeds of cars that are still moving."""
    moving = world.moving_cars(a)
    queued = world.queued(a)
    joining = world.arriving_within(a, PREDICT_S)
    speed = sum(c.v for c in moving) / len(moving) * 3.6 if moving else None
    free = sum(c.v0 for c in moving) / len(moving) * 3.6 if moving else None
    slowing = bool(speed is not None and free and speed < 0.7 * free)
    # If the road stays red: everyone already queued stays, every car that arrives in time joins.
    # If it is green: cars leave at roughly the saturation flow (about one every 2 s).
    pred = queued + joining
    if green:
        pred = max(0, pred - int(PREDICT_S / 2.0))
    now_m = world.measurement(a, t)
    fut = copy.copy(now_m)
    fut.queue_count = pred
    fut.queue_length_m = pred * 6.5
    fut.avg_wait_s = now_m.avg_wait_s + (0 if green else PREDICT_S / 2)
    now_cg = congestion.evaluate(now_m)
    fut_cg = congestion.evaluate(fut)
    return {
        "queued": queued,
        "moving": len(moving),
        "joining": joining,
        "speed_kmh": round(speed, 0) if speed is not None else None,
        "free_kmh": round(free, 0) if free is not None else None,
        "slowing": slowing,
        "predicted": pred,
        "score": round(now_cg.score),
        "state": _state(now_cg.category),
        "predicted_score": round(fut_cg.score),
        "predicted_state": _state(fut_cg.category),
    }


# ----------------------------------------------------------------- run
def _veh_frame(world: World) -> dict:
    # per car: [id, metres to stop line × 10, speed km/h, class index]
    return {a: [[c.id, round(c.x * 10), round(c.v * 3.6), CLASS_IDX[c.cls]]
                for c in world.cars[a]] for a in APPROACHES}


def run(scenario_id: str, priority_cfg: PriorityConfig | None = None, signal_cfg: SignalConfig | None = None,
        congestion: CongestionEngine | None = None, seed: int = 21) -> dict:
    sc = SCENARIO_BY_ID[scenario_id]
    congestion = congestion or CongestionEngine()
    signal_cfg = copy.deepcopy(signal_cfg or SignalConfig())
    smart_ctl = SignalSimulator(PriorityEngine(copy.deepcopy(priority_cfg or PriorityConfig())), signal_cfg)
    plan = FixedTimePlan()
    fixed_ctl = FixedTimeController(plan, signal_cfg)
    smart, fixed = World(), World()
    arrivals = generate_arrivals(sc, seed)

    frames: list[dict] = []
    events: list[dict] = []
    fixed_events: list[dict] = []
    series: list[dict] = []
    seen_events = len(smart_ctl.events)
    last_fixed = (fixed_ctl.current, fixed_ctl.stage)
    ai = 0
    t = 0.0
    next_frame = 0.0
    steps = int(sc.duration_s / DT)
    for _ in range(steps + 1):
        # 1. identical arrivals
        while ai < len(arrivals) and arrivals[ai].t <= t:
            smart.add(arrivals[ai], t, ai)
            fixed.add(arrivals[ai], t, ai)
            ai += 1
        # 2. controllers (smart sees queued cars + cars arriving within the look-ahead)
        ms = {a: smart.measurement(a, t, LOOKAHEAD_S) for a in APPROACHES}
        cg = congestion.evaluate_all(list(ms.values()))
        smart_ctl.tick(DT, ms, cg)
        fixed_ctl.tick(DT)
        for e in smart_ctl.events[seen_events:]:
            events.append({"t": round(t, 1), "kind": e.kind, "approach": e.approach, "reason": e.reason})
        seen_events = len(smart_ctl.events)
        if (fixed_ctl.current, fixed_ctl.stage) != last_fixed:
            last_fixed = (fixed_ctl.current, fixed_ctl.stage)
            if fixed_ctl.stage == "green":
                fixed_events.append({"t": round(t, 1), "kind": "phase_start", "approach": fixed_ctl.current,
                                     "reason": f"{LABEL[fixed_ctl.current]} green for a fixed {plan.green_s[fixed_ctl.current]:.0f}s (its turn in the cycle)."})
        # 3. vehicles move
        sc_col, fx_col = smart_ctl.colours(), fixed_ctl.colours()
        smart.step(t, DT, sc_col)
        fixed.step(t, DT, fx_col)
        # 4. record
        if t >= next_frame - 1e-9:
            next_frame += FRAME_S
            dec = smart_ctl.last_decision
            frames.append({
                "t": round(t),
                "smart": {
                    "signal": [smart_ctl.current, STAGE_IDX[smart_ctl.stage], smart_ctl.target],
                    "veh": _veh_frame(smart),
                    "backlog": {a: len(smart.backlog[a]) for a in APPROACHES},
                    "roads": {a: predict(smart, a, t, congestion, sc_col[a] == SignalColour.GREEN) for a in APPROACHES},
                    "priority": {r.approach: r.priority_index for r in (dec.ranking if dec else [])},
                    "next": dec.recommended if dec else None,
                },
                "fixed": {
                    "signal": [fixed_ctl.current, STAGE_IDX[fixed_ctl.stage], None],
                    "veh": _veh_frame(fixed),
                    "backlog": {a: len(fixed.backlog[a]) for a in APPROACHES},
                    "queued": {a: fixed.queued(a) for a in APPROACHES},
                },
            })
            if round(t) % 5 == 0:
                series.append({"t": round(t), "smart": sum(smart.queued(a) for a in APPROACHES),
                               "fixed": sum(fixed.queued(a) for a in APPROACHES),
                               **{f"s_{a}": smart.queued(a) for a in APPROACHES}})
        t += DT

    s_sum, f_sum = smart.summary(t), fixed.summary(t)

    def pct(f: float, s: float) -> float | None:
        return round((f - s) / f * 100.0, 1) if f > 0 else None

    return {
        "scenario": catalogue()[SCENARIOS.index(sc)],
        "section_m": SECTION_M,
        "predict_s": PREDICT_S,
        "lookahead_s": LOOKAHEAD_S,
        "fixed_green_s": plan.green_s,
        "timing": {"yellow_s": signal_cfg.yellow_s, "clearance_s": signal_cfg.clearance_s,
                   "min_green_s": signal_cfg.min_green_s, "max_green_s": signal_cfg.max_green_s,
                   "starvation_s": smart_ctl.priority.config.starvation_s},
        "classes": list(CLASSES),
        "frames": frames,
        "events": events,
        "fixed_events": fixed_events,
        "series": series,
        "summary": {
            "smart": s_sum, "fixed": f_sum,
            "less_waiting_pct": pct(f_sum["mean_wait_s"], s_sum["mean_wait_s"]),
            "shorter_queue_pct": pct(f_sum["avg_queue"], s_sum["avg_queue"]),
        },
    }
