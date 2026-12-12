package com.runrace.backend.challenge.dto;

import com.runrace.backend.common.ApiException;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Base64;

/** Retains the database timestamp precision and breaks ties with the race link's ID. */
public record ChallengeWorkoutCursor(OffsetDateTime startedAt, long linkId) {
  public String encode(long challengeId) {
    String position = challengeId + "|" + startedAt + "|" + linkId;
    return Base64.getUrlEncoder().withoutPadding().encodeToString(position.getBytes(StandardCharsets.UTF_8));
  }

  public static ChallengeWorkoutCursor decode(long challengeId, String value) {
    if (value.length() <= 128) {
      try {
        String decoded = new String(Base64.getUrlDecoder().decode(value), StandardCharsets.UTF_8);
        String[] parts = decoded.split("\\|", -1);
        if (parts.length == 3 && Long.parseLong(parts[0]) == challengeId) {
          long linkId = Long.parseLong(parts[2]);
          OffsetDateTime startedAt = OffsetDateTime.parse(parts[1]);
          if (linkId > 0 && startedAt.getYear() >= 1 && startedAt.getYear() <= 9999) {
            return new ChallengeWorkoutCursor(startedAt, linkId);
          }
        }
      } catch (IllegalArgumentException | DateTimeParseException ignored) {
        // Malformed cursors have the same response as cursors issued for a different race.
      }
    }
    throw ApiException.badRequest("invalid_workout_cursor");
  }
}
