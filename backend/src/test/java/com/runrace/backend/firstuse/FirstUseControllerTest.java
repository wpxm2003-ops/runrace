package com.runrace.backend.firstuse;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import com.runrace.backend.auth.AuthContext;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.auth.CurrentUserArgumentResolver;
import com.runrace.backend.common.ApiExceptionHandler;
import com.runrace.backend.observability.service.ErrorLogService;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.ObjectMapper;

class FirstUseControllerTest {
  private static final String EVENTS = "/api/activity/first-use/events";
  private static final String CONSENT = "/api/activity/first-use/consent";
  private static final String TAP = """
      {"id":"23da1127-ea02-4d50-8da1-29c6cce133eb","kind":"HOME_GPS_TAP","at":1797027700}
      """.strip();
  private final FirstUseIngestion ingestion = mock(FirstUseIngestion.class);
  private final AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "test-user");
  private final ObjectMapper mapper = new ObjectMapper();
  private final org.springframework.test.web.servlet.MockMvc mvc = MockMvcBuilders
      .standaloneSetup(new FirstUseController(ingestion, mapper, new FirstUseTime()))
      .setCustomArgumentResolvers(new CurrentUserArgumentResolver())
      .setControllerAdvice(new ApiExceptionHandler(mock(ErrorLogService.class))).build();

  @AfterEach
  void clear() {
    AuthContext.clear();
  }

  @Test
  void eventsRequireAuthAndRespectPrivacySignal() throws Exception {
    mvc.perform(post(EVENTS).contentType(MediaType.APPLICATION_JSON).content("{\"events\":[" + TAP + "]}"))
        .andExpect(status().isUnauthorized());
    AuthContext.set(principal);
    mvc.perform(post(EVENTS).header("Sec-GPC", "1").contentType(MediaType.APPLICATION_JSON)
        .content("{\"events\":[" + TAP + "]}")).andExpect(status().isNoContent());
    mvc.perform(put(CONSENT).header("DNT", "1").contentType(MediaType.APPLICATION_JSON)
        .content("{\"granted\":true}")).andExpect(status().isForbidden());
    verifyNoInteractions(ingestion);
  }

  @Test
  void rejectsFreeTextUnknownFieldsAndOversizeBodies() throws Exception {
    AuthContext.set(principal);
    for (String bad : new String[] {
        "", "{", "{\"events\":[]}", "{\"events\":[" + TAP + ",null]}",
        "{\"events\":[" + TAP.replace("HOME_GPS_TAP", "https://example.invalid/full-path") + "]}",
        "{\"events\":[" + TAP.replace("1797027700", "1797027701") + "]}",
        "{\"events\":[" + TAP.replace("\"kind\"", "\"url\":\"raw\",\"kind\"") + "]}",
        "{\"events\":[" + TAP + "]} true",
        "{\"events\":[" + (TAP + ",").repeat(16) + TAP + "]}",
    }) {
      mvc.perform(post(EVENTS).contentType(MediaType.APPLICATION_JSON).content(bad))
          .andExpect(status().isBadRequest());
    }
    mvc.perform(post(EVENTS).contentType(MediaType.APPLICATION_JSON).content(" ".repeat(2049)))
        .andExpect(status().isPayloadTooLarge());
    verifyNoInteractions(ingestion);
  }

  @Test
  void acceptsOnlyTheWhitelistedPayloadAndBindsItToAuthenticatedPrincipal() throws Exception {
    AuthContext.set(principal);
    String payload = "{\"events\":[" + TAP + "]}";
    mvc.perform(post(EVENTS).contentType(MediaType.APPLICATION_JSON).content(payload))
        .andExpect(status().isNoContent());
    verify(ingestion).ingest(eq(principal), eq(FirstUseController.parseEvents(mapper.readTree(payload))), any());
  }
}
