package com.universal.obddashboard.can

import com.universal.obddashboard.obd.ProfileException
import com.universal.obddashboard.obd.ProfileParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Valores dos exemplos são fictícios. */
class CanListenTest {
    private val uno = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText())
    private val decoder = CanDecoder(uno.canSignals)
    private fun decode(line: String) = Slcan.parse(line)?.let { decoder.decode(it) }.orEmpty()

    @Test fun parsesFirmwareLinesAndIgnoresStatus() {
        val f = Slcan.parse("t2A04038000DE")!!
        assertEquals(0x2A0, f.id)
        assertEquals(listOf(0x03, 0x80, 0x00, 0xDE), f.data.toList())
        assertEquals(0x18DAF110, Slcan.parse("T18DAF1102AABB")!!.id)
        assertNull(Slcan.parse("# stats quadros=10 perdidos=0 erros=0"))
        assertNull("tamanho não bate com os dados", Slcan.parse("t2A04038"))
        assertNull("RTR não traz dados", Slcan.parse("r2A00"))
    }

    @Test fun parsesBmp180Line() {
        val v = Slcan.parseAmbient("# bmp180 temp=24.3C pressao=1013.2hPa")!!
        assertEquals(24.3, v[Slcan.CABIN_TEMP]!!, 1e-9)
        assertEquals(1013.2, v[Slcan.CABIN_PRESSURE]!!, 1e-9)
        assertEquals(-0.5, Slcan.parseAmbient("# bmp180 temp=-0.5C pressao=921.0hPa")!![Slcan.CABIN_TEMP]!!, 1e-9)
        assertNull("fora da faixa do sensor", Slcan.parseAmbient("# bmp180 temp=24.3C pressao=0.0hPa"))
        assertNull(Slcan.parseAmbient("# bmp180 ausente"))
        assertNull("não é quadro", Slcan.parse("# bmp180 temp=24.3C pressao=1013.2hPa"))
    }

    @Test fun parsesLsm6ds3Line() {
        val v = Slcan.parseImu("# lsm6ds3 ax=0.012 ay=-0.034 az=0.998 gx=0.1 gy=-0.2 gz=0.0 pico=0.15")!!
        assertEquals(0.012, v[Slcan.IMU_AX]!!, 1e-9)
        assertEquals(-0.034, v[Slcan.IMU_AY]!!, 1e-9)
        assertEquals(0.998, v[Slcan.IMU_AZ]!!, 1e-9)
        assertEquals(-0.2, v[Slcan.IMU_GY]!!, 1e-9)
        assertEquals(0.15, v[Slcan.IMU_PEAK]!!, 1e-9)
        assertNull("fora da faixa do sensor", Slcan.parseImu("# lsm6ds3 ax=9.000 ay=0.000 az=1.000 gx=0.0 gy=0.0 gz=0.0 pico=0.00"))
        assertNull(Slcan.parseImu("# lsm6ds3 ausente"))
        assertNull(Slcan.parseImu("# lsm6ds3 ok em 0x6A (id 0x69)"))
        assertNull("não é quadro", Slcan.parse("# lsm6ds3 ax=0.012 ay=-0.034 az=0.998 gx=0.1 gy=-0.2 gz=0.0 pico=0.15"))
    }

    @Test fun parsesMagnetometerLine() {
        val v = Slcan.parseMag("# mag x=12.3 y=-4.5 z=30.1")!!
        assertEquals(12.3, v[Slcan.MAG_X]!!, 1e-9)
        assertEquals(-4.5, v[Slcan.MAG_Y]!!, 1e-9)
        assertEquals(30.1, v[Slcan.MAG_Z]!!, 1e-9)
        assertNull("leitura quebrada", Slcan.parseMag("# mag x=9000.0 y=0.0 z=0.0"))
        assertNull(Slcan.parseMag("# mag ok qmc5883l em 0x0D"))
        assertNull(Slcan.parseMag("# mag ausente"))
    }

    @Test fun unoProfileDecodesConfirmedSignals() {
        assertEquals(56.0, decode("t2A04038000DE")["can_speed"]!!, 1e-9)
        assertEquals(39.0, decode("t3808000000000027FF00")["fuel_level_pct"]!!, 1e-9)
        assertEquals(123456.0, decode("t60380001E24000000000")["odometer_km"]!!, 1e-9)
        assertEquals(625.0, decode("t643800000000000186A0")["trip_km"]!!, 1e-9)
        // Rotação, temperatura e tensão: confirmados com o ELM327 em 04/11/2026
        val engine = decode("t2818030180750A082504")
        // Rotação: só o b6 × 32 (+16, o centro do degrau); o b5 é outro sinal (04/12/2026)
        assertEquals(1200.0, engine["can_rpm"]!!, 1e-9)
        assertEquals("motor desligado fica em 0", 0.0, decode("t2818030180750A000004")["can_rpm"]!!, 1e-9)
        assertEquals(77.0, engine["can_coolant_temp"]!!, 1e-9)
        assertEquals(14.08, decode("t3E080058000000000000")["can_voltage"]!!, 1e-9)
        // Consumo da injeção (provável): b4 × 0,66 L/h
        assertEquals(6.6, engine["can_fuel_lph"]!!, 1e-9)
        assertTrue("quadro sem sinal mapeado", decode("t2C1800C83C0000000000").isEmpty())
        assertNull("acima de 100% é descartado", decode("t38080000000000C8FF00")["fuel_level_pct"])
        // A/C (0x281 b2 bit 6), luzes (0x380 b0 bit 3) e desembaçador (0x180 b2 bit 4): confirmados no mapeamento
        assertEquals(0.0, engine["can_ac"]!!, 1e-9)
        assertEquals(1.0, decode("t2818030140750A082504")["can_ac"]!!, 1e-9)
        assertEquals(1.0, decode("t3808080000000027FF00")["can_lights"]!!, 1e-9)
        assertEquals(1.0, decode("t18080000100000000000")["can_defog"]!!, 1e-9)
        // Aviso de reserva (0x380 b4 bit 1): quadro real de 28/11/2026 com o "FUEL" aceso e o mesmo com ele apagado
        assertEquals(0.0, decode("t380800004000000E0B00")["can_fuel_reserve"]!!, 1e-9)
        assertEquals(1.0, decode("t380800004000020E0B00")["can_fuel_reserve"]!!, 1e-9)
        // Luzes do óleo e da carga (0x380 b2 bit 3 e 0x3C0 b0 bit 6) e a luz da injeção (0x281 b2 bit 4):
        // quadros reais de 01/12/2026 com a chave ligada (acesas) e com o motor em marcha lenta (apagadas)
        assertEquals(1.0, decode("t380800004800004B0B00")["can_warn_a"]!!, 1e-9)
        assertEquals(0.0, decode("t380800004000004B0B00")["can_warn_a"]!!, 1e-9)
        // Luz do óleo (0x281 b1 bit 7) e pisca de sensor desligado (bit 6): teste do conector em 05/12/2026
        assertEquals(1.0, decode("t2818038180750A082504")["can_oil_light"]!!, 1e-9)
        assertEquals(0.0, decode("t2818038180750A082504")["can_oil_sensor_off"]!!, 1e-9)
        assertEquals(1.0, decode("t281803C180750A082504")["can_oil_sensor_off"]!!, 1e-9)
        assertEquals(0.0, decode("t2818030180750A082504")["can_oil_light"]!!, 1e-9)
        assertEquals(1.0, decode("t3C0440000000")["can_warn_b"]!!, 1e-9)
        assertEquals(0.0, decode("t3C0400000000")["can_warn_b"]!!, 1e-9)
        assertEquals(1.0, decode("t28180381908600000004")["can_engine_light"]!!, 1e-9)
        assertEquals(0.0, decode("t28180301808606882F04")["can_engine_light"]!!, 1e-9)
        // O painel manda o nível zerado nos últimos segundos antes de a ignição desligar
        assertNull("0% é descartado", decode("t38080000100000000B00")["fuel_level_pct"])
        // Sinais da escuta viram saídas do perfil: aparecem em Sensores e servem para alarmes
        assertEquals("can", uno.outputs.getValue("fuel_level_pct").lane)
        assertEquals("odometer_km", uno.profile.roles.odometer)
    }

    @Test fun tankAnchorsOnlyWhenStoppedAndChangedEnough() {
        val tank = TankAnchor(48.0)
        var t = 0L
        fun feed(pct: Double, speed: Double?, est: Double?): Double? { t += 1000; return tank.onReading(pct, speed, t, est) }
        assertNull("andando não ancora", (1..20).map { feed(39.0, 30.0, 10.0) }.last())
        val results = (1..12).map { feed(39.0, 0.0, 10.0) }
        assertEquals(18.72, results.filterNotNull().first(), 1e-9)
        val tank2 = TankAnchor(48.0)
        t = 0L
        assertTrue("diferença menor que 1 L mantém a estimativa", (1..12).map { t += 1000; tank2.onReading(39.0, 0.0, t, 18.5) }.all { it == null })
    }

    @Test fun lateGaugeAfterFuelUpDoesNotUndoTheFullTank() {
        // Como em 05/11: tanque cheio registrado (48 L) com o ponteiro ainda em 17%, subindo devagar.
        val tank = TankAnchor(48.0)
        var t = 1_000_000L
        val fuelUpAt = t
        // Cada etapa começa andando (zera a janela de leituras paradas), como no uso real.
        fun still(pct: Double, n: Int, est: Double): List<Double?> {
            t += 1000
            tank.onReading(pct, 30.0, t, est, fuelUpAt)
            return (1..n).map { t += 1000; tank.onReading(pct, 0.0, t, est, fuelUpAt) }
        }
        assertTrue("ponteiro atrasado não baixa o nível informado", still(17.0, 20, 48.0).all { it == null })
        assertTrue("subindo, ainda atrás: mantém", still(60.0, 20, 47.5).all { it == null })
        assertTrue("alcançou (dentro de 1 L): nada muda", still(98.0, 20, 47.2).all { it == null })
        // Depois de alcançar, volta a valer o painel, inclusive para baixo.
        // Dias depois, com o tanque gasto.
        t += 11 * 60_000L
        assertEquals(30.0 / 100 * 48, still(30.0, 20, 47.0).filterNotNull().first(), 1e-9)
    }

    @Test fun risingGaugeOnlyPullsTheEstimateUp() {
        // Sem abastecimento registrado: enquanto o ponteiro sobe, só serve para aumentar a estimativa.
        val tank = TankAnchor(48.0)
        var t = 0L
        fun still(pct: Double, n: Int, est: Double) = (1..n).map { t += 1000; tank.onReading(pct, 0.0, t, est) }
        still(17.0, 5, 8.0)
        assertEquals(40.0 / 100 * 48, still(40.0, 15, 8.0).filterNotNull().first(), 1e-9)
        assertTrue("subindo e abaixo da estimativa: ignora", still(41.0, 15, 30.0).all { it == null })
    }

    @Test fun badSignalDefinitionIsRefused() {
        val json = File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText()
            .replace("\"frame\": \"2A0\", \"start\": 0,", "\"frame\": \"2A0\", \"start\": 7,")
        val error = runCatching { ProfileParser.parse(json) }.exceptionOrNull()
        assertTrue(error.toString(), error is ProfileException)
    }

    @Test
    fun parsesTheBatteryLineFromTheEsp32() {
        val v = Slcan.parseBattery("# bateria v=12.63 min=12.41 repouso=12.58 menor=9.87")!!
        assertEquals(12.63, v[Slcan.ESP_BATT_V]!!, 1e-9)
        assertEquals(12.41, v[Slcan.ESP_BATT_MIN]!!, 1e-9)
        assertEquals(12.58, v[Slcan.ESP_BATT_REST]!!, 1e-9)
        assertEquals(9.87, v[Slcan.ESP_BATT_LOWEST]!!, 1e-9)
        assertNull(Slcan.parseBattery("# bateria v=0.10 min=0.10 repouso=0.10 menor=0.10"))
        assertNull(Slcan.parseBattery("# bateria ausente"))
    }

    @Test
    fun parsesTheCrankLineFromTheEsp32() {
        val v = Slcan.parseCrank("# partida menor=9.84 pico=8.90 duracao=1.15s recupera=2.40s antes=12.52")!!
        assertEquals(9.84, v[Slcan.ESP_CRANK_MIN]!!, 1e-9)
        assertEquals(8.90, v[Slcan.ESP_CRANK_PEAK]!!, 1e-9)
        assertEquals(1.15, v[Slcan.ESP_CRANK_S]!!, 1e-9)
        assertEquals(2.40, v[Slcan.ESP_CRANK_RECOVER_S]!!, 1e-9)
        assertEquals(12.52, v[Slcan.ESP_CRANK_BEFORE]!!, 1e-9)
        // Não pegou: recupera=-1
        assertEquals(-1.0, Slcan.parseCrank("# partida menor=10.1 pico=9.5 duracao=3.0s recupera=-1.0s antes=12.4")!![Slcan.ESP_CRANK_RECOVER_S]!!, 1e-9)
        assertNull(Slcan.parseCrank("# partida menor=0.5 pico=0.4 duracao=1.0s recupera=1.0s antes=0.6"))   // divisor solto
        assertNull(Slcan.parseCrank("# partida menor=9.8 pico=8.9 duracao=90s recupera=1.0s antes=12.5"))
        assertNull(Slcan.parseBattery("# partida menor=9.8 pico=8.9 duracao=1.0s recupera=1.0s antes=12.5"))
    }

    @Test fun parsesTheImu2DetailLine() {
        val v = Slcan.parseImu2("# imu2 n=42 temp=31.25 xmin=-0.123 xmax=0.456 ymin=-0.100 ymax=0.200 zmin=0.800 zmax=1.200 xsd=0.012 ysd=0.010 zsd=0.030")!!
        assertEquals(42.0, v[Slcan.IMU_N]!!, 0.0)
        assertEquals(31.25, v[Slcan.IMU_TEMP]!!, 1e-9)
        assertEquals(0.030, v[Slcan.IMU_ZSD]!!, 1e-9)
        assertNull("mínimo acima do máximo", Slcan.parseImu2("# imu2 n=42 temp=31.25 xmin=0.5 xmax=0.4 ymin=-0.1 ymax=0.2 zmin=0.8 zmax=1.2 xsd=0.01 ysd=0.01 zsd=0.03"))
        assertNull("temperatura impossível", Slcan.parseImu2("# imu2 n=42 temp=131.25 xmin=-0.1 xmax=0.4 ymin=-0.1 ymax=0.2 zmin=0.8 zmax=1.2 xsd=0.01 ysd=0.01 zsd=0.03"))
        assertNull(Slcan.parseImu("# imu2 n=42 temp=31.25 xmin=-0.123 xmax=0.456 ymin=-0.100 ymax=0.200 zmin=0.800 zmax=1.200 xsd=0.012 ysd=0.010 zsd=0.030"))
        // Giro com três casas (firmware 2.3) continua lido pela linha de sempre
        assertEquals(-0.012, Slcan.parseImu("# lsm6ds3 ax=0.012 ay=-0.034 az=0.998 gx=0.104 gy=-0.012 gz=0.000 pico=0.15")!![Slcan.IMU_GY]!!, 1e-9)
    }
}
