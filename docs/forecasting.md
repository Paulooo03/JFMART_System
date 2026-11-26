# Product-demand forecasting

The admin website estimates how much of each product clients are likely to order in each of the next four weeks, so the store can plan its purchases. It is a planning aid. It does not place orders or change stock.

## How the parts fit

```
Admin website  ->  Server (Kotlin)  ->  forecasting/forecast.py (Python)
                        |   <-  results  <-
                     Database
```

The server collects the weekly history, passes it to the Python script as JSON, and saves the result. The script does the calculation only. It has no database connection and the server does not give it any passwords.

| File | Purpose |
|---|---|
| `forecasting/forecast.py` | The forecasting method |
| `forecasting/generate_sample_data.py` | Makes the synthetic sample data |
| `forecasting/test_forecast.py` | Tests for both scripts |
| `backend/src/main/kotlin/com/jfmart/backend/forecast/` | Collects data, runs Python, stores results, CSV import and export |
| `admin-web/forecast.html` | The Forecast page |

## Data

The page has two sources, which are never mixed.

| Source | What it contains |
|---|---|
| **Sample data** | Invented history for ten made-up products over 130 weeks. For demonstration only. |
| **Real orders** | Quantities in orders that are neither pending nor cancelled, dated by the day the order was placed, plus any history imported from a CSV file. |

Rules applied to both:

- Demand is added up by week, Monday to Sunday.
- A week with no orders counts as zero.
- The week in progress is left out of the history because it is incomplete. It is the first week predicted.
- A product and its unit make one series. "Rice" in sacks and "Rice" in kilograms are separate.
- Capital letters and spaces at either end are ignored, so "Gloves " and "gloves" are the same item. Other spelling differences make separate items.
- For real orders, only the 25 products with the largest total quantity are forecast, to keep the run short.

### Importing past sales

On the Forecast page, choose **Real orders**, then **Import history**. The file is a CSV with a header row naming these columns, in any order. Extra columns are ignored.

```csv
date,product,unit,quantity
2025-01-06,Rice,sack (25 kg),40
1/13/2025,Rice,sack (25 kg),38
```

| Column | Rule |
|---|---|
| `date` | `2025-01-31`, or `1/31/2025` (month first). Any day of the week. Not in the future. |
| `product` | Use the same name as on the Products page, so imported history and new orders join up. |
| `unit` | The same unit as in the system. |
| `quantity` | 0 or more, at most 2 decimals. A thousands comma is allowed inside quotes (`"1,200"`). |

- In Excel, use **Save As > CSV UTF-8**. The limit is 2 MB.
- If any row is wrong, nothing is imported and the page lists the first problems.
- A new import replaces the earlier one. **Remove imported history** deletes it. Orders are never touched.
- Do not import sales that are also orders in this system, or they are counted twice.
- Import history up to the day the store started using the system. A gap is read as weeks with no demand and will pull the forecast down.

`forecasting/example-history.csv` holds two made-up products for trying the import. Remove it afterwards so it does not stay in the real forecast.

## Method

ARIMA (AutoRegressive Integrated Moving Average) predicts a series from its own past:

- **AR (p):** this week depends on the previous weeks.
- **I (d):** the series is differenced (week-to-week changes are modelled) when its level wanders.
- **MA (q):** this week depends on the previous forecast errors.

It is implemented with the `statsmodels` library. For each product:

1. Build the weekly series up to the last complete week.
2. Choose `d` (0 or 1) with the Augmented Dickey-Fuller test: difference the series when the test gives p > 0.05.
3. With at least 104 weeks, allow a yearly season, entered as 0 to 3 pairs of sine and cosine terms.
4. Choose the number of season pairs, then `p` and `q` (each 0 to 3), by the lowest AICc. AICc rewards a close fit and penalises extra parameters.
5. Measure accuracy (below).
6. Choose the model again using all the weeks, fit it, and predict four weeks ahead with an 80% range. Negative values are raised to zero.

### When ARIMA is not used

The forecast is the average of the last four weeks, and the page says why, when:

- there are fewer than 30 weeks of history,
- the product was ordered in fewer than 10 weeks,
- demand is the same every week, or
- no ARIMA model can be fitted.

The range shown with an average is based on how much the last 12 weeks varied.

## Accuracy

The last 12 weeks are held back and predicted in three blocks of four. For each block the model sees only the weeks before it. The model's orders are chosen without any of the 12 test weeks.

The same blocks are predicted by a simple **baseline**: the average of the previous four weeks. ARIMA is only worth using if it does better than this.

| Measure | Meaning |
|---|---|
| **MAE** | The average miss per week, in the product's unit |
| **WAPE** (error %) | The total miss as a percentage of total demand |

Lower is better. WAPE is used instead of MAPE because MAPE cannot be calculated for weeks with zero demand. The page marks "ARIMA more accurate" only when its MAE is strictly lower than the baseline's.

When the baseline does as well or better, the page says so. The forecast shown is still the ARIMA one, so read that product's numbers with more caution.

## Limitations

- **The sample data is synthetic.** It was generated with a trend, a yearly season, a December increase and random noise. ARIMA suits that kind of pattern, so scores on sample data show that the feature works. They say nothing about accuracy on the store's real demand.
- **Real history is short at first.** Until a product has 30 weeks of data it gets an average, and a yearly season needs two years.
- **Past orders are the only input.** Prices, promotions, new or lost clients, supply shortages, disease outbreaks and movable holidays are not considered.
- **Ordered is not the same as needed.** A product that was unavailable looks like low demand.
- **The accuracy test is small.** Twelve weeks per product can favour either method by chance.
- **The tested and final models can differ**, because the final one is chosen again with the newest weeks included.
- **The range is approximate.** 80% describes the model's own assumptions, not a guarantee.
- **Forecasts do not update by themselves.** The admin clicks **Update forecast**.

## Running the scripts by hand

From the `forecasting` folder, after the setup in the README:

```powershell
.venv\Scripts\python.exe -m unittest -v
```

```powershell
.venv\Scripts\python.exe generate_sample_data.py | .venv\Scripts\python.exe forecast.py --table
```

The second command prints a summary table. Python may print warnings while it tries models that fit poorly. They do not stop the run.
