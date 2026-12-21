package com.universal.obddashboard.db

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * Confere a migração contra os esquemas exportados pelo Room (app/schemas): se o SQL da migração não
 * bater com o que o Room espera, o app quebra ao abrir o banco de quem já tem viagens gravadas.
 */
class MigrationSchemaTest {

    private fun entities(version: Int): Map<String, JsonObject> {
        val root = Json.parseToJsonElement(File("schemas/com.universal.obddashboard.db.AppDatabase/$version.json").readText())
        return root.jsonObject["database"]!!.jsonObject["entities"]!!.jsonArray
            .map { it.jsonObject }.associateBy { it["tableName"]!!.jsonPrimitive.content }
    }

    private fun sqlOf(e: JsonObject, table: String): List<String> =
        listOf(e["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", table)) +
            (e["indices"]?.jsonArray.orEmpty()).map { it.jsonObject["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", table) }

    @Test fun migration1to2CreatesExactlyTheExpectedTable() {
        val v2 = entities(2)
        assertEquals(sqlOf(v2["fuel_ups"]!!, "fuel_ups"), AppDatabase.MIGRATION_1_2_SQL)
    }

    @Test fun migration2to3AddsColumnAndAnswersTable() {
        val v2 = entities(2)
        val v3 = entities(3)
        assertEquals(sqlOf(v3["ai_answers"]!!, "ai_answers"), AppDatabase.MIGRATION_2_3_CREATE)
        assertEquals(v2.keys + "ai_answers", v3.keys)
        for (t in v2.keys - "diagnostic_trouble_codes") assertEquals(t, v2[t], v3[t])
        // A coluna nova é a única diferença na tabela de falhas (ALTER TABLE acrescenta no fim)
        val before = v2["diagnostic_trouble_codes"]!!["createSql"]!!.jsonPrimitive.content
        val after = v3["diagnostic_trouble_codes"]!!["createSql"]!!.jsonPrimitive.content
        assertEquals(before.replace("`gps_accuracy_m` REAL,", "`gps_accuracy_m` REAL, `ecu_freeze_json` TEXT,"), after)
        assertEquals("ALTER TABLE `diagnostic_trouble_codes` ADD COLUMN `ecu_freeze_json` TEXT", AppDatabase.MIGRATION_2_3_ALTER)
    }

    @Test fun migration4to5CreatesMaintenanceTables() {
        val v4 = entities(4)
        val v5 = entities(5)
        assertEquals(v4.keys + "maintenance_items" + "maintenance_records", v5.keys)
        for (t in v4.keys) assertEquals(t, v4[t], v5[t])
        assertEquals(
            sqlOf(v5["maintenance_items"]!!, "maintenance_items") + sqlOf(v5["maintenance_records"]!!, "maintenance_records"),
            AppDatabase.MIGRATION_4_5_SQL,
        )
    }

    @Test fun migration5to6AddsNextDueColumns() {
        val v5 = entities(5)
        val v6 = entities(6)
        assertEquals(v5.keys, v6.keys)
        for (t in v5.keys - "maintenance_items") assertEquals(t, v5[t], v6[t])
        val before = v5["maintenance_items"]!!["createSql"]!!.jsonPrimitive.content
        val after = v6["maintenance_items"]!!["createSql"]!!.jsonPrimitive.content
        assertEquals(before.replace("`created_at` INTEGER NOT NULL", "`created_at` INTEGER NOT NULL, `next_km` REAL, `next_at` INTEGER"), after)
        assertEquals(listOf("ALTER TABLE `maintenance_items` ADD COLUMN `next_km` REAL", "ALTER TABLE `maintenance_items` ADD COLUMN `next_at` INTEGER"), AppDatabase.MIGRATION_5_6_SQL)
    }

    @Test fun migration6to7CreatesTheKeptHistoryTables() {
        val v6 = entities(6)
        val v7 = entities(7)
        assertEquals(v6.keys + "fuel_tally" + "trip_archive" + "speed_kept", v7.keys)
        for (t in v6.keys) assertEquals(t, v6[t], v7[t])
        assertEquals(
            sqlOf(v7["fuel_tally"]!!, "fuel_tally") + sqlOf(v7["trip_archive"]!!, "trip_archive") + sqlOf(v7["speed_kept"]!!, "speed_kept"),
            AppDatabase.MIGRATION_6_7_SQL,
        )
    }

    @Test fun migration7to8AddsTheKindOfEachMaintenanceItem() {
        val v7 = entities(7)
        val v8 = entities(8)
        assertEquals(v7.keys, v8.keys)
        for (t in v7.keys - "maintenance_items") assertEquals(t, v7[t], v8[t])
        val before = v7["maintenance_items"]!!["createSql"]!!.jsonPrimitive.content
        val after = v8["maintenance_items"]!!["createSql"]!!.jsonPrimitive.content
        assertEquals(before.replace("`next_at` INTEGER)", "`next_at` INTEGER, `kind` TEXT NOT NULL DEFAULT 'service')"), after)
        assertEquals(listOf("ALTER TABLE `maintenance_items` ADD COLUMN `kind` TEXT NOT NULL DEFAULT 'service'"), AppDatabase.MIGRATION_7_8_SQL)
    }

    @Test fun migration8to9AddsTheOilLifeColumns() {
        val v8 = entities(8)
        val v9 = entities(9)
        assertEquals(v8.keys, v9.keys)
        val changed = setOf("trips", "trip_archive", "maintenance_items", "maintenance_records")
        for (t in v8.keys - changed) assertEquals(t, v8[t], v9[t])
        fun cols(e: Map<String, JsonObject>, t: String) =
            e[t]!!["fields"]!!.jsonArray.map { it.jsonObject["columnName"]!!.jsonPrimitive.content }
        val usage = listOf("engine_s", "idle_s", "cold_s", "high_rpm_s")
        assertEquals(cols(v8, "trips") + usage, cols(v9, "trips"))
        assertEquals(cols(v8, "trip_archive") + usage, cols(v9, "trip_archive"))
        assertEquals(cols(v8, "maintenance_items") + listOf("wear", "oil_viscosity", "oil_api_min"), cols(v9, "maintenance_items"))
        assertEquals(cols(v8, "maintenance_records") + listOf("oil_viscosity", "oil_base", "oil_api"), cols(v9, "maintenance_records"))
        assertEquals(14, AppDatabase.MIGRATION_8_9_SQL.size)
    }

    @Test fun migration9to10AddsTheFuelComparisonColumns() {
        val v9 = entities(9)
        val v10 = entities(10)
        assertEquals(v9.keys, v10.keys)
        val changed = setOf("trips", "trip_archive")
        for (t in v9.keys - changed) assertEquals(t, v9[t], v10[t])
        fun cols(e: Map<String, JsonObject>, t: String) =
            e[t]!!["fields"]!!.jsonArray.map { it.jsonObject["columnName"]!!.jsonPrimitive.content }
        assertEquals(cols(v9, "trips") + listOf("ac_s", "fast_km"), cols(v10, "trips"))
        assertEquals(cols(v9, "trip_archive") + listOf("ac_s", "fast_km"), cols(v10, "trip_archive"))
        assertEquals(4, AppDatabase.MIGRATION_9_10_SQL.size)
    }

    @Test fun existingTablesAreUnchanged() {
        val v1 = entities(1)
        val v2 = entities(2)
        assertEquals(v1.keys + "fuel_ups", v2.keys)
        for (t in v1.keys) assertEquals(t, v1[t], v2[t])
    }
}
