package com.runrace.backend.common;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ReleaseContractController {
  private final String sha = buildSha();

  @GetMapping(value = "/api/public/release-contract", produces = MediaType.TEXT_PLAIN_VALUE)
  public ResponseEntity<String> contract() {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore())
        .body("api " + sha + " 1 3 personal-running exploration private-imported-routes badge-receipts");
  }

  private static String buildSha() {
    try (var file = ReleaseContractController.class.getResourceAsStream("/runrace-build-sha.txt")) {
      return file == null ? "local" : new String(file.readAllBytes(), StandardCharsets.UTF_8).strip();
    } catch (IOException e) {
      throw new IllegalStateException("Could not read release commit", e);
    }
  }
}
