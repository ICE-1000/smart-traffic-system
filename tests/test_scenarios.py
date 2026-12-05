from intelligence.congestion.engine import CongestionEngine
from intelligence.simulation import scenarios as sc
from intelligence.types import SignalColour


def test_catalogue_lists_every_scenario():
    ids = [s["id"] for s in sc.catalogue()]
    assert ids == [s.id for s in sc.SCENARIOS]
    assert len(set(ids)) == len(ids)


def test_arrivals_are_reproducible_and_include_platoons():
    s = sc.SCENARIO_BY_ID["west_platoon"]
    a1 = sc.generate_arrivals(s, seed=3)
    a2 = sc.generate_arrivals(s, seed=3)
    assert [(x.t, x.approach, x.cls) for x in a1] == [(x.t, x.approach, x.cls) for x in a2]
    west_60_80 = [x for x in a1 if x.approach == "west" and 60 <= x.t <= 80]
    assert len(west_60_80) >= 12  # the fast group of 12 cars


def test_cars_stop_at_red_and_leave_on_green():
    w = sc.World()
    red = {a: SignalColour.RED for a in sc.APPROACHES}
    w.add(sc.Arrival(0.0, "north", "car", 13.0), 0.0, 0)
    t = 0.0
    for _ in range(80):  # 40 s of red
        w.step(t, sc.DT, red)
        t += sc.DT
    car = w.cars["north"][0]
    assert 0 <= car.x < 3 and car.v < sc.QUEUED_MS  # waiting at the stop line
    assert w.queued("north") == 1
    green = {**red, "north": SignalColour.GREEN}
    for _ in range(20):
        w.step(t, sc.DT, green)
        t += sc.DT
    assert len(w.delays["north"]) == 1 and w.delays["north"][0] > 20  # it left, after a long red


def test_prediction_counts_moving_cars_that_will_reach_the_queue():
    w = sc.World()
    red = {a: SignalColour.RED for a in sc.APPROACHES}
    t = 0.0
    for k in range(4):  # four cars arrive one after another
        w.add(sc.Arrival(t, "east", "car", 13.0), t, k)
        for _ in range(6):
            w.step(t, sc.DT, red)
            t += sc.DT
    p = sc.predict(w, "east", t, CongestionEngine(), green=False)
    assert p["moving"] + p["queued"] == 4
    assert p["predicted"] == p["queued"] + p["joining"]
    assert p["joining"] >= 1 and p["speed_kmh"] is not None


def test_smart_controller_beats_fixed_time_in_the_morning_rush():
    r = sc.run("morning_rush")
    s, f = r["summary"]["smart"], r["summary"]["fixed"]
    assert s["mean_wait_s"] < f["mean_wait_s"]
    assert s["avg_queue"] < f["avg_queue"]
    assert len(r["frames"]) == sc.SCENARIO_BY_ID["morning_rush"].duration_s + 1
    # the most congested road (North) gets more green starts than its fixed share
    starts = [e["approach"] for e in r["events"] if e["kind"] == "phase_start"]
    assert starts.count("north") >= max(starts.count(a) for a in ("south", "east", "west"))


def test_quiet_night_smart_does_not_hold_cars_at_red_for_empty_roads():
    r = sc.run("quiet_night")
    assert r["summary"]["smart"]["mean_wait_s"] < r["summary"]["fixed"]["mean_wait_s"] / 2
