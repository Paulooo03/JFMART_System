"""Run from this folder:  .venv\\Scripts\\python -m unittest -v"""

import json
import math
import subprocess
import sys
import unittest
from datetime import date, timedelta
from pathlib import Path

import forecast
import generate_sample_data

AS_OF = date(2026, 11, 26)  # a Thursday; its week starts on 23 November
FOLDER = Path(__file__).parent


def weekly(quantities, as_of=AS_OF):
    """Rows for the complete weeks right before `as_of`."""
    last = forecast.monday_of(as_of) - timedelta(weeks=1)
    first = last - timedelta(weeks=len(quantities) - 1)
    return [{"week": (first + timedelta(weeks=i)).isoformat(), "quantity": q} for i, q in enumerate(quantities)]


def run_one(rows):
    return forecast.run({"asOf": AS_OF.isoformat(), "series": [{"product": "X", "unit": "kg", "weeks": rows}]})["series"][0]


class SampleDataTest(unittest.TestCase):
    def test_same_arguments_give_the_same_numbers(self):
        self.assertEqual(generate_sample_data.generate(AS_OF), generate_sample_data.generate(AS_OF))

    def test_shape(self):
        data = generate_sample_data.generate(AS_OF)
        self.assertTrue(data["synthetic"])
        self.assertEqual(10, len(data["series"]))
        for item in data["series"]:
            self.assertTrue(item["product"].startswith("Sample "))
            self.assertEqual(130, len(item["weeks"]))
            self.assertEqual("2026-11-16", item["weeks"][-1]["week"])
            self.assertTrue(all(isinstance(w["quantity"], int) and w["quantity"] >= 0 for w in item["weeks"]))


class SeriesTest(unittest.TestCase):
    def test_days_are_grouped_by_week_gaps_are_zero_and_this_week_is_left_out(self):
        rows = [
            {"week": "2026-11-02", "quantity": 2},
            {"week": "2026-11-05T14:30:00", "quantity": 3},
            {"week": "2026-11-18", "quantity": 4},
            {"week": "2026-11-24", "quantity": 99},
        ]
        mondays, values = forecast.build_series(rows, AS_OF)
        self.assertEqual([date(2026, 11, 2), date(2026, 11, 9), date(2026, 11, 16)], mondays)
        self.assertEqual([5, 0, 4], list(values))

    def test_negative_quantity_is_rejected(self):
        with self.assertRaises(ValueError):
            forecast.build_series([{"week": "2026-11-02", "quantity": -1}], AS_OF)


class ForecastTest(unittest.TestCase):
    def assert_usable(self, result):
        self.assertEqual(4, len(result["forecast"]))
        self.assertEqual("2026-11-23", result["forecast"][0]["week"])
        for row in result["forecast"]:
            self.assertTrue(all(math.isfinite(row[k]) and row[k] >= 0 for k in ("predicted", "lower", "upper")))
            self.assertLessEqual(row["lower"], row["predicted"])
            self.assertLessEqual(row["predicted"], row["upper"])

    def test_no_history(self):
        result = run_one([])
        self.assertEqual("NONE", result["method"])
        self.assertEqual([], result["forecast"])

    def test_short_history_uses_the_average(self):
        result = run_one(weekly([10, 20, 30, 40, 50]))
        self.assertEqual("AVERAGE", result["method"])
        self.assertIn("Not enough history", result["note"])
        self.assertEqual(35, result["forecast"][0]["predicted"])
        self.assert_usable(result)

    def test_all_zero_demand(self):
        result = run_one(weekly([0] * 60))
        self.assertEqual("AVERAGE", result["method"])
        self.assertIsNone(result["baselineWape"])
        self.assertEqual(0, result["forecast"][0]["predicted"])

    def test_rarely_ordered_item(self):
        result = run_one(weekly(([5] + [0] * 19) * 3))
        self.assertEqual("AVERAGE", result["method"])
        self.assertIn("too few weeks", result["note"])

    def test_seasonal_series_is_predicted_better_than_the_baseline(self):
        mondays = [date.fromisoformat(r["week"]) for r in weekly([0] * 130)]
        wave = [round(100 + 40 * math.sin(2 * math.pi * m.toordinal() / 365.25) + (i % 3)) for i, m in enumerate(mondays)]
        result = run_one(weekly(wave))
        self.assertEqual("ARIMA", result["method"])
        self.assertTrue(result["beatsBaseline"], result)
        self.assert_usable(result)


class CommandLineTest(unittest.TestCase):
    def call(self, text):
        return subprocess.run([sys.executable, str(FOLDER / "forecast.py")], input=text,
                              capture_output=True, text=True, encoding="utf-8", timeout=120)

    def test_reads_json_and_writes_json(self):
        payload = {"asOf": "2026-11-26", "series": [{"product": "Piña <b>x</b>", "unit": "pc", "weeks": weekly([1, 2, 3])}]}
        done = self.call(json.dumps(payload, ensure_ascii=False))
        self.assertEqual(0, done.returncode, done.stderr)
        self.assertEqual("Piña <b>x</b>", json.loads(done.stdout)["series"][0]["product"])

    def test_bad_input_fails_with_a_message(self):
        done = self.call("not json")
        self.assertEqual(2, done.returncode)
        self.assertIn("Invalid input", done.stderr)
        self.assertEqual("", done.stdout)


if __name__ == "__main__":
    unittest.main()
