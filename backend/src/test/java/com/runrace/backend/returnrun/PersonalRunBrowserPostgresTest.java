package com.runrace.backend.returnrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import com.google.firebase.messaging.Message;
import com.runrace.backend.BackendApplication;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.auth.JwtService;
import com.runrace.backend.push.service.PushGateway;
import com.runrace.backend.upload.ImageUploadService;
import java.nio.file.Path;
import java.nio.file.Files;
import java.sql.DriverManager;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Runs the production export and API together. Only fixture auth, time, GPS and FCM are simulated. */
@EnabledIfEnvironmentVariable(named = "RUNRACE_BROWSER_DB_URL", matches = "jdbc:postgresql://(127\\.0\\.0\\.1|localhost):[0-9]+/.+")
class PersonalRunBrowserPostgresTest {
  private static final UUID RUNNER = UUID.fromString("3bddbae0-d529-48f4-86c9-54ff2941124d");
  private static final UUID OTHER = UUID.fromString("81247717-b1c2-4b68-9b06-bb9117aacc44");

  @Test
  void runsInMobileBrowserAgainstSpringAndPostgres() throws Exception {
    runIsolatedBrowser("personal-running", true);
  }

  @Test
  void runsLocalRouteInsightsInMobileBrowser() throws Exception {
    runIsolatedBrowser("workout-insights", false);
  }

  private void runIsolatedBrowser(String suite, boolean verifyReturnRun) throws Exception {
    String adminUrl = System.getenv("RUNRACE_BROWSER_DB_URL");
    String username = System.getenv("RUNRACE_IT_DB_USER");
    String password = System.getenv("RUNRACE_IT_DB_PASSWORD");
    String database = "runrace_browser_" + UUID.randomUUID().toString().replace("-", "");
    try (var connection = DriverManager.getConnection(adminUrl, username, password);
         var ddl = connection.createStatement()) {
      ddl.execute("create database " + database);
      try {
        runBrowser(adminUrl.replaceFirst("/[^/?]+(\\?|$)", "/" + database + "$1"), username, password, suite, verifyReturnRun);
      } finally {
        ddl.execute("drop database " + database + " with (force)");
      }
    }
  }

  private void runBrowser(String dbUrl, String username, String password, String suite, boolean verifyReturnRun) throws Exception {
    try (var app = new SpringApplicationBuilder(BackendApplication.class, BrowserFixtures.class).run(
        "--server.port=0", "--server.address=127.0.0.1",
        "--spring.datasource.url=" + dbUrl,
        "--spring.datasource.username=" + username,
        "--spring.datasource.password=" + password,
        "--runrace.auth.jwt.secret=synthetic-browser-only-secret-never-used-in-production",
        "--runrace.auth.firebase.enabled=false", "--runrace.personal-running.reminder-cron=-",
        "--app.aws.access-key=isolated-fixture-key", "--app.aws.secret-key=isolated-fixture-secret",
        "--spring.main.banner-mode=off")) {
      var jdbc = app.getBean(JdbcTemplate.class);
      insertRunner(jdbc, RUNNER, "browser-runner", "Asia/Kolkata", true);
      insertRunner(jdbc, OTHER, "browser-other", "Asia/Seoul", false);
      jdbc.update("""
          insert into device_token (user_id, platform, fcm_token) values (?, 'web-test', 'isolated-fcm-token')
          """, RUNNER);
      var jwt = app.getBean(JwtService.class);
      int port = ((WebServerApplicationContext) app).getWebServer().getPort();
      Path log = Path.of("target/" + suite + "-browser.tap").toAbsolutePath();
      var node = new ProcessBuilder("node", "--test", "tests/browser/" + suite + ".mjs")
          .directory(Path.of("..", "frontend").toFile()).redirectErrorStream(true).redirectOutput(log.toFile());
      node.environment().put("RUNRACE_BROWSER_API", "http://127.0.0.1:" + port);
      node.environment().put("RUNRACE_BROWSER_JWT", jwt.issue(new AuthPrincipal(RUNNER, "browser-runner")));
      node.environment().put("RUNRACE_BROWSER_OTHER_JWT", jwt.issue(new AuthPrincipal(OTHER, "browser-other")));
      var browser = node.start();
      try {
        assertTrue(browser.waitFor(4, TimeUnit.MINUTES), "Mobile browser did not finish");
        assertEquals(0, browser.exitValue(), () -> {
          try {
            return Files.readString(log) + "\nPlanner rows: " + jdbc.queryForList(
                "select scheduled_at, reminder_requested, claimed_at, cancelled from personal_run_plan")
                + "\nPush errors: " + jdbc.queryForList("""
                    select source, message from error_log where source in ('personal_run_plan', 'push')
                    """);
          } catch (java.io.IOException e) {
            return e.toString();
          }
        });
        if (verifyReturnRun) {
          assertEquals(2L, jdbc.queryForObject("select count(*) from workout_session where user_id = ?", Long.class, RUNNER));
          assertEquals(1L, jdbc.queryForObject("""
            select count(*) from workout_session where user_id = ? and ghost_workout_id is not null
            """, Long.class, RUNNER));
          assertEquals(2L, jdbc.queryForObject("select count(*) from personal_run_badge_view where user_id = ?", Long.class, RUNNER));
        }
      } finally {
        if (browser.isAlive()) browser.destroyForcibly();
      }
    }
  }

  private static void insertRunner(JdbcTemplate jdbc, UUID id, String uid, String zone, boolean enabled) {
    jdbc.update("""
        insert into users (id, firebase_uid, display_name, lang_cd, time_zone,
          push_enabled, push_preference_initialized, row_version)
        values (?, ?, 'Browser Fixture Runner', 'en', ?, ?, true, 0)
        """, id, uid, zone, enabled);
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class BrowserFixtures {
    @Bean @Primary TestTime testTime() { return new TestTime(); }
    @Bean @Primary CapturePush capturePush() { return new CapturePush(); }
    @Bean @Primary ImageUploadService noExternalUploads() { return mock(ImageUploadService.class); }

    @Bean
    TestControls testControls(TestTime time, CapturePush push, PersonalRunReminder reminder) {
      return new TestControls(time, push, reminder);
    }
  }

  static class TestTime extends PersonalRunTime {
    private volatile OffsetDateTime current = OffsetDateTime.parse("2026-10-26T12:00:00Z");
    @Override public OffsetDateTime now() { return current; }
  }

  static class CapturePush extends PushGateway {
    private final List<Object> sent = new ArrayList<>();
    @Override public boolean available() { return true; }
    @Override public synchronized void send(Message message) {
      sent.add(Map.of("token", ReflectionTestUtils.getField(message, "token"),
          "data", ReflectionTestUtils.getField(message, "data")));
    }
    synchronized List<Object> snapshot() { return List.copyOf(sent); }
  }

  @RestController
  @TestComponent
  record TestControls(TestTime time, CapturePush push, PersonalRunReminder reminder) {
    @PostMapping("/__runrace-test/time")
    void setTime(@RequestBody Map<String, String> body) {
      time.current = OffsetDateTime.parse(body.get("now"));
    }

    @PostMapping("/__runrace-test/tick")
    void tick() { reminder.tick(); }

    @GetMapping("/__runrace-test/pushes")
    List<Object> pushes() { return push.snapshot(); }
  }
}
