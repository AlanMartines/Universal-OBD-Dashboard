package com.universal.obddashboard.db

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

/**
 * Contador de combustível: litros estimados pelo app, minuto a minuto, das viagens que já foram apagadas.
 * Ao apagar o histórico, o consumo das viagens vem para cá antes; assim a estimativa de cada intervalo entre
 * tanques cheios (calibração do consumo) não depende de guardar as viagens.
 */
@Entity(tableName = "fuel_tally", primaryKeys = ["vehicle_id", "minute"])
data class FuelTallyEntity(
    @ColumnInfo(name = "vehicle_id") val vehicleId: String,
    /** Início do minuto (epoch ms). */
    val minute: Long,
    val liters: Double,
)

@Dao
interface FuelTallyDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun putAll(list: List<FuelTallyEntity>)

    @Query("SELECT * FROM fuel_tally WHERE vehicle_id = :vehicleId AND minute IN (:minutes)")
    suspend fun ofMinutes(vehicleId: String, minutes: List<Long>): List<FuelTallyEntity>

    /** Litros guardados no período [from, to). */
    @Query("SELECT COALESCE(SUM(liters), 0) FROM fuel_tally WHERE vehicle_id = :vehicleId AND minute >= :from AND minute < :to")
    suspend fun litersBetween(from: Long, to: Long, vehicleId: String): Double

    @Query("SELECT COUNT(*) FROM fuel_tally WHERE vehicle_id = :vehicleId")
    suspend fun minuteCount(vehicleId: String): Int

    @Query("SELECT COALESCE(SUM(liters), 0) FROM fuel_tally WHERE vehicle_id = :vehicleId")
    suspend fun totalLiters(vehicleId: String): Double

    @Query("DELETE FROM fuel_tally WHERE vehicle_id = :vehicleId")
    suspend fun deleteOfVehicle(vehicleId: String)

    /** Soma [byMinute] ao que já está guardado (chame dentro de uma transação). */
    suspend fun add(vehicleId: String, byMinute: Map<Long, Double>) {
        if (byMinute.isEmpty()) return
        val have = byMinute.keys.chunked(500).flatMap { ofMinutes(vehicleId, it) }.associate { it.minute to it.liters }
        putAll(byMinute.map { (m, l) -> FuelTallyEntity(vehicleId, m, (have[m] ?: 0.0) + l) })
    }
}
