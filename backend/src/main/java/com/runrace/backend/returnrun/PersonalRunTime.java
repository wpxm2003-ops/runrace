package com.runrace.backend.returnrun;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.springframework.stereotype.Component;

@Component
public class PersonalRunTime {
  public OffsetDateTime now() {
    return OffsetDateTime.now(ZoneOffset.UTC);
  }
}
