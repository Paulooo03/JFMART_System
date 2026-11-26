"""Makes SYNTHETIC weekly demand for invented sample products.

None of this is real sales data. It exists so the forecasting feature can be built and shown before
enough real order history is available. Accuracy measured on it says nothing about real demand.

Usage:  python generate_sample_data.py [--as-of 2026-11-26] [--weeks 130] [--seed 2026] > sample.json
Only the standard library is used. The same arguments always give the same numbers.
"""

import argparse
import json
import math
import random
import sys
from datetime import date, timedelta

DEFAULT_WEEKS = 130
DEFAULT_SEED = 2026

# name, unit, usual weekly quantity, yearly growth, strength of the yearly season,
# week of the year the season peaks, December bump, randomness
PRODUCTS = [
    ("Sample Rice", "sack (25 kg)", 42, 0.10, 0.08, 30, 0.05, 0.07),
    ("Sample Cooking Oil", "gallon", 30, 0.06, 0.05, 50, 0.15, 0.10),
    ("Sample Chicken", "kg", 180, 0.08, 0.12, 48, 0.25, 0.09),
    ("Sample Pork", "kg", 120, 0.03, 0.14, 50, 0.35, 0.11),
    ("Sample Eggs", "tray", 75, 0.12, 0.07, 6, 0.10, 0.08),
    ("Sample Fresh Milk", "liter", 60, 0.15, 0.10, 18, 0.00, 0.10),
    ("Sample Bottled Water", "case", 55, 0.05, 0.35, 17, 0.05, 0.12),
    ("Sample Sugar", "kg", 48, 0.00, 0.09, 49, 0.30, 0.10),
    ("Sample Cornstarch Clamshell", "box (300 pcs)", 14, 0.25, 0.10, 50, 0.20, 0.15),
    ("Sample Paper Cups", "pack", 36, -0.05, 0.18, 16, 0.10, 0.14),
]


def monday_of(day):
    return day - timedelta(days=day.weekday())


def weekly_quantities(spec, mondays, rng):
    _, _, base, growth, season, peak_week, december, noise = spec
    carried = 0.0  # last week's surprise partly carries over, as it tends to in real orders
    result = []
    for index, monday in enumerate(mondays):
        trend = 1 + growth * (index / 52)
        week_of_year = monday.timetuple().tm_yday / 7
        yearly = 1 + season * math.cos(2 * math.pi * (week_of_year - peak_week) / 52.18)
        holiday = 1 + december if monday.month == 12 else 1.0
        carried = 0.55 * carried + rng.gauss(0, noise)
        quantity = base * trend * yearly * holiday * (1 + carried)
        result.append(max(0, round(quantity)))
    return result


def generate(as_of=None, weeks=DEFAULT_WEEKS, seed=DEFAULT_SEED):
    """Series ending with the last complete week before `as_of` (default: today)."""
    as_of = as_of or date.today()
    last_monday = monday_of(as_of) - timedelta(weeks=1)
    mondays = [last_monday - timedelta(weeks=weeks - 1 - i) for i in range(weeks)]

    series = []
    for number, spec in enumerate(PRODUCTS):
        rng = random.Random(seed * 1000 + number)
        quantities = weekly_quantities(spec, mondays, rng)
        series.append({
            "product": spec[0],
            "unit": spec[1],
            "weeks": [{"week": m.isoformat(), "quantity": q} for m, q in zip(mondays, quantities)],
        })
    return {"synthetic": True, "asOf": as_of.isoformat(), "series": series}


def main():
    parser = argparse.ArgumentParser(description="Make synthetic weekly demand (not real data).")
    parser.add_argument("--as-of", type=date.fromisoformat, default=None)
    parser.add_argument("--weeks", type=int, default=DEFAULT_WEEKS)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    args = parser.parse_args()
    if not 1 <= args.weeks <= 520:
        parser.error("--weeks must be between 1 and 520")
    json.dump(generate(args.as_of, args.weeks, args.seed), sys.stdout)


if __name__ == "__main__":
    main()
