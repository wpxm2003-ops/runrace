package com.runrace.backend.returnrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;

import com.google.firebase.messaging.Message;
import com.runrace.backend.BackendApplication;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.auth.JwtService;
import com.runrace.backend.auth.service.UserProvisioningService;
import com.runrace.backend.firstuse.FirstUseTime;
import com.runrace.backend.push.service.PushGateway;
import com.runrace.backend.upload.ImageUploadService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.nio.file.Files;
import java.sql.DriverManager;
import java.time.OffsetDateTime;
import java.time.Instant;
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
  private static final UUID HISTORY = UUID.fromString("b909edc3-d72b-485b-a59c-371f12759291");
  private static final UUID IMPORTER = UUID.fromString("444345f5-85d3-4cf9-9337-e57d2e95c2fa");

  @Test
  void runsInMobileBrowserAgainstSpringAndPostgres() throws Exception {
    runIsolatedBrowser("personal-running", true);
  }

  @Test
  void runsFirstUseInMobileBrowserAgainstSpringAndPostgres() throws Exception {
    runIsolatedBrowser("first-workout", false);
  }

  @Test
  @EnabledIfEnvironmentVariable(named = "NEXT_PUBLIC_FIRST_USE_ANALYTICS_ENABLED", matches = "1")
  void runsFirstUseMeasurementFromSignupToAdminInMobileBrowser() throws Exception {
    runIsolatedBrowser("first-use-integrated", false);
  }

  @Test
  void runsLocalRouteInsightsInMobileBrowser() throws Exception {
    runIsolatedBrowser("workout-insights", false);
  }

  @Test
  void runsExplorationAndGrowthInMobileBrowser() throws Exception {
    runIsolatedBrowser("workout-exploration", false);
  }

  @Test
  void runsDailyMissionInMobileBrowser() throws Exception {
    runIsolatedBrowser("daily-mission", false);
  }

  @Test
  void runsHomeMissionInMobileBrowser() throws Exception {
    runIsolatedBrowser("home-mission", false);
  }

  @Test
  void runsNsmCoachAndGuidedWorkoutInMobileBrowser() throws Exception {
    runIsolatedBrowser("nsm-workout", false);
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
    boolean measure = suite.equals("first-use-integrated");
    try (var app = new SpringApplicationBuilder(BackendApplication.class, BrowserFixtures.class).run(
        "--server.port=0", "--server.address=127.0.0.1",
        "--spring.datasource.url=" + dbUrl,
        "--spring.datasource.username=" + username,
        "--spring.datasource.password=" + password,
        "--runrace.auth.jwt.secret=synthetic-browser-only-secret-never-used-in-production",
        "--runrace.admin.firebase-uids=" + (verifyReturnRun || measure ? "browser-runner" : ""),
        "--RUNRACE_FIRST_USE_COLLECTION_FROM=" + (measure ? "2026-01-01T00:00:00Z" : ""),
        "--runrace.auth.firebase.enabled=false", "--runrace.personal-running.reminder-cron=-",
        "--app.aws.access-key=isolated-fixture-key", "--app.aws.secret-key=isolated-fixture-secret",
        "--spring.main.banner-mode=off")) {
      var jdbc = app.getBean(JdbcTemplate.class);
      insertRunner(jdbc, RUNNER, "browser-runner", "Asia/Kolkata", true);
      insertRunner(jdbc, OTHER, "browser-other", "Asia/Seoul", false);
      if (measure) jdbc.update("update users set created_at = now() - interval '20 days' where id = ?", OTHER);
      if (suite.equals("workout-exploration")) {
        seedExploration(jdbc);
        insertRunner(jdbc, IMPORTER, "browser-importer", "Asia/Seoul", false);
      }
      jdbc.execute("""
          create table fixture_workout_clock (current_time_value timestamptz not null);
          insert into fixture_workout_clock values ('2026-10-26T12:00:00Z');
          create function fixture_set_workout_save_time() returns trigger language plpgsql as $$
          begin
            select current_time_value into new.created_at from fixture_workout_clock;
            return new;
          end;
          $$;
          create trigger fixture_set_workout_save_time before insert on workout_session
          for each row when (new.workout_type = 'GPS' or (%s and new.workout_type = 'INDOOR'))
          execute function fixture_set_workout_save_time();
          """.formatted(suite.equals("daily-mission")));
      if (measure) {
        jdbc.execute("""
            create function fixture_set_visit_time() returns trigger language plpgsql as $$
            begin
              select current_time_value into new.created_at from fixture_workout_clock;
              select (new.created_at at time zone time_zone)::date into new.local_date from users where id = new.user_id;
              return new;
            end;
            $$;
            create trigger fixture_set_visit_time before insert on user_daily_active
            for each row execute function fixture_set_visit_time();
            """);
      }
      jdbc.update("""
          insert into device_token (user_id, platform, fcm_token) values (?, 'web-test', 'isolated-fcm-token')
          """, RUNNER);
      var jwt = app.getBean(JwtService.class);
      int port = ((WebServerApplicationContext) app).getWebServer().getPort();
      if (verifyReturnRun) {
        verifyAdminAccess(jdbc, jwt, port);
      }
      Path log = Path.of("target/" + suite + "-browser.tap").toAbsolutePath();
      var node = new ProcessBuilder("node", "--test", "tests/browser/" + suite + ".mjs")
          .directory(Path.of("..", "frontend").toFile()).redirectErrorStream(true).redirectOutput(log.toFile());
      node.environment().put("RUNRACE_BROWSER_API", "http://127.0.0.1:" + port);
      node.environment().put("RUNRACE_BROWSER_JWT", jwt.issue(new AuthPrincipal(RUNNER, "browser-runner")));
      node.environment().put("RUNRACE_BROWSER_OTHER_JWT", jwt.issue(new AuthPrincipal(OTHER, "browser-other")));
      node.environment().put("RUNRACE_EXPLORATION_JWT", jwt.issue(new AuthPrincipal(HISTORY, "browser-history")));
      node.environment().put("RUNRACE_IMPORT_JWT", jwt.issue(new AuthPrincipal(IMPORTER, "browser-importer")));
      var browser = node.start();
      try {
        assertTrue(browser.waitFor(5, TimeUnit.MINUTES), "Mobile browser did not finish");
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
        if (suite.equals("workout-exploration")) {
          assertEquals(0L, jdbc.queryForObject("""
              select count(*) from workout_session where user_id = ? and imported_route_json is not null
              """, Long.class, IMPORTER));
        }
        if (suite.equals("nsm-workout")) {
          assertEquals(1L, jdbc.queryForObject(
              "select count(*) from workout_session where user_id = ?", Long.class, RUNNER));
          assertEquals(1L, jdbc.queryForObject("""
              select count(*) from nsm_session_log
              where user_id = ? and completed and reps_done = 6 and reps_planned = 6
              """, Long.class, RUNNER));
        }
      } finally {
        if (browser.isAlive()) browser.destroyForcibly();
      }
    }
  }

  private static void verifyAdminAccess(JdbcTemplate jdbc, JwtService jwt, int port) throws Exception {
    jdbc.update("update users set display_name = ? where id = ?", "노광고", OTHER);
    String allowed = jwt.issue(new AuthPrincipal(RUNNER, "browser-runner"));
    String namesake = jwt.issue(new AuthPrincipal(OTHER, "browser-other"));
    try (var client = HttpClient.newHttpClient()) {
      for (String endpoint : List.of("access", "dashboard", "retention", "acquisition", "invites")) {
        var uri = URI.create("http://127.0.0.1:" + port + "/api/admin/" + endpoint);
        assertEquals(endpoint.equals("access") ? 204 : 200, adminStatus(client, uri, allowed), endpoint);
        assertEquals(403, adminStatus(client, uri, namesake), endpoint);
        assertEquals(401, adminStatus(client, uri, null), endpoint);
      }
    }
  }

  private static int adminStatus(HttpClient client, URI uri, String token) throws Exception {
    var request = HttpRequest.newBuilder(uri);
    if (token != null) request.header("Authorization", "Bearer " + token);
    return client.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
  }

  private static void seedExploration(JdbcTemplate jdbc) {
    insertRunner(jdbc, HISTORY, "browser-history", "Asia/Seoul", false);
    jdbc.update("""
        insert into workout_session(user_id, started_at, started_at_local, ended_at, created_at,
          duration_sec, distance_m, calories, path_json, workout_type, external_source, imported_at)
        select ?, started, started at time zone 'Asia/Seoul', started + interval '15 minutes', started + interval '16 minutes',
          900, 2500, 70,
          jsonb_build_array(jsonb_build_object('lat', lane + 0.0002, 'lng', -137.2225, 't', 0),
            jsonb_build_object('lat', lane + 0.0008, 'lng', -137.2225, 't', 10000))
            || case when n = 132 then jsonb_build_array(
              jsonb_build_object('lat', lane + 0.0016, 'lng', -137.2225, 't', 20000)) else '[]'::jsonb end,
          case when n = 0 then 'IMPORTED' else 'GPS' end,
          case when n = 0 then 'HEALTH_CONNECT' end, case when n = 0 then started end
        from generate_series(0, 132) n
        cross join lateral (select '2020-01-01T03:00:00Z'::timestamptz + n * interval '1 day' as started,
          case when n < 2 then 0.435 when n = 132 then 0.725 else 0.125 end lane) fixture
        """, HISTORY);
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
    @Bean @Primary FirstUseTime firstUseTime(TestTime time) {
      return new FirstUseTime() {
        @Override public Instant now() { return time.now().toInstant(); }
      };
    }
    @Bean @Primary CapturePush capturePush() { return new CapturePush(); }
    @Bean @Primary ImageUploadService noExternalUploads() {
      var service = mock(ImageUploadService.class);
      String proof = "https://fixture.invalid/treadmill.png";
      when(service.store(any())).thenReturn(proof);
      when(service.isStoredUrl(proof)).thenReturn(true);
      return service;
    }

    @Bean
    TestControls testControls(TestTime time, CapturePush push, PersonalRunReminder reminder, JdbcTemplate jdbc,
                              JwtService jwt, UserProvisioningService provisioning) {
      return new TestControls(time, push, reminder, jdbc, jwt, provisioning);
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
  record TestControls(TestTime time, CapturePush push, PersonalRunReminder reminder, JdbcTemplate jdbc,
                      JwtService jwt, UserProvisioningService provisioning) {
    @PostMapping("/__runrace-test/time")
    void setTime(@RequestBody Map<String, String> body) {
      OffsetDateTime instant = OffsetDateTime.parse(body.get("now"));
      jdbc.update("update fixture_workout_clock set current_time_value = ?", instant);
      time.current = instant;
    }

    @PostMapping("/__runrace-test/first-use-signup")
    Map<String, String> signup(@RequestBody Map<String, String> body) {
      String uid = body.get("uid");
      if (uid == null || !uid.startsWith("first-use-fixture-")) throw new IllegalArgumentException("fixture UID");
      var user = provisioning.upsert(new UserProvisioningService.LoginIdentity(
          uid, null, "Synthetic first use runner", "kakao", false, Instant.now(), false), "ko");
      return Map.of("token", jwt.issue(new AuthPrincipal(user.getId(), uid)));
    }

    @GetMapping("/__runrace-test/first-use-audit")
    Map<String, Object> firstUseAudit() {
      return Map.of(
          "starts", jdbc.queryForObject("""
              select count(*) from user_activity_history h join users u on u.id = h.actor_user_id
              where u.firebase_uid = 'first-use-fixture-runner' and h.action_type = 'WORKOUT_STARTED'
              """, Integer.class),
          "workouts", jdbc.queryForList("""
              select distance_m, duration_sec, workout_type from workout_session w join users u on u.id = w.user_id
              where u.firebase_uid = 'first-use-fixture-runner' order by w.id
              """),
          "events", jdbc.queryForList("""
              select kind, count(*) as selections from first_use_event e join users u on u.id = e.user_id
              where u.firebase_uid = 'first-use-fixture-runner' group by kind
              """),
          "visits", jdbc.queryForList("""
              select distinct local_date from user_daily_active a join users u on u.id = a.user_id
              where u.firebase_uid = 'first-use-fixture-runner' order by local_date
              """));
    }

    @PostMapping("/__runrace-test/first-use-backdate")
    void backdateFirstUse() {
      UUID user = jdbc.queryForObject("select id from users where firebase_uid = 'first-use-fixture-runner'", UUID.class);
      jdbc.update("update users set created_at = created_at - interval '2 days' where id = ?", user);
      jdbc.update("""
          update workout_session set started_at = started_at - interval '2 days',
            started_at_local = started_at_local - interval '2 days', ended_at = ended_at - interval '2 days',
            created_at = created_at - interval '2 days' where user_id = ?
          """, user);
      jdbc.update("update first_use_event set occurred_at = occurred_at - interval '2 days' where user_id = ?", user);
      jdbc.update("update first_use_consent set changed_at = changed_at - interval '2 days' where user_id = ?", user);
      jdbc.update("update user_activity_history set occurred_at = occurred_at - interval '2 days' where actor_user_id = ?", user);
      jdbc.update("""
          update user_daily_active set created_at = created_at - interval '2 days', local_date = local_date - 2
          where user_id = ?
          """, user);
      jdbc.update("""
          update personal_run_plan set scheduled_at = scheduled_at - interval '2 days', local_date = local_date - 2
          where user_id = ?
          """, user);
    }

    @PostMapping("/__runrace-test/mission-seed")
    Map<String, Long> seedMission(@RequestBody Map<String, String> body) {
      UUID user = "other".equals(body.get("member")) ? OTHER : RUNNER;
      OffsetDateTime at = OffsetDateTime.parse(body.get("startedAt"));
      OffsetDateTime created = at.plusSeconds(60);
      int meters = Integer.parseInt(body.get("distance"));
      Long id = jdbc.queryForObject("""
          insert into workout_session (user_id, started_at, started_at_local, ended_at, created_at,
              duration_sec, distance_m, calories, path_json)
          values (?, ?, ?, ?, ?, 60, ?, 0, '[]') returning id
          """, Long.class, user, at, at.toLocalDateTime(), created, created, meters);
      return Map.of("id", id);
    }

    @PostMapping("/__runrace-test/tick")
    void tick() { reminder.tick(); }

    @GetMapping("/__runrace-test/pushes")
    List<Object> pushes() { return push.snapshot(); }
  }
}
