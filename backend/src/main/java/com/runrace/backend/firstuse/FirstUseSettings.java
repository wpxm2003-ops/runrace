package com.runrace.backend.firstuse;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
record FirstUseSettings(Instant collectionFrom, List<String> excludedUids) {
  @Autowired
  FirstUseSettings(
      @Value("${RUNRACE_FIRST_USE_COLLECTION_FROM:}") String collectionFrom,
      @Value("${runrace.admin.firebase-uids:}") String adminUids,
      @Value("${RUNRACE_FIRST_USE_EXCLUDED_FIREBASE_UIDS:}") String testUids) {
    this(collectionFrom.isBlank() ? null : Instant.parse(collectionFrom.trim()),
        Stream.concat(Arrays.stream(adminUids.split(",")), Arrays.stream(testUids.split(",")))
            .map(String::trim).filter(uid -> !uid.isEmpty()).distinct().toList());
  }

  boolean collectingAt(Instant now) {
    return collectionFrom != null && !collectionFrom.isAfter(now);
  }
}
