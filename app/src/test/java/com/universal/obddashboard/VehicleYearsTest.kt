package com.universal.obddashboard

import com.universal.obddashboard.remote.DeviceStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.robolectric.annotation.Config

/** Ano de fabricação e do modelo no cadastro do veículo (ex.: 2012/2013). Robolectric: o org.json do Android. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class VehicleYearsTest {
    @Test fun labelLikeTheCarDocument() {
        val v = Vehicle("v1", "Carro", "perfil")
        assertNull(v.yearLabel)
        assertEquals("2012/2013", v.copy(manufactureYear = 2012, modelYear = 2013).yearLabel)
        assertEquals("2013", v.copy(manufactureYear = 2013, modelYear = 2013).yearLabel)
        assertEquals("2013", v.copy(modelYear = 2013).yearLabel)
        assertEquals("2012", v.copy(manufactureYear = 2012).yearLabel)
    }

    @Test fun parseYearsAcceptsEmptyAndTheNextModelYear() {
        assertEquals(null to null, Vehicles.parseYears("", " ", thisYear = 2026).getOrThrow())
        assertEquals(2012 to 2013, Vehicles.parseYears("2012", "2013", thisYear = 2026).getOrThrow())
        assertEquals(2026 to 2027, Vehicles.parseYears("2026", "2027", thisYear = 2026).getOrThrow())
        assertEquals(null to 2013, Vehicles.parseYears("", "2013", thisYear = 2026).getOrThrow())
    }

    @Test fun parseYearsRefusesNonsense() {
        fun msg(fab: String, mod: String) = Vehicles.parseYears(fab, mod, thisYear = 2026).exceptionOrNull()?.message.orEmpty()
        assertTrue(msg("12", "") .contains("entre 1950"))
        assertTrue(msg("dois mil", "").contains("quatro dígitos"))
        assertTrue(msg("", "2028").contains("entre 1950 e 2027"))
        assertTrue(msg("2013", "2012").contains("mesmo da fabricação ou o seguinte"))
        assertTrue(msg("2010", "2013").contains("mesmo da fabricação ou o seguinte"))
    }

    @Test fun yearsGoToThePanelWithoutThePlate() {
        assertNull(DeviceStatus.vehicleJson(null, null))
        val o = DeviceStatus.vehicleJson(2012, 2013)!!
        assertEquals(2012, o.getInt("manufactureYear"))
        assertEquals(2013, o.getInt("modelYear"))
        assertEquals(setOf("manufactureYear", "modelYear"), o.keys().asSequence().toSet())
    }
}
