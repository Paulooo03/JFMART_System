package com.jfmart.backend.forecast

import java.math.BigDecimal
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.ResolverStyle
import java.time.temporal.TemporalAdjusters

/** The demand for one product in one week (starting Monday), added up from the file. */
data class ImportedWeek(val product: String, val unit: String, val week: LocalDate, val quantity: BigDecimal)

data class ImportedHistory(val rows: Int, val weeks: List<ImportedWeek>)

/** The file cannot be imported. The message is meant for the admin. */
class HistoryCsvException(message: String) : RuntimeException(message)

/**
 * Reads past sales from a CSV file with the columns date, product, unit and quantity.
 * Either the whole file is accepted or nothing is, so a half-imported history cannot happen.
 */
object HistoryCsv {
    const val MAX_CHARACTERS = 2_000_000
    private const val MAX_PROBLEMS = 5
    private val COLUMNS = listOf("date", "product", "unit", "quantity")
    private val EARLIEST = LocalDate.of(2000, 1, 1)
    private val LARGEST = BigDecimal("1000000000")

    // 2025-03-31, or 3/31/2025 as Excel usually rewrites it (month first)
    private val DATE_FORMATS = listOf("uuuu-MM-dd", "M/d/uuuu")
        .map { DateTimeFormatter.ofPattern(it).withResolverStyle(ResolverStyle.STRICT) }

    // Commas are accepted only between groups of three digits, so "1,5" is not read as 15
    private val QUANTITY = Regex("""(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?""")

    fun parse(text: String, today: LocalDate): ImportedHistory {
        if (text.length > MAX_CHARACTERS) fail("The file is too large. The limit is about 2 MB.")
        if ('�' in text) fail("Some characters could not be read. In Excel, save the file as \"CSV UTF-8\".")

        val records = records(text.removePrefix("﻿"))
        val header = records.firstOrNull()?.map { it.trim().lowercase() } ?: emptyList()
        val columns = COLUMNS.map { header.indexOf(it) }
        if (columns.any { it < 0 }) {
            fail("The first row must name the columns date, product, unit and quantity, separated by commas.")
        }

        val totals = LinkedHashMap<Triple<String, String, LocalDate>, ImportedWeek>()
        val problems = mutableListOf<String>()
        var rows = 0
        for ((index, record) in records.withIndex().drop(1)) {
            if (record.all { it.isBlank() }) continue
            val (dateText, product, unit, quantityText) = columns.map { record.getOrElse(it) { "" }.trim() }
            val date = date(dateText)
            val quantity = quantity(quantityText)
            val problem = when {
                date == null -> "the date must look like 2025-03-31 or 3/31/2025"
                date.isBefore(EARLIEST) -> "the date is before the year 2000"
                date.isAfter(today) -> "the date is in the future"
                product.isEmpty() -> "the product is empty"
                product.length > 256 -> "the product name is longer than 256 characters"
                unit.isEmpty() -> "the unit is empty"
                unit.length > 64 -> "the unit is longer than 64 characters"
                quantity == null -> "the quantity must be a number of 0 or more, with at most 2 decimals"
                else -> null
            }
            if (problem != null) {
                // The header is row 1, as a spreadsheet numbers it
                problems.add("Row ${index + 1}: $problem.")
                if (problems.size == MAX_PROBLEMS) break
                continue
            }
            rows++
            val week = date!!.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
            val key = Triple(product.lowercase(), unit.lowercase(), week)
            val earlier = totals[key]
            totals[key] = earlier?.copy(quantity = earlier.quantity + quantity!!)
                ?: ImportedWeek(product, unit, week, quantity!!)
        }

        if (problems.isNotEmpty()) fail("Nothing was imported. " + problems.joinToString(" "))
        if (rows == 0) fail("The file has no rows of data.")
        if (totals.values.any { it.quantity > LARGEST }) fail("A weekly total is too large to be a real quantity.")
        return ImportedHistory(rows, totals.values.toList())
    }

    private fun date(text: String): LocalDate? = DATE_FORMATS.firstNotNullOfOrNull {
        try {
            LocalDate.parse(text, it)
        } catch (e: DateTimeParseException) {
            null
        }
    }

    private fun quantity(text: String): BigDecimal? {
        if (text.length > 20 || !QUANTITY.matches(text)) return null
        val value = BigDecimal(text.replace(",", ""))
        return if (value > LARGEST) null else value
    }

    /** Splits CSV text into rows of fields. Quoted fields may hold commas, line breaks and "" for a quote. */
    private fun records(text: String): List<List<String>> {
        val records = mutableListOf<List<String>>()
        var record = mutableListOf<String>()
        val field = StringBuilder()
        var quoted = false
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (quoted) {
                if (c != '"') field.append(c)
                else if (text.getOrNull(i + 1) == '"') {
                    field.append('"')
                    i++
                } else quoted = false
            } else when (c) {
                '"' -> if (field.isEmpty()) quoted = true else field.append(c)
                ',' -> {
                    record.add(field.toString())
                    field.clear()
                }
                '\r', '\n' -> {
                    if (c == '\r' && text.getOrNull(i + 1) == '\n') i++
                    record.add(field.toString())
                    field.clear()
                    records.add(record)
                    record = mutableListOf()
                }
                else -> field.append(c)
            }
            i++
        }
        if (quoted) fail("A quotation mark in the file is never closed.")
        if (field.isNotEmpty() || record.isNotEmpty()) {
            record.add(field.toString())
            records.add(record)
        }
        return records
    }

    private fun fail(message: String): Nothing = throw HistoryCsvException(message)
}
