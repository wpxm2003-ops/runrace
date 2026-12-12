package com.runrace.backend.challenge.dto;

import java.util.List;

/** Public workout page. The cursor identifies a position in the race, never a shareable workout ID. */
public record ChallengeWorkoutPage(List<ChallengeWorkoutListItem> items, String nextCursor) {}
