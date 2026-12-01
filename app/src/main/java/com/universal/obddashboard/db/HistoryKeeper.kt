package com.universal.obddashboard.db

import com.universal.obddashboard.fuel.FuelCalibration

/**
 * Antes de apagar viagens, guarda o que as contas do app usam delas: o consumo minuto a minuto (calibração do
 * consumo entre tanques cheios), o resumo de cada viagem (hodômetro do app e computador de bordo) e as amostras
 * de velocidade ECU × GPS (sugestão da correção da velocidade). Chamar dentro da mesma transação que apaga.
 * Só ao apagar o histórico inteiro (a limpeza de rotina); apagar uma viagem sozinha a descarta das contas
 * (é como se tira uma viagem com dado ruim).
 */
object HistoryKeeper {

    /** O mesmo limite da sugestão da correção da velocidade. */
    const val SPEED_SAMPLES = 20_000

    suspend fun beforeDeletingAllExcept(db: AppDatabase, keepTripId: Long, vehicleId: String) {
        val dao = db.tripDao()
        keep(
            db, vehicleId, dao.tripsExcept(keepTripId, vehicleId),
            dao.fuelSamplesExcept(keepTripId, vehicleId), dao.speedSamplesExcept(keepTripId, vehicleId, SPEED_SAMPLES),
        )
    }

    /** Zera o que foi guardado do veículo (botão no Histórico; ao excluir o veículo). */
    suspend fun clear(db: AppDatabase, vehicleId: String) {
        db.fuelTallyDao().deleteOfVehicle(vehicleId)
        db.keptHistoryDao().deleteTripsOfVehicle(vehicleId)
        db.keptHistoryDao().deleteSpeedOfVehicle(vehicleId)
    }

    /** O que está guardado, por parte, para a tela mostrar antes de zerar. */
    data class Summary(val trips: Int, val km: Double, val fuelMinutes: Int, val fuelLiters: Double, val speedSamples: Int)

    suspend fun summary(db: AppDatabase, vehicleId: String) = Summary(
        db.keptHistoryDao().tripCount(vehicleId), db.keptHistoryDao().totalDistanceKm(vehicleId),
        db.fuelTallyDao().minuteCount(vehicleId), db.fuelTallyDao().totalLiters(vehicleId), db.keptHistoryDao().speedCount(vehicleId),
    )

    /**
     * Zera uma parte só do que foi guardado: "trips" (hodômetro do app e computador de bordo), "fuel" (consumo entre
     * tanques cheios) ou "speed" (sugestão da correção da velocidade). Falso se a parte não existir.
     */
    suspend fun clearPart(db: AppDatabase, vehicleId: String, part: String): Boolean {
        when (part) {
            TRIPS -> db.keptHistoryDao().deleteTripsOfVehicle(vehicleId)
            FUEL -> db.fuelTallyDao().deleteOfVehicle(vehicleId)
            SPEED -> db.keptHistoryDao().deleteSpeedOfVehicle(vehicleId)
            else -> return false
        }
        return true
    }

    const val TRIPS = "trips"
    const val FUEL = "fuel"
    const val SPEED = "speed"

    private suspend fun keep(db: AppDatabase, vehicleId: String, trips: List<TripEntity>, fuel: List<FuelSample>, speed: List<SpeedSample>) {
        if (trips.isEmpty()) return
        db.fuelTallyDao().add(vehicleId, FuelCalibration.litersByMinute(fuel))
        db.keptHistoryDao().archive(trips.map { TripArchiveEntity.of(it) })
        if (speed.isNotEmpty()) {
            db.keptHistoryDao().keepSpeed(speed.map { SpeedKeptEntity(vehicleId = vehicleId, timestamp = it.timestamp, obd = it.obd, gps = it.gps, accuracy = it.accuracy) })
            db.keptHistoryDao().trimSpeed(vehicleId, SPEED_SAMPLES)
        }
    }

    // ---------- leituras que somam o histórico gravado e o guardado ----------

    suspend fun distanceSinceKm(db: AppDatabase, since: Long, vehicleId: String): Double =
        db.tripDao().distanceSinceKm(since, vehicleId) + db.keptHistoryDao().distanceSinceKm(since, vehicleId)

    suspend fun totalDistanceKm(db: AppDatabase, vehicleId: String): Double =
        db.tripDao().totalDistanceKm(vehicleId) + db.keptHistoryDao().totalDistanceKm(vehicleId)

    suspend fun totalsSince(db: AppDatabase, since: Long, vehicleId: String, excludeA: Long, excludeB: Long): Totals {
        val a = db.tripDao().totalsSince(since, vehicleId, excludeA, excludeB)
        val b = db.keptHistoryDao().totalsSince(since, vehicleId, excludeA, excludeB)
        return Totals(a.km + b.km, a.liters + b.liters)
    }

    /** Distância e combustível de uma viagem, gravada ou já apagada. */
    suspend fun tripLeg(db: AppDatabase, id: Long): Pair<Double, Double>? =
        db.tripDao().getTrip(id)?.let { it.distanceKm to it.fuelUsedL }
            ?: db.keptHistoryDao().get(id)?.let { it.distanceKm to it.fuelUsedL }

    /** As [limit] viagens mais recentes (gravadas e apagadas), da mais nova para a mais velha: (id, km, litros). */
    suspend fun recentLegs(db: AppDatabase, limit: Int, vehicleId: String): List<Triple<Long, Double, Double>> =
        (db.tripDao().recentTrips(limit, vehicleId).map { Triple(it.id, it.startTime, it.distanceKm to it.fuelUsedL) } +
            db.keptHistoryDao().recent(limit, vehicleId).map { Triple(it.id, it.startTime, it.distanceKm to it.fuelUsedL) })
            .sortedByDescending { it.second }.take(limit).map { Triple(it.first, it.third.first, it.third.second) }

    /** Amostras de velocidade ECU × GPS mais recentes (gravadas e guardadas). */
    suspend fun speedSamples(db: AppDatabase, limit: Int, vehicleId: String): List<SpeedSample> =
        (db.tripDao().speedSamples(limit, vehicleId) + db.keptHistoryDao().speedSamples(limit, vehicleId))
            .sortedByDescending { it.timestamp }.take(limit)
}
