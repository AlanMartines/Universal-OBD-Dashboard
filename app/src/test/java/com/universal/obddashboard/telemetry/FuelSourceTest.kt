package com.universal.obddashboard.telemetry

import com.universal.obddashboard.telemetry.FuelSource.SOURCE_CAN
import com.universal.obddashboard.telemetry.FuelSource.SOURCE_MAP
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FuelSourceTest {

    private val k = FuelSource.CAN_LPH_PER_STEP

    @Test fun mapInsideTheCanStepKeepsItsResolution() {
        // b4 = 5 (3,30 L/h): o MAP 3,1 cabe no degrau [2,97; 3,63]
        val p = FuelSource.pick(5 * k, 3.1, 2500.0)!!
        assertEquals(3.1, p.lph, 1e-12)
        assertEquals(SOURCE_CAN, p.source)
    }

    @Test fun mapOutsideTheStepIsClampedToTheInjectionLevel() {
        assertEquals(5.5 * k, FuelSource.pick(5 * k, 4.2, 2500.0)!!.lph, 1e-12)   // MAP alto demais
        assertEquals(4.5 * k, FuelSource.pick(5 * k, 2.0, 2500.0)!!.lph, 1e-12)   // MAP baixo demais
        // Lenta: b4 = 2 fixo; o MAP fica entre 0,99 e 1,65
        assertEquals(0.99, FuelSource.pick(2 * k, 0.8, 850.0)!!.lph, 1e-12)
    }

    @Test fun canAloneWhenThereIsNoMap() {
        val p = FuelSource.pick(7 * k, null, 3000.0)!!
        assertEquals(7 * k, p.lph, 1e-12)
        assertEquals(SOURCE_CAN, p.source)
    }

    @Test fun zeroWithTheEngineTurningIsFuelCut() {
        val p = FuelSource.pick(0.0, 1.8, 2200.0)!!
        assertEquals(0.0, p.lph, 0.0)
        assertEquals(SOURCE_CAN, p.source)
    }

    @Test fun zeroWithLowOrUnknownRpmIsTheEngineStopping() {
        assertEquals(FuelSource.Pick(0.4, SOURCE_MAP), FuelSource.pick(0.0, 0.4, 500.0))
        assertEquals(FuelSource.Pick(0.4, SOURCE_MAP), FuelSource.pick(0.0, 0.4, null))
        assertEquals(FuelSource.Pick(0.0, SOURCE_CAN), FuelSource.pick(0.0, null, null))
        // Exatamente no limite ainda não é corte
        assertEquals(SOURCE_MAP, FuelSource.pick(0.0, 0.4, FuelSource.CUT_MIN_RPM)!!.source)
    }

    @Test fun withoutCanTheMapIsTheSource() {
        assertEquals(FuelSource.Pick(5.2, SOURCE_MAP), FuelSource.pick(null, 5.2, 3000.0))
        assertNull(FuelSource.pick(null, null, 3000.0))
        // Valores inválidos contam como ausentes
        assertEquals(FuelSource.Pick(5.2, SOURCE_MAP), FuelSource.pick(Double.NaN, 5.2, 3000.0))
        assertEquals(FuelSource.Pick(3 * k, SOURCE_CAN), FuelSource.pick(3 * k, Double.NaN, 3000.0))
    }

    @Test fun stepRoundsTheMultipliedValueBack() {
        assertEquals(2, FuelSource.step(1.32))
        assertEquals(2, FuelSource.step(1.3200000000000003))
        assertEquals(0.0, FuelSource.stepRange(0).start, 0.0)
        assertEquals(0.33, FuelSource.stepRange(1).start, 1e-12)
    }
}
