package com.jfmart.backend.forecast

import java.math.BigDecimal
import java.time.LocalDate
import java.time.LocalDateTime

// ---- what is sent to and read from the Python scripts (see forecasting/forecast.py) ----

data class WeekQuantity(val week: LocalDate, val quantity: BigDecimal)

data class ForecastWeek(val week: LocalDate, val predicted: BigDecimal, val lower: BigDecimal, val upper: BigDecimal)

data class SeriesInput(val product: String, val unit: String, val weeks: List<WeekQuantity>)

data class ForecastInput(val asOf: LocalDate, val series: List<SeriesInput>)

data class SampleData(val series: List<SeriesInput>)

data class SeriesOutput(
    val product: String,
    val unit: String,
    val method: String,
    val model: String,
    val note: String?,
    val mae: BigDecimal?,
    val wape: BigDecimal?,
    val baselineMae: BigDecimal?,
    val baselineWape: BigDecimal?,
    val history: List<WeekQuantity>,
    val forecast: List<ForecastWeek>
)

data class ForecastOutput(val testWeeks: Int, val series: List<SeriesOutput>)

// ---- the admin API ----

data class RunRequest(val source: ForecastSource)

data class SampleDataResponse(val products: Int, val weeks: Int)

/** The text of a CSV file; see HistoryCsv for the columns. */
data class ImportRequest(val csv: String)

data class ImportResponse(
    val rows: Int,
    val products: Int,
    /** Monday of the earliest and latest week in the file. */
    val firstWeek: LocalDate,
    val lastWeek: LocalDate
)

data class SeriesResponse(
    val product: String,
    val unit: String,
    /** ARIMA, AVERAGE (too little history) or NONE. */
    val method: String,
    val model: String,
    val note: String?,
    val mae: BigDecimal?,
    val wape: BigDecimal?,
    val baselineMae: BigDecimal?,
    val baselineWape: BigDecimal?,
    /** Null when there was nothing to compare. */
    val beatsBaseline: Boolean?,
    val history: List<WeekQuantity>,
    val forecast: List<ForecastWeek>
)

/** The latest forecast for a source. `createdAt` is null and `series` empty when none has been made. */
data class ForecastResponse(
    val source: ForecastSource,
    /** True for the invented sample data, so the page can say so. */
    val synthetic: Boolean,
    val sampleDataLoaded: Boolean,
    /** True when history from a CSV file counts towards the REAL forecast. */
    val historyImported: Boolean,
    val createdAt: LocalDateTime?,
    val asOf: LocalDate?,
    val testWeeks: Int?,
    val series: List<SeriesResponse>
)
