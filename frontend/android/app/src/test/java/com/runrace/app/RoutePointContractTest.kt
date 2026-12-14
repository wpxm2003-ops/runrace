package com.runrace.app

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

class RoutePointContractTest {
    @Test
    fun matchesSharedCoordinateAndTimeCases() {
        val fixtureFile = checkNotNull(System.getProperty("runrace.routeFixture"))
        File(fixtureFile).readLines().drop(1).forEach { fixture ->
            val (lat, lng, time, coordinatesValid, timeValid) = fixture.split('\t')
            assertEquals(fixture, coordinatesValid.toBoolean(), validRouteCoordinates(lat.toDouble(), lng.toDouble()))
            assertEquals(fixture, timeValid.toBoolean(), validRouteTime(time.toDouble()))
        }
    }
}
