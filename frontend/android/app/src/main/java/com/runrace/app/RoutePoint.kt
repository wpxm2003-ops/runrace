package com.runrace.app

internal fun validRouteCoordinates(lat: Double, lng: Double): Boolean =
    lat.isFinite() && lng.isFinite() && lat in -90.0..90.0 && lng in -180.0..180.0

internal fun validRouteTime(milliseconds: Double): Boolean =
    milliseconds in 0.0..9_007_199_254_740_991.0 && milliseconds == kotlin.math.floor(milliseconds)
