package com.universal.obddashboard.db

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query

/**
 * Resumo de uma viagem apagada: o que o hodômetro do app e o computador de bordo (parciais desde a marca,
 * últimos ~50 km) somam. Apagar o histórico tira o trajeto e a telemetria, mas as contas continuam certas.
 */
@Entity(tableName = "trip_archive", indices = [Index("start_time")])
data class TripArchiveEntity(
    /** O mesmo id da viagem apagada (o SQLite não reaproveita ids de viagem). */
    @PrimaryKey val id: Long,
    @ColumnInfo(name = "vehicle_id") val vehicleId: String,
    @ColumnInfo(name = "start_time") val startTime: Long,
    @ColumnInfo(name = "end_time") val endTime: Long?,
    @ColumnInfo(name = "distance_km") val distanceKm: Double,
    @ColumnInfo(name = "fuel_used_l") val fuelUsedL: Double,
    /** Uso do motor da viagem (a vida do óleo continua certa depois de apagar o histórico). */
    @ColumnInfo(name = "engine_s", defaultValue = "0") val engineS: Double = 0.0,
    @ColumnInfo(name = "idle_s", defaultValue = "0") val idleS: Double = 0.0,
    @ColumnInfo(name = "cold_s", defaultValue = "0") val coldS: Double = 0.0,
    @ColumnInfo(name = "high_rpm_s", defaultValue = "0") val highRpmS: Double = 0.0,
    /** Comparativo de combustíveis (ver TripEntity). */
    @ColumnInfo(name = "ac_s") val acS: Double? = null,
    @ColumnInfo(name = "fast_km") val fastKm: Double? = null,
) {
    companion object {
        fun of(t: TripEntity) = TripArchiveEntity(
            t.id, t.vehicleId, t.startTime, t.endTime, t.distanceKm, t.fuelUsedL, t.engineS, t.idleS, t.coldS, t.highRpmS, t.acS, t.fastKm,
        )
    }
}

/** Velocidade da ECU e do GPS no mesmo instante, das viagens apagadas (sugestão da correção da velocidade). */
@Entity(tableName = "speed_kept", indices = [Index("vehicle_id", "timestamp")])
data class SpeedKeptEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    @ColumnInfo(name = "vehicle_id") val vehicleId: String,
    val timestamp: Long,
    val obd: Double,
    val gps: Double,
    val accuracy: Float?,
)

@Dao
interface KeptHistoryDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun archive(list: List<TripArchiveEntity>)

    /** Uso do motor das viagens apagadas desde [since] (vida do óleo). */
    @Query("SELECT distance_km, engine_s, idle_s, cold_s, high_rpm_s FROM trip_archive WHERE vehicle_id = :vehicleId AND start_time >= :since")
    suspend fun usageSince(since: Long, vehicleId: String): List<TripUsageRow>

    @Query("SELECT COALESCE(SUM(distance_km), 0) FROM trip_archive WHERE vehicle_id = :vehicleId")
    suspend fun totalDistanceKm(vehicleId: String): Double

    @Query("SELECT COALESCE(SUM(distance_km), 0) FROM trip_archive WHERE start_time >= :since AND vehicle_id = :vehicleId")
    suspend fun distanceSinceKm(since: Long, vehicleId: String): Double

    @Query(
        "SELECT COALESCE(SUM(distance_km), 0) AS km, COALESCE(SUM(fuel_used_l), 0) AS liters FROM trip_archive " +
            "WHERE vehicle_id = :vehicleId AND start_time >= :since AND id NOT IN (:excludeA, :excludeB)",
    )
    suspend fun totalsSince(since: Long, vehicleId: String, excludeA: Long, excludeB: Long): Totals

    @Query("SELECT * FROM trip_archive WHERE id = :id")
    suspend fun get(id: Long): TripArchiveEntity?

    @Query("SELECT * FROM trip_archive WHERE vehicle_id = :vehicleId ORDER BY start_time DESC LIMIT :limit")
    suspend fun recent(limit: Int, vehicleId: String): List<TripArchiveEntity>

    @Insert
    suspend fun keepSpeed(list: List<SpeedKeptEntity>)

    @Query(
        "SELECT timestamp, obd, gps, accuracy FROM speed_kept WHERE vehicle_id = :vehicleId ORDER BY timestamp DESC LIMIT :limit",
    )
    suspend fun speedSamples(limit: Int, vehicleId: String): List<SpeedSample>

    /** Fica só com as [keep] mais recentes (a sugestão não usa mais que isso). */
    @Query(
        "DELETE FROM speed_kept WHERE vehicle_id = :vehicleId AND id NOT IN " +
            "(SELECT id FROM speed_kept WHERE vehicle_id = :vehicleId ORDER BY timestamp DESC LIMIT :keep)",
    )
    suspend fun trimSpeed(vehicleId: String, keep: Int)

    @Query("SELECT COUNT(*) FROM trip_archive WHERE vehicle_id = :vehicleId")
    suspend fun tripCount(vehicleId: String): Int

    @Query("SELECT COUNT(*) FROM speed_kept WHERE vehicle_id = :vehicleId")
    suspend fun speedCount(vehicleId: String): Int

    @Query("DELETE FROM trip_archive WHERE vehicle_id = :vehicleId")
    suspend fun deleteTripsOfVehicle(vehicleId: String)

    @Query("DELETE FROM speed_kept WHERE vehicle_id = :vehicleId")
    suspend fun deleteSpeedOfVehicle(vehicleId: String)
}

/** Km e uso do motor de uma viagem (vida do óleo). */
data class TripUsageRow(
    @ColumnInfo(name = "distance_km") val km: Double,
    @ColumnInfo(name = "engine_s") val engineS: Double,
    @ColumnInfo(name = "idle_s") val idleS: Double,
    @ColumnInfo(name = "cold_s") val coldS: Double,
    @ColumnInfo(name = "high_rpm_s") val highRpmS: Double,
)
