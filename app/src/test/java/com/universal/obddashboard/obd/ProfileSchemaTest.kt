package com.universal.obddashboard.obd

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.StructureKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * O formato oficial do perfil (docs/perfil.schema.json) acompanha o modelo do ProfileParser: os mesmos campos em cada
 * bloco, os obrigatórios do Kotlin obrigatórios no schema, e a mesma trava do "carro só consulta" nos comandos.
 * A validação dos perfis contra o schema roda no teste do painel (server/web/test/perfis.test.js, com o Ajv).
 */
@OptIn(ExperimentalSerializationApi::class)
class ProfileSchemaTest {

    private val schema = Json.parseToJsonElement(File("../docs/perfil.schema.json").readText()).jsonObject
    private val defs = schema["\$defs"]!!.jsonObject

    /** Segue o "$ref" interno (#/$defs/...) e, num "anyOf" com null, o ramo que não é null. */
    private fun resolve(node: JsonObject): JsonObject {
        node["\$ref"]?.jsonPrimitive?.content?.let { return resolve(defs[it.removePrefix("#/\$defs/")]!!.jsonObject) }
        (node["anyOf"] as? JsonArray)?.let { ramos ->
            return resolve(ramos.map { it.jsonObject }.first { it["type"]?.jsonPrimitive?.content != "null" })
        }
        return node
    }

    private fun walk(desc: SerialDescriptor, raw: JsonObject, path: String) {
        val node = resolve(raw)
        when (desc.kind) {
            StructureKind.CLASS -> {
                val props = node["properties"]!!.jsonObject
                val names = (0 until desc.elementsCount).map { desc.getElementName(it) }
                assertEquals("$path: campos do schema", names.toSet(), props.keys - "\$schema")
                val required = (node["required"] as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty().toSet()
                val kotlinRequired = (0 until desc.elementsCount).filter { !desc.isElementOptional(it) }.map { desc.getElementName(it) }.toSet()
                assertEquals("$path: obrigatórios", kotlinRequired, required)
                for (i in 0 until desc.elementsCount) {
                    walk(desc.getElementDescriptor(i), props[desc.getElementName(i)]!!.jsonObject, "$path/${desc.getElementName(i)}")
                }
            }
            StructureKind.LIST -> walk(desc.getElementDescriptor(0), node["items"]!!.jsonObject, "$path[]")
            StructureKind.MAP -> walk(desc.getElementDescriptor(1), node["additionalProperties"]!!.jsonObject, "$path{}")
            else -> Unit
        }
    }

    @Test
    fun `schema tem os mesmos campos do VehicleProfile`() {
        walk(VehicleProfile.serializer().descriptor, schema, "")
    }

    @Test
    fun `comandos do schema seguem a trava do carro so consulta`() {
        val command = Regex(defs["command"]!!.jsonObject["pattern"]!!.jsonPrimitive.content)
        val init = Regex(defs["atCommand"]!!.jsonObject["pattern"]!!.jsonPrimitive.content)
        for (m in 0..0xFF) {
            val mode = "%02X".format(m)
            for (cmd in listOf(mode, "${mode}0C", "${mode}0C00")) {
                assertEquals(cmd, ObdReadOnly.isAllowed(cmd), command.matches(cmd))
            }
        }
        assertTrue(command.matches("ATRV") && command.matches("01 0c"))
        assertTrue(!command.matches("04") && !command.matches("0400") && !command.matches("010C1"))
        assertTrue(init.matches("ATZ") && init.matches("at sp5") && !init.matches("0100"))
        assertEquals(setOf("01", "02", "03", "07", "09", "0A"), ObdReadOnly.ALLOWED_MODES)
    }

    @Test
    fun `perfis embarcados declaram o schema e passam no ProfileParser`() {
        val perfis = File("src/main/assets/profiles").listFiles { f -> f.extension == "json" }.orEmpty()
        assertTrue(perfis.size >= 2)
        for (f in perfis) {
            val json = Json.parseToJsonElement(f.readText()).jsonObject
            val ref = (json["\$schema"] as? JsonPrimitive)?.content
            assertTrue("${f.name}: falta \"\$schema\"", ref != null && File(f.parentFile, ref).isFile)
            assertEquals(f.name, "${ProfileParser.parse(f.readText()).id}.json")
        }
    }
}
