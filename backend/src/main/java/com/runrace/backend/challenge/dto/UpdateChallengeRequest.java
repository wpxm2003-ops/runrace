package com.runrace.backend.challenge.dto;

import java.math.BigDecimal;

public record UpdateChallengeRequest(
    String title,
    BigDecimal goalKm,
    int maxMembers,
    String startAt,
    String endAt,
    String stake,
    /** 페이서 봇 페이스(초/km). null이면 그대로 두고, 0이면 뗀다. */
    Integer pacerPaceSec) {}
