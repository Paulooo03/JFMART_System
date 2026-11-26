package com.jfmart.backend.forecast

import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param

interface DemandHistoryRepository : JpaRepository<DemandHistory, Long> {
    fun findBySourceOrderByProductNameAscWeekStartAsc(source: HistorySource): List<DemandHistory>
    fun existsBySource(source: HistorySource): Boolean

    // A bulk delete runs immediately, so replacement rows can be inserted in the same transaction
    @Modifying
    @Query("delete from DemandHistory d where d.source = :source")
    fun deleteAllOfSource(@Param("source") source: HistorySource)
}

interface ForecastRunRepository : JpaRepository<ForecastRun, Long> {
    fun findFirstBySourceOrderByIdDesc(source: ForecastSource): ForecastRun?

    /** The database removes each run's series with it (ON DELETE CASCADE). */
    @Modifying
    @Query("delete from ForecastRun r where r.source = :source")
    fun deleteAllOfSource(@Param("source") source: ForecastSource)
}

interface ForecastSeriesRepository : JpaRepository<ForecastSeries, Long> {
    fun findByRunIdOrderByProductNameAsc(runId: Long): List<ForecastSeries>
}
