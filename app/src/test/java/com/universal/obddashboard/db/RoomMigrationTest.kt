package com.universal.obddashboard.db

import androidx.room.Room
import androidx.room.testing.MigrationTestHelper
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Migração de verdade (SQLite no Robolectric): cria o banco na v1 com uma viagem, telemetria e
 * falha, migra até a versão atual e confere que nada se perdeu e que o Room aceita o esquema.
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class RoomMigrationTest {

    private val name = "migration-test.db"

    @get:Rule val helper = MigrationTestHelper(InstrumentationRegistry.getInstrumentation(), AppDatabase::class.java)

    @Test fun v1DataSurvivesAllMigrations() {
        helper.createDatabase(name, 1).use { db ->
            db.execSQL("INSERT INTO trips (id, profile_id, start_time, end_time, distance_km, max_speed_kmh, max_rpm, fuel_used_l) VALUES (1, 'p', 1000, 2000, 418.0, 120.0, 4500.0, 32.2)")
            db.execSQL("INSERT INTO telemetry_log (trip_id, timestamp, rpm, speed_obd_kmh, latitude, longitude) VALUES (1, 1500, 3000.0, 100.0, -20.5, -54.6)")
            db.execSQL("INSERT INTO diagnostic_trouble_codes (trip_id, code, kind, detected_at) VALUES (1, 'P0420', 'CONFIRMED', 1600)")
        }
        // Valida cada passo contra o esquema exportado
        helper.runMigrationsAndValidate(name, 2, true, AppDatabase.MIGRATION_1_2).close()
        helper.runMigrationsAndValidate(name, 3, true, AppDatabase.MIGRATION_2_3).close()
        helper.runMigrationsAndValidate(name, 4, true, AppDatabase.MIGRATION_3_4).close()
        helper.runMigrationsAndValidate(name, 5, true, AppDatabase.MIGRATION_4_5).close()
        helper.runMigrationsAndValidate(name, 6, true, AppDatabase.MIGRATION_5_6).close()
        helper.runMigrationsAndValidate(name, 7, true, AppDatabase.MIGRATION_6_7).use { db ->
            db.execSQL("INSERT INTO maintenance_items (id, vehicle_id, name, interval_km, interval_months, notes, created_at) VALUES (1, 'v1', 'Troca de óleo do motor', 10000.0, 12, NULL, 1000)")
        }
        helper.runMigrationsAndValidate(name, 8, true, AppDatabase.MIGRATION_7_8).close()
        helper.runMigrationsAndValidate(name, 9, true, AppDatabase.MIGRATION_8_9).close()
        helper.runMigrationsAndValidate(name, 10, true, AppDatabase.MIGRATION_9_10).close()

        // E o app abre o banco migrado com as migrações que usa de fato
        val db = Room.databaseBuilder(ApplicationProvider.getApplicationContext(), AppDatabase::class.java, name)
            .addMigrations(*AppDatabase.ALL_MIGRATIONS)
            .allowMainThreadQueries()
            .build()
        try {
            runBlocking {
                val trip = db.tripDao().getTrip(1)!!
                assertEquals(418.0, trip.distanceKm, 0.0)
                // Viagem de antes da vida do óleo (v9): sem uso do motor, conta só os km
                assertEquals(0.0, trip.engineS, 0.0)
                // E de antes do comparativo de combustíveis (v10): sem ar nem km de estrada até o Resumo calcular
                assertNull(trip.acS)
                assertNull(trip.fastKm)
                assertEquals(1, db.tripDao().telemetryForTrip(1).size)
                val dtc = db.tripDao().dtcsForTrip(1).single()
                assertEquals("P0420", dtc.code)
                assertNull(dtc.ecuFreezeJson)
                // Dados de antes dos veículos ficam no primeiro veículo
                assertEquals("v1", db.tripDao().getTrip(1)!!.vehicleId)
                assertEquals("v1", db.tripDao().dtcsForTrip(1).single().vehicleId)
                assertEquals(1, db.tripDao().recentTrips(10, "v1").size)
                assertEquals(0, db.tripDao().recentTrips(10, "outro").size)
                assertEquals(1, db.tripDao().telemetryAfter(0, "v1", 10).size)
                assertEquals(0, db.tripDao().telemetryAfter(0, "outro", 10).size)
                assertEquals(0, db.fuelUpDao().all("v1").size)
                db.tripDao().setEcuFreeze(1, "P0420", "{\"code\":\"P0420\"}")
                assertEquals("{\"code\":\"P0420\"}", db.tripDao().dtcsForTrip(1).single().ecuFreezeJson)
                db.aiAnswerDao().save(AiAnswerEntity(kind = "trip", ref = "1", text = "a", createdAt = 1))
                db.aiAnswerDao().save(AiAnswerEntity(kind = "trip", ref = "1", text = "b", createdAt = 2))
                assertEquals("b", db.aiAnswerDao().get("trip", "1")!!.text)
                // Contador de combustível (v7): soma no mesmo minuto, separa por veículo e por período
                val tally = db.fuelTallyDao()
                assertEquals(0.0, tally.litersBetween(0, Long.MAX_VALUE, "v1"), 0.0)
                tally.add("v1", mapOf(60_000L to 0.5, 120_000L to 0.25))
                tally.add("v1", mapOf(60_000L to 0.5))
                tally.add("outro", mapOf(60_000L to 9.0))
                assertEquals(1.25, tally.litersBetween(0, Long.MAX_VALUE, "v1"), 1e-9)
                assertEquals(1.0, tally.litersBetween(0, 120_000L, "v1"), 1e-9)
                tally.deleteOfVehicle("outro")
                assertEquals(0.0, tally.litersBetween(0, Long.MAX_VALUE, "outro"), 0.0)
                // Tipo do item (v8): o que já existia é serviço; documento entra na mesma lista
                val maint = db.maintenanceDao()
                assertEquals(MaintenanceItemEntity.KIND_SERVICE, maint.items("v1").single().kind)
                maint.insertItem(MaintenanceItemEntity(vehicleId = "v1", name = "IPVA", intervalMonths = 12, createdAt = 2000, nextAt = 3000,
                    kind = MaintenanceItemEntity.KIND_DOCUMENT))
                assertEquals(listOf("IPVA" to true, "Troca de óleo do motor" to false), maint.items("v1").map { it.name to it.isDocument })
            }
        } finally {
            db.close()
        }
    }
}
