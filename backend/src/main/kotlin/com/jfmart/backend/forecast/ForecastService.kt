package com.jfmart.backend.forecast

import com.fasterxml.jackson.core.type.TypeReference
import com.fasterxml.jackson.databind.ObjectMapper
import com.jfmart.backend.order.OrderRepository
import com.jfmart.backend.order.OrderStatus
import com.jfmart.backend.product.ProductRepository
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.web.server.ResponseStatusException
import java.math.BigDecimal
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Collects weekly demand, has Python forecast it and keeps the latest result for each source.
 * Python can take a minute, so no database transaction is held open while it runs.
 */
@Service
class ForecastService(
    private val historyRepository: DemandHistoryRepository,
    private val runRepository: ForecastRunRepository,
    private val seriesRepository: ForecastSeriesRepository,
    private val orderRepository: OrderRepository,
    private val productRepository: ProductRepository,
    private val python: PythonRunner,
    private val json: ObjectMapper,
    transactionManager: PlatformTransactionManager
) {
    private val transaction = TransactionTemplate(transactionManager)
    private val busy = AtomicBoolean(false)

    /** Creates the invented sample history, replacing any earlier sample. Real data is not touched. */
    fun loadSampleData(): SampleDataResponse = oneAtATime {
        val sample = json.readValue(python.run("generate_sample_data.py"), SampleData::class.java)
        val rows = sample.series.flatMap { series ->
            series.weeks.map {
                DemandHistory(
                    productName = series.product,
                    unit = series.unit,
                    weekStart = it.week,
                    quantity = it.quantity,
                    source = HistorySource.SAMPLE
                )
            }
        }
        transaction.executeWithoutResult {
            historyRepository.deleteAllOfSource(HistorySource.SAMPLE)
            historyRepository.saveAll(rows)
        }
        SampleDataResponse(sample.series.size, sample.series.maxOfOrNull { it.weeks.size } ?: 0)
    }

    /**
     * Stores past sales from a CSV file, replacing any earlier import. The old forecast from real
     * orders is dropped because it no longer matches the data.
     */
    fun importHistory(csv: String): ImportResponse = oneAtATime {
        val history = try {
            HistoryCsv.parse(csv, LocalDate.now())
        } catch (e: HistoryCsvException) {
            throw ResponseStatusException(HttpStatus.BAD_REQUEST, e.message)
        }
        val rows = history.weeks.map {
            DemandHistory(
                productName = it.product,
                unit = it.unit,
                weekStart = it.week,
                quantity = it.quantity,
                source = HistorySource.IMPORTED
            )
        }
        try {
            replaceImported(rows)
        } catch (e: DataIntegrityViolationException) {
            // The database ignores accents when comparing names, so it can see duplicates that we did not
            throw ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "Nothing was imported. Two product names or units differ only in accents or symbols. Make them the same."
            )
        }
        ImportResponse(
            rows = history.rows,
            products = history.weeks.distinctBy { it.product.lowercase() to it.unit.lowercase() }.size,
            firstWeek = history.weeks.minOf { it.week },
            lastWeek = history.weeks.maxOf { it.week }
        )
    }

    fun removeImportedHistory() = oneAtATime { replaceImported(emptyList()) }

    private fun replaceImported(rows: List<DemandHistory>) {
        transaction.executeWithoutResult {
            historyRepository.deleteAllOfSource(HistorySource.IMPORTED)
            historyRepository.saveAll(rows)
            runRepository.deleteAllOfSource(ForecastSource.REAL)
        }
    }

    fun run(source: ForecastSource): ForecastResponse = oneAtATime {
        val history = transaction.execute { history(source) }!!
        if (history.isEmpty()) {
            throw ResponseStatusException(
                HttpStatus.CONFLICT,
                if (source == ForecastSource.SAMPLE) "There is no sample data yet. Load the sample data first."
                else "There are no confirmed orders or imported history to forecast from yet."
            )
        }
        val today = LocalDate.now()
        val input = json.writeValueAsBytes(ForecastInput(today, history))
        val output = json.readValue(python.run("forecast.py", input), ForecastOutput::class.java)

        transaction.executeWithoutResult {
            runRepository.deleteAllOfSource(source)
            val run = runRepository.save(ForecastRun(source = source, asOf = today, testWeeks = output.testWeeks))
            seriesRepository.saveAll(output.series.map { toEntity(run.id, it) })
        }
        latest(source)
    }

    fun latest(source: ForecastSource): ForecastResponse = transaction.execute {
        val run = runRepository.findFirstBySourceOrderByIdDesc(source)
        val series = run?.let { seriesRepository.findByRunIdOrderByProductNameAsc(it.id) } ?: emptyList()
        ForecastResponse(
            source = source,
            synthetic = source == ForecastSource.SAMPLE,
            sampleDataLoaded = historyRepository.existsBySource(HistorySource.SAMPLE),
            historyImported = historyRepository.existsBySource(HistorySource.IMPORTED),
            createdAt = run?.createdAt,
            asOf = run?.asOf,
            testWeeks = run?.testWeeks,
            series = series.map(::toResponse)
        )
    }!!

    // ---- history ----

    private fun history(source: ForecastSource): List<SeriesInput> =
        if (source == ForecastSource.SAMPLE) group(stored(HistorySource.SAMPLE))
        // The most ordered products first, limited so that many one-off requests cannot stall a run
        else group(orderDemand() + stored(HistorySource.IMPORTED))
            .sortedByDescending { series -> series.weeks.sumOf { it.quantity } }
            .take(MAX_SERIES)

    private data class Demand(val product: String, val unit: String, val week: LocalDate, val quantity: BigDecimal)

    private fun stored(source: HistorySource) =
        historyRepository.findBySourceOrderByProductNameAscWeekStartAsc(source)
            .map { Demand(it.productName, it.unit, it.weekStart, it.quantity) }

    /**
     * What clients actually ordered: lines of orders the admin accepted (not pending, not cancelled),
     * dated when the order was placed. Python adds the days up into weeks.
     */
    private fun orderDemand(): List<Demand> {
        val names = productRepository.findAll().associate { it.id to it.name }
        return orderRepository.findAllByOrderByCreatedAtDesc()
            .filter { it.status != OrderStatus.PENDING && it.status != OrderStatus.CANCELLED }
            .flatMap { order ->
                order.items.map { item ->
                    val name = item.productId?.let { names[it] } ?: item.itemName
                    Demand(name, item.unit, order.createdAt.toLocalDate(), BigDecimal(item.quantity))
                }
            }
    }

    /** One series per product and unit; "Gloves " and "gloves" typed by clients count as the same item. */
    private fun group(demand: List<Demand>): List<SeriesInput> =
        demand.groupBy { it.product.trim().lowercase() to it.unit.trim().lowercase() }
            .values
            .map { rows ->
                SeriesInput(
                    product = rows.first().product.trim(),
                    unit = rows.first().unit.trim(),
                    weeks = rows.map { WeekQuantity(it.week, it.quantity) }
                )
            }

    // ---- mapping ----

    private fun toEntity(runId: Long, s: SeriesOutput) = ForecastSeries(
        runId = runId,
        productName = s.product,
        unit = s.unit,
        method = s.method,
        model = s.model,
        note = s.note?.take(512),
        mae = s.mae,
        wape = s.wape,
        baselineMae = s.baselineMae,
        baselineWape = s.baselineWape,
        historyJson = json.writeValueAsString(s.history),
        forecastJson = json.writeValueAsString(s.forecast)
    )

    private fun toResponse(s: ForecastSeries) = SeriesResponse(
        product = s.productName,
        unit = s.unit,
        method = s.method,
        model = s.model,
        note = s.note,
        mae = s.mae,
        wape = s.wape,
        baselineMae = s.baselineMae,
        baselineWape = s.baselineWape,
        beatsBaseline = beats(s.mae, s.baselineMae),
        history = json.readValue(s.historyJson, object : TypeReference<List<WeekQuantity>>() {}),
        forecast = json.readValue(s.forecastJson, object : TypeReference<List<ForecastWeek>>() {})
    )

    // Takes plain values: entity properties are open (for JPA), so Kotlin cannot smart-cast them
    private fun beats(mae: BigDecimal?, baselineMae: BigDecimal?): Boolean? =
        if (mae != null && baselineMae != null) mae < baselineMae else null

    private fun <T> oneAtATime(work: () -> T): T {
        if (!busy.compareAndSet(false, true)) {
            throw ResponseStatusException(HttpStatus.CONFLICT, "A forecast is already being worked on. Try again in a minute.")
        }
        try {
            return work()
        } finally {
            busy.set(false)
        }
    }

    private companion object {
        // Each product with a long history takes a few seconds, and a run is stopped after 3 minutes
        const val MAX_SERIES = 25
    }
}
