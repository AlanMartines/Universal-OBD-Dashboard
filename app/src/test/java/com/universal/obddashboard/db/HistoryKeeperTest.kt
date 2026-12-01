package com.universal.obddashboard.db

import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.universal.obddashboard.fuel.FuelCalibration
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Apagar o histórico inteiro não muda o hodômetro do app, o computador de bordo, a calibração do consumo nem a da velocidade. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class HistoryKeeperTest {

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), AppDatabase::class.java)
        .allowMainThreadQueries().build()
    private val v = "v1"

    @After fun close() = db.close()

    /** Viagem de [minutes] min a 6 L/h, uma amostra a cada 2 s, com velocidade da ECU e do GPS. */
    private suspend fun trip(start: Long, minutes: Int, km: Double): Long {
        val id = db.tripDao().insertTrip(TripEntity(profileId = "p", startTime = start, endTime = start + minutes * 60_000L, distanceKm = km, fuelUsedL = minutes / 10.0, vehicleId = v))
        for (i in 0..minutes * 30) {
            db.tripDao().insertTelemetry(TelemetryLogEntity(tripId = id, timestamp = start + i * 2000L, speedObdKmh = 40.0, speedGpsKmh = 41.0, fuelLph = 6.0))
        }
        return id
    }

    private suspend fun snapshot(running: Long) = listOf(
        HistoryKeeper.distanceSinceKm(db, 0, v),
        HistoryKeeper.totalDistanceKm(db, v),
        HistoryKeeper.totalsSince(db, 0, v, running, -1).let { it.km + it.liters * 1000 },
        FuelCalibration.integrateLiters(db.tripDao().fuelSamples(0, 10_000_000, v)) + db.fuelTallyDao().litersBetween(0, 10_000_000, v),
        FuelCalibration.integrateLiters(db.tripDao().fuelSamples(1_000_000, 10_000_000, v)) + db.fuelTallyDao().litersBetween(1_000_000, 10_000_000, v),
        HistoryKeeper.speedSamples(db, 20_000, v).size.toDouble(),
        HistoryKeeper.recentLegs(db, 40, v).filter { it.first != running }.sumOf { it.second },
    )

    @Test fun deletingTheWholeHistoryKeepsEveryTotal() = runBlocking {
        trip(0, 10, 7.0)
        trip(1_200_000, 5, 3.5)
        val running = trip(3_000_000, 3, 2.0)
        val before = snapshot(running)
        db.withTransaction {
            HistoryKeeper.beforeDeletingAllExcept(db, running, v)
            db.tripDao().deleteTripsExcept(running, v)
        }
        assertEquals(1, db.tripDao().tripCount())
        val after = snapshot(running)
        for (i in before.indices) assertEquals("conta $i", before[i], after[i], 1e-9)
        // A viagem da marca, já apagada, continua com km e litros
        assertEquals(3.5, HistoryKeeper.tripLeg(db, 2)!!.first, 0.0)

        // Apagar de novo (a viagem que estava em andamento) soma ao que já estava guardado
        db.withTransaction {
            HistoryKeeper.beforeDeletingAllExcept(db, -1, v)
            db.tripDao().deleteTripsExcept(-1, v)
        }
        assertEquals(12.5, HistoryKeeper.totalDistanceKm(db, v), 1e-9)
        assertEquals(18 * 0.1, db.fuelTallyDao().litersBetween(0, 10_000_000, v), 1e-9)

        // Zerar os totais guardados
        db.withTransaction { HistoryKeeper.clear(db, v) }
        assertEquals(0.0, HistoryKeeper.totalDistanceKm(db, v), 0.0)
        assertEquals(0.0, db.fuelTallyDao().litersBetween(0, 10_000_000, v), 0.0)
        assertEquals(0, HistoryKeeper.speedSamples(db, 20_000, v).size)
    }

    @Test fun zeroingOnePartKeepsTheOthers() = runBlocking {
        trip(0, 10, 7.0)
        db.withTransaction {
            HistoryKeeper.beforeDeletingAllExcept(db, -1, v)
            db.tripDao().deleteTripsExcept(-1, v)
        }
        val antes = HistoryKeeper.summary(db, v)
        assertEquals(1, antes.trips)
        assertTrue(antes.fuelMinutes > 0 && antes.speedSamples > 0)

        // Pneu trocado: só a velocidade guardada sai
        assertTrue(db.withTransaction { HistoryKeeper.clearPart(db, v, HistoryKeeper.SPEED) })
        val depois = HistoryKeeper.summary(db, v)
        assertEquals(0, depois.speedSamples)
        assertEquals(antes.trips, depois.trips)
        assertEquals(antes.km, depois.km, 0.0)
        assertEquals(antes.fuelLiters, depois.fuelLiters, 1e-9)

        assertTrue(db.withTransaction { HistoryKeeper.clearPart(db, v, HistoryKeeper.FUEL) })
        assertEquals(0, HistoryKeeper.summary(db, v).fuelMinutes)
        assertEquals(1, HistoryKeeper.summary(db, v).trips)
        assertFalse(db.withTransaction { HistoryKeeper.clearPart(db, v, "outra") })
    }

    @Test fun keptSpeedSamplesAreCapped() = runBlocking {
        db.keptHistoryDao().keepSpeed((1..50).map { SpeedKeptEntity(vehicleId = v, timestamp = it.toLong(), obd = 40.0, gps = 41.0, accuracy = null) })
        db.keptHistoryDao().trimSpeed(v, 20)
        val left = HistoryKeeper.speedSamples(db, 100, v)
        assertEquals(20, left.size)
        assertEquals(50L, left.first().timestamp)
        assertEquals(31L, left.last().timestamp)
    }
}
