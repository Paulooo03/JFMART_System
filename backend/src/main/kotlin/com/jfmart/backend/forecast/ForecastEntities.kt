package com.jfmart.backend.forecast

import jakarta.persistence.*
import java.math.BigDecimal
import java.time.LocalDate
import java.time.LocalDateTime

/** What a forecast is made from. The two are never mixed. */
enum class ForecastSource { SAMPLE, REAL }

/** Where a stored week of demand came from. IMPORTED rows count as part of the REAL source. */
enum class HistorySource { SAMPLE, IMPORTED }

@Entity
@Table(name = "demand_history")
class DemandHistory(
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    val id: Long = 0,

    @Column(name = "product_name", nullable = false, length = 256)
    val productName: String = "",

    @Column(nullable = false, length = 64)
    val unit: String = "",

    @Column(name = "week_start", nullable = false)
    val weekStart: LocalDate = LocalDate.now(),

    @Column(nullable = false, precision = 15, scale = 2)
    val quantity: BigDecimal = BigDecimal.ZERO,

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    val source: HistorySource = HistorySource.SAMPLE
)

@Entity
@Table(name = "forecast_runs")
class ForecastRun(
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    val id: Long = 0,

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    val source: ForecastSource = ForecastSource.SAMPLE,

    @Column(name = "created_at", nullable = false)
    val createdAt: LocalDateTime = LocalDateTime.now(),

    @Column(name = "as_of", nullable = false)
    val asOf: LocalDate = LocalDate.now(),

    @Column(name = "test_weeks", nullable = false)
    val testWeeks: Int = 0
)

/** One product's result. History and forecast are kept as JSON because they are only ever read whole. */
@Entity
@Table(name = "forecast_series")
class ForecastSeries(
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    val id: Long = 0,

    @Column(name = "run_id", nullable = false)
    val runId: Long = 0,

    @Column(name = "product_name", nullable = false, length = 256)
    val productName: String = "",

    @Column(nullable = false, length = 64)
    val unit: String = "",

    @Column(nullable = false, length = 16)
    val method: String = "",

    @Column(nullable = false, length = 64)
    val model: String = "",

    @Column(length = 512)
    val note: String? = null,

    @Column(precision = 15, scale = 2)
    val mae: BigDecimal? = null,

    @Column(precision = 15, scale = 2)
    val wape: BigDecimal? = null,

    @Column(name = "baseline_mae", precision = 15, scale = 2)
    val baselineMae: BigDecimal? = null,

    @Column(name = "baseline_wape", precision = 15, scale = 2)
    val baselineWape: BigDecimal? = null,

    @Column(name = "history_json", nullable = false, columnDefinition = "longtext")
    val historyJson: String = "[]",

    @Column(name = "forecast_json", nullable = false, columnDefinition = "longtext")
    val forecastJson: String = "[]"
)
