package com.runrace.backend.auth.dto;

public record PreferencesUpdateRequest(String langCd, String timeZone, String distanceUnit) {}
