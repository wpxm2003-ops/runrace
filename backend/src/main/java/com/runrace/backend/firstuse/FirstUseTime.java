package com.runrace.backend.firstuse;

import java.time.Instant;
import org.springframework.stereotype.Component;

@Component
public class FirstUseTime {
  public Instant now() {
    return Instant.now();
  }
}
