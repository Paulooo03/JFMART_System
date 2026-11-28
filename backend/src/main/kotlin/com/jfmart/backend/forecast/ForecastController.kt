package com.jfmart.backend.forecast

import org.springframework.http.ContentDisposition
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.server.ResponseStatusException

/** Product-demand forecasting. Access is restricted to ROLE_ADMIN in SecurityConfig. */
@RestController
@RequestMapping("/api/admin/forecast")
class ForecastController(private val forecastService: ForecastService) {

    @PostMapping("/sample-data")
    fun loadSampleData() = forecastService.loadSampleData()

    @PostMapping("/import")
    fun importHistory(@RequestBody request: ImportRequest) = forecastService.importHistory(request.csv)

    @DeleteMapping("/import")
    fun removeImportedHistory(): ResponseEntity<Void> {
        forecastService.removeImportedHistory()
        return ResponseEntity.noContent().build()
    }

    @PostMapping("/run")
    fun run(@RequestBody request: RunRequest) = forecastService.run(request.source)

    @GetMapping("/latest")
    fun latest(@RequestParam source: ForecastSource) = forecastService.latest(source)

    @GetMapping("/export")
    fun export(@RequestParam source: ForecastSource): ResponseEntity<ByteArray> {
        val forecast = forecastService.latest(source)
        if (forecast.createdAt == null) {
            throw ResponseStatusException(HttpStatus.NOT_FOUND, "There is no forecast to download yet.")
        }
        val fileName = "demand-forecast-${source.name.lowercase()}-${forecast.asOf}.csv"
        return ResponseEntity.ok()
            .contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(fileName).build().toString())
            .body(csv(forecast).toByteArray(Charsets.UTF_8))
    }

    private fun csv(forecast: ForecastResponse): String {
        val header = listOf(
            "Data", "Product", "Unit", "Model", "Week starting", "Predicted", "Low (80%)", "High (80%)",
            "Error % (WAPE)", "Baseline error %"
        )
        val data = if (forecast.synthetic) "SYNTHETIC sample data" else "Real orders"
        val rows = forecast.series.flatMap { s ->
            s.forecast.map { week ->
                listOf(
                    data, s.product, s.unit, s.model, week.week, week.predicted, week.lower, week.upper,
                    s.wape ?: "", s.baselineWape ?: ""
                )
            }
        }
        // The byte-order mark lets Excel read accented letters correctly
        return "﻿" + (listOf(header) + rows).joinToString("") { row ->
            row.joinToString(",") { cell(it.toString()) } + "\r\n"
        }
    }

    /**
     * Quotes a value. Item names can be typed by clients, so a value that a spreadsheet would treat
     * as a formula gets a leading apostrophe.
     */
    private fun cell(value: String): String {
        val safe = if (value.firstOrNull() in FORMULA_STARTS) "'$value" else value
        return "\"" + safe.replace("\"", "\"\"") + "\""
    }

    private companion object {
        val FORMULA_STARTS = setOf('=', '+', '-', '@', '\t', '\r')
    }
}
