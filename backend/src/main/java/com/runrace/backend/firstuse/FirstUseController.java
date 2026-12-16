package com.runrace.backend.firstuse;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.common.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/activity/first-use")
class FirstUseController {
  private static final int MAX_BYTES = 2048;
  private static final int MAX_EVENTS = 16;
  private final FirstUseIngestion ingestion;
  private final ObjectMapper mapper;
  private final FirstUseTime time;

  FirstUseController(FirstUseIngestion ingestion, ObjectMapper mapper, FirstUseTime time) {
    this.ingestion = ingestion;
    this.mapper = mapper;
    this.time = time;
  }

  record Consent(Boolean granted) {}

  @GetMapping("/consent")
  ResponseEntity<Consent> consent(AuthPrincipal principal) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Consent(ingestion.consent(principal)));
  }

  @PutMapping(value = "/consent", consumes = MediaType.APPLICATION_JSON_VALUE)
  ResponseEntity<Void> changeConsent(AuthPrincipal principal, HttpServletRequest request) throws IOException {
    JsonNode json = body(request);
    if (!json.isObject() || !json.path("granted").isBoolean()) throw invalid();
    boolean onboarding = json.path("onboarding").isBoolean()
        && json.path("onboarding").booleanValue();
    if (onboarding ? json.size() != 3 || !json.path("startedAt").isIntegralNumber()
        || !json.path("startedAt").canConvertToLong() : json.size() != 1) throw invalid();
    boolean granted = json.path("granted").booleanValue();
    Instant now = time.now();
    Instant startedAt = onboarding ? Instant.ofEpochMilli(json.path("startedAt").longValue()) : null;
    if ((granted && privacySignal(request)) || !ingestion.changeConsent(principal, granted, startedAt, now)) {
      throw ApiException.forbidden("first_use_unavailable");
    }
    return ResponseEntity.noContent().build();
  }

  @PostMapping(value = "/events", consumes = MediaType.APPLICATION_JSON_VALUE)
  ResponseEntity<Void> events(AuthPrincipal principal, HttpServletRequest request) throws IOException {
    JsonNode json = body(request);
    if (!privacySignal(request)) ingestion.ingest(principal, parseEvents(json), time.now());
    return ResponseEntity.noContent().build();
  }

  private static boolean privacySignal(HttpServletRequest request) {
    return "1".equals(request.getHeader("Sec-GPC")) || "1".equals(request.getHeader("DNT"));
  }

  private JsonNode body(HttpServletRequest request) throws IOException {
    if (request.getContentLengthLong() > MAX_BYTES) throw tooLarge();
    byte[] bytes = request.getInputStream().readNBytes(MAX_BYTES + 1);
    if (bytes.length > MAX_BYTES) throw tooLarge();
    try {
      return mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(bytes);
    } catch (RuntimeException e) {
      throw invalid();
    }
  }

  static List<FirstUseEvent> parseEvents(JsonNode json) {
    JsonNode events = json.path("events");
    if (!json.isObject() || json.size() != 1 || !events.isArray() || events.isEmpty() || events.size() > MAX_EVENTS) {
      throw invalid();
    }
    var parsed = new ArrayList<FirstUseEvent>(events.size());
    for (JsonNode event : events) {
      if (!event.isObject() || event.size() != 3 || !event.path("id").isTextual()
          || !event.path("kind").isTextual() || !event.path("at").isIntegralNumber()
          || !event.path("at").canConvertToLong()) throw invalid();
      String id = event.path("id").stringValue();
      long at = event.path("at").longValue();
      // Require a random v4 event ID and a strictly bounded, coarse Unix second.
      if (id.length() != 36 || at <= 0 || at > 32_503_680_000L || at % FirstUseIngestion.BUCKET_SECONDS != 0) {
        throw invalid();
      }
      try {
        UUID uuid = UUID.fromString(id);
        if (uuid.version() != 4 || uuid.variant() != 2 || !uuid.toString().equals(id)) throw invalid();
        parsed.add(new FirstUseEvent(uuid, FirstUseEvent.Kind.valueOf(event.path("kind").stringValue()),
            Instant.ofEpochSecond(at)));
      } catch (IllegalArgumentException e) {
        throw invalid();
      }
    }
    return List.copyOf(parsed);
  }

  private static ApiException invalid() {
    return ApiException.badRequest("first_use_invalid_input");
  }

  private static ApiException tooLarge() {
    return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "first_use_payload_too_large");
  }
}
