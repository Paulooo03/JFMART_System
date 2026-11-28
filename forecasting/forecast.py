"""Forecasts weekly product demand with ARIMA.

Reads JSON on standard input and writes JSON to standard output. It never touches the database.

Input:  {"asOf": "2026-11-26",                      (optional, default today)
         "series": [{"product": "...", "unit": "...",
                     "weeks": [{"week": "2026-11-02", "quantity": 12}, ...]}]}
        "week" may be any date; quantities falling in the same Monday-to-Sunday week are added up.

Method, for each product:
  1. Build a weekly series up to the last complete week. Weeks without orders count as 0.
  2. Choose the differencing order d with the Augmented Dickey-Fuller test.
  3. With two or more years of data, allow a yearly season as sine/cosine inputs (0 to 3 pairs).
  4. Choose the season pairs, then the ARIMA orders p and q (0 to 3), by the lowest AICc.
  5. Measure accuracy on the last 12 weeks: three times, fit on the earlier data only and predict the
     next 4 weeks. Compare with a simple baseline, the average of the previous 4 weeks.
  6. Refit on all the data and predict the next 4 weeks with an 80% range.
Products with too little history get the 4-week average instead, and are labelled as such.
"""

import json
import math
import sys
import warnings
from datetime import date, timedelta

import numpy as np
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.stattools import adfuller

HORIZON = 4              # weeks predicted ahead
TEST_WEEKS = 12          # weeks held back to measure accuracy
BASELINE_WINDOW = 4      # weeks averaged by the baseline
MIN_WEEKS_FOR_ARIMA = 30
MIN_ACTIVE_WEEKS = 10    # weeks with at least one order
WEEKS_FOR_SEASON = 104
MAX_ORDER = 3
MAX_SEASON_PAIRS = 3
Z_80 = 1.2816            # half-width of an 80% range, in standard deviations


def monday_of(day):
    return day - timedelta(days=day.weekday())


def build_series(rows, as_of):
    """Weekly (mondays, quantities) from the first order to the last complete week, with gaps as 0."""
    totals = {}
    current_week = monday_of(as_of)
    for row in rows:
        monday = monday_of(date.fromisoformat(str(row["week"])[:10]))
        quantity = float(row["quantity"])
        if not math.isfinite(quantity) or quantity < 0:
            raise ValueError("quantities must be zero or more")
        if monday < current_week:  # the week in progress is incomplete, so it is left out
            totals[monday] = totals.get(monday, 0.0) + quantity
    if not totals:
        return [], np.array([], dtype=float)

    first = min(totals)
    count = (current_week - first).days // 7
    mondays = [first + timedelta(weeks=i) for i in range(count)]
    return mondays, np.array([totals.get(m, 0.0) for m in mondays], dtype=float)


def season_inputs(mondays, pairs):
    if pairs == 0:
        return None
    position = np.array([m.toordinal() for m in mondays], dtype=float) / 365.25
    columns = []
    for k in range(1, pairs + 1):
        columns.append(np.sin(2 * np.pi * k * position))
        columns.append(np.cos(2 * np.pi * k * position))
    return np.column_stack(columns)


def differencing_order(values):
    """1 when the ADF test cannot rule out a wandering level (p > 0.05), otherwise 0."""
    try:
        p_value = adfuller(values, autolag="AIC", result_object=False)[1]  # [1] is the p-value
    except (ValueError, np.linalg.LinAlgError):
        return 0
    return 1 if p_value > 0.05 else 0


def fit(values, mondays, order, pairs):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # convergence chatter; unusable fits are rejected below
        model = ARIMA(values, exog=season_inputs(mondays, pairs), order=order,
                      trend="c" if order[1] == 0 else "n")
        return model.fit()


def try_fit(values, mondays, order, pairs):
    try:
        result = fit(values, mondays, order, pairs)
    except (ValueError, np.linalg.LinAlgError, IndexError):
        return None
    return result if math.isfinite(result.aicc) else None


def choose_model(values, mondays):
    """Returns (order, season pairs). Two small searches instead of one large one keep it quick."""
    d = differencing_order(values)
    max_pairs = MAX_SEASON_PAIRS if len(values) >= WEEKS_FOR_SEASON else 0

    best_pairs, best_score = 0, math.inf
    for pairs in range(max_pairs + 1):
        result = try_fit(values, mondays, (1, d, 1), pairs)
        if result is not None and result.aicc < best_score:
            best_pairs, best_score = pairs, result.aicc

    best_order, best_score = None, math.inf
    for p in range(MAX_ORDER + 1):
        for q in range(MAX_ORDER + 1):
            result = try_fit(values, mondays, (p, d, q), best_pairs)
            if result is not None and result.aicc < best_score:
                best_order, best_score = (p, d, q), result.aicc
    if best_order is None:
        raise ValueError("no ARIMA model could be fitted")
    return best_order, best_pairs


def predict(result, mondays, pairs, steps):
    """(predicted, lower, upper) for the weeks after `mondays`, never below zero."""
    future = [mondays[-1] + timedelta(weeks=i + 1) for i in range(steps)]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        outcome = result.get_forecast(steps=steps, exog=season_inputs(future, pairs))
        mean = np.asarray(outcome.predicted_mean, dtype=float)
        bounds = np.asarray(outcome.conf_int(alpha=0.2), dtype=float)
    if not (np.isfinite(mean).all() and np.isfinite(bounds).all()):
        raise ValueError("the model produced unusable numbers")
    return np.maximum(mean, 0), np.maximum(bounds[:, 0], 0), np.maximum(bounds[:, 1], 0)


def baseline_forecast(values, steps):
    return np.full(steps, float(np.mean(values[-BASELINE_WINDOW:])))


def test_origins(length):
    """Where each back-test forecast starts: 12, 8 and 4 weeks before the end."""
    return [length - TEST_WEEKS + i for i in range(0, TEST_WEEKS, HORIZON)]


def error_scores(actual, predicted):
    """MAE, and WAPE (total error as a % of total demand, which unlike MAPE copes with empty weeks)."""
    errors = np.abs(np.asarray(actual) - np.asarray(predicted))
    total = float(np.sum(actual))
    return float(np.mean(errors)), (float(np.sum(errors)) / total * 100 if total > 0 else None)


def backtest_baseline(values):
    actual, predicted = [], []
    for origin in test_origins(len(values)):
        actual.extend(values[origin:origin + HORIZON])
        predicted.extend(baseline_forecast(values[:origin], HORIZON))
    return error_scores(actual, predicted)


def backtest_arima(values, mondays):
    start = len(values) - TEST_WEEKS
    # The model is chosen without looking at the test weeks, so the score is honest
    order, pairs = choose_model(values[:start], mondays[:start])
    actual, predicted = [], []
    for origin in test_origins(len(values)):
        result = fit(values[:origin], mondays[:origin], order, pairs)
        mean, _, _ = predict(result, mondays[:origin], pairs, HORIZON)
        actual.extend(values[origin:origin + HORIZON])
        predicted.extend(mean)
    return error_scores(actual, predicted)


def rounded(value):
    return None if value is None else round(float(value), 2)


def forecast_rows(next_monday, mean, lower, upper):
    return [
        {
            "week": (next_monday + timedelta(weeks=i)).isoformat(),
            "predicted": rounded(mean[i]),
            "lower": rounded(lower[i]),
            "upper": rounded(upper[i]),
        }
        for i in range(len(mean))
    ]


def forecast_one(item, as_of):
    mondays, values = build_series(item.get("weeks", []), as_of)
    output = {
        "product": item["product"],
        "unit": item.get("unit", ""),
        "method": "NONE",
        "model": "No history",
        "note": "No completed weeks of orders yet.",
        "mae": None, "wape": None, "baselineMae": None, "baselineWape": None, "beatsBaseline": None,
        "history": [{"week": m.isoformat(), "quantity": rounded(v)} for m, v in zip(mondays, values)],
        "forecast": [],
    }
    if len(values) == 0:
        return output

    next_monday = monday_of(as_of)  # the week in progress is the first one predicted
    if len(values) >= TEST_WEEKS + BASELINE_WINDOW:
        mae, wape = backtest_baseline(values)
        output["baselineMae"], output["baselineWape"] = rounded(mae), rounded(wape)

    reason = None
    if len(values) < MIN_WEEKS_FOR_ARIMA:
        reason = f"Not enough history for ARIMA ({len(values)} of {MIN_WEEKS_FOR_ARIMA} weeks)."
    elif np.count_nonzero(values) < MIN_ACTIVE_WEEKS:
        reason = f"Ordered in too few weeks for ARIMA (needs {MIN_ACTIVE_WEEKS})."
    elif np.ptp(values) == 0:
        reason = "Demand is the same every week, so no model is needed."

    if reason is None:
        try:
            mae, wape = backtest_arima(values, mondays)
            order, pairs = choose_model(values, mondays)
            result = fit(values, mondays, order, pairs)
            mean, lower, upper = predict(result, mondays, pairs, HORIZON)
            season = f" + yearly season ({pairs})" if pairs else ""
            output.update({
                "method": "ARIMA",
                "model": f"ARIMA({order[0]},{order[1]},{order[2]}){season}",
                "note": None,
                "mae": rounded(mae),
                "wape": rounded(wape),
                "beatsBaseline": bool(rounded(mae) < output["baselineMae"]),
                "forecast": forecast_rows(next_monday, mean, lower, upper),
            })
            return output
        except (ValueError, np.linalg.LinAlgError, IndexError) as error:
            reason = f"ARIMA could not be fitted ({error})."

    mean = baseline_forecast(values, HORIZON)
    spread = float(np.std(values[-12:])) * Z_80
    output.update({
        "method": "AVERAGE",
        "model": f"{BASELINE_WINDOW}-week average",
        "note": reason,
        "forecast": forecast_rows(next_monday, mean, np.maximum(mean - spread, 0), mean + spread),
    })
    return output


def run(payload):
    as_of = date.fromisoformat(payload["asOf"]) if payload.get("asOf") else date.today()
    return {
        "asOf": as_of.isoformat(),
        "horizonWeeks": HORIZON,
        "testWeeks": TEST_WEEKS,
        "series": [forecast_one(item, as_of) for item in payload["series"]],
    }


def table(output):
    """A readable summary for checking results by hand (the server uses the JSON)."""
    def show(value):
        return "-" if value is None else f"{value:g}"

    lines = [f"{'Product':<30}{'Model':<36}{'Error %':>8}{'Baseline %':>12}  Next 4 weeks"]
    for s in output["series"]:
        ahead = ", ".join(f"{row['predicted']:.0f}" for row in s["forecast"])
        lines.append(f"{s['product']:<30}{s['model']:<36}{show(s['wape']):>8}{show(s['baselineWape']):>12}  {ahead}")
    lines.append("Error % is WAPE on the last 12 weeks: lower is better. Baseline is the previous 4-week average.")
    return "\n".join(lines)


def main():
    sys.stdin.reconfigure(encoding="utf-8-sig")
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        output = run(json.load(sys.stdin))
    except (KeyError, TypeError, ValueError) as error:
        print(f"Invalid input: {error}", file=sys.stderr)
        sys.exit(2)
    if "--table" in sys.argv[1:]:
        print(table(output))
    else:
        json.dump(output, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    main()
