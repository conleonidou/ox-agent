package com.personalagent.core.database

import androidx.room.TypeConverter
import java.time.Instant
import java.time.format.DateTimeFormatterBuilder
import org.json.JSONObject

class StorageConverters {
    @TypeConverter
    fun encodeInstant(value: Instant?): String? =
        value?.let {
            require(
                it >= Instant.parse("0001-01-01T00:00:00Z") &&
                    it < Instant.parse("+10000-01-01T00:00:00Z")
            )
            formatter.format(it)
        }

    @TypeConverter fun decodeInstant(value: String?): Instant? = value?.let(Instant::parse)

    private companion object {
        val formatter = DateTimeFormatterBuilder().appendInstant(9).toFormatter()
    }
}

object NormalizedPayloadCodec {
    fun encode(value: Map<String, String>): String =
        JSONObject()
            .apply { value.toSortedMap().forEach { (key, item) -> put(key, item) } }
            .toString()

    fun decode(value: String): Map<String, String> {
        val json = JSONObject(value)
        return json
            .keys()
            .asSequence()
            .associateWith { key ->
                val item = json.get(key)
                require(item is String) { "Normalized values must be strings" }
                item
            }
            .toMap()
    }
}
