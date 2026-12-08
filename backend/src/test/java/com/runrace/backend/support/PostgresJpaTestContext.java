package com.runrace.backend.support;

import com.runrace.backend.BackendApplication;
import com.runrace.backend.config.QueryDslConfig;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Function;
import javax.sql.DataSource;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.AutoConfigurationPackage;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.data.jpa.autoconfigure.DataJpaRepositoriesAutoConfiguration;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.hibernate.autoconfigure.HibernateJpaAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcTemplateAutoConfiguration;
import org.springframework.boot.transaction.autoconfigure.TransactionAutoConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 실제 PostgreSQL에서 JPQL·네이티브 SQL·잠금 절을 그대로 실행해 보기 위한 공용 컨텍스트.
 *
 * <p>{@code RUNRACE_IT_DB_URL} 서버에 임시 데이터베이스를 만들고, 운영과 같은 자동 구성
 * (DataSource → Flyway V1~최신 → Hibernate {@code ddl-auto=validate} → Spring Data JPA 리포지토리 전체)
 * 만 띄운다. 웹·스케줄러·Firebase·S3 빈은 만들지 않는다. 리포지토리를 모두 만들기 때문에 기동만으로도
 * 모든 엔티티 매핑이 스키마와 맞는지, 모든 {@code @Query}가 파싱되는지가 확인된다.
 *
 * <p>기동이 수 초 걸려 테스트 클래스끼리 한 인스턴스를 나눠 쓴다({@link #shared()}). 각 테스트는
 * 쓰는 테이블을 {@link #truncate}로 비우고 시작한다. JVM 종료 시 컨텍스트를 닫고 DB를 지운다.
 *
 * <pre>
 * RUNRACE_IT_DB_URL=jdbc:postgresql://127.0.0.1:5432/postgres
 * RUNRACE_IT_DB_USER=...  RUNRACE_IT_DB_PASSWORD=...
 * ./mvnw test -Dtest='*Postgres*' -Dsurefire.failIfNoSpecifiedTests=false
 * </pre>
 */
public final class PostgresJpaTestContext {

  private static PostgresJpaTestContext shared;

  private final String adminUrl;
  private final String user;
  private final String password;
  private final String dbName;
  private final ConfigurableApplicationContext context;

  /** JPA만 켜는 최소 구성. 엔티티·리포지토리 스캔 기준은 운영 애플리케이션 패키지 전체. */
  @Configuration(proxyBeanMethods = false)
  @AutoConfigurationPackage(basePackageClasses = BackendApplication.class)
  @ImportAutoConfiguration({
      DataSourceAutoConfiguration.class,
      JdbcTemplateAutoConfiguration.class,
      FlywayAutoConfiguration.class,
      HibernateJpaAutoConfiguration.class,
      DataJpaRepositoriesAutoConfiguration.class,
      TransactionAutoConfiguration.class,
  })
  @Import(QueryDslConfig.class)
  static class JpaOnly {}

  public static synchronized PostgresJpaTestContext shared() {
    if (shared == null) {
      shared = new PostgresJpaTestContext();
      Runtime.getRuntime().addShutdownHook(new Thread(shared::close, "postgres-it-cleanup"));
    }
    return shared;
  }

  private PostgresJpaTestContext() {
    adminUrl = System.getenv("RUNRACE_IT_DB_URL");
    user = System.getenv("RUNRACE_IT_DB_USER");
    password = System.getenv("RUNRACE_IT_DB_PASSWORD");
    dbName = "runrace_it_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    adminExecute("create database " + dbName);
    String url = adminUrl.replaceFirst("/[^/?]+(\\?|$)", "/" + dbName + "$1");
    try {
      // 명령줄 인자로 넘겨 application.yml의 운영 접속 정보보다 우선하게 한다.
      context = new SpringApplicationBuilder(JpaOnly.class)
          .web(WebApplicationType.NONE)
          .registerShutdownHook(false)
          .run(
              "--spring.main.banner-mode=off",
              "--spring.datasource.url=" + url,
              "--spring.datasource.username=" + user,
              "--spring.datasource.password=" + password,
              "--spring.datasource.hikari.maximum-pool-size=6",
              "--spring.datasource.hikari.minimum-idle=1",
              "--spring.flyway.enabled=true",
              "--spring.jpa.hibernate.ddl-auto=validate");
    } catch (RuntimeException e) {
      adminExecute("drop database if exists " + dbName + " with (force)");
      throw e;
    }
  }

  public <T> T bean(Class<T> type) {
    return context.getBean(type);
  }

  public JdbcTemplate jdbc() {
    return context.getBean(JdbcTemplate.class);
  }

  /** 운영 서비스의 {@code @Transactional} 경계를 흉내 낸다(직접 만든 서비스 인스턴스는 프록시가 아니다). */
  public <T> T inTx(Function<TransactionStatus, T> work) {
    return new TransactionTemplate(context.getBean(PlatformTransactionManager.class)).execute(work::apply);
  }

  public void inTxVoid(Consumer<TransactionStatus> work) {
    new TransactionTemplate(context.getBean(PlatformTransactionManager.class))
        .executeWithoutResult(work);
  }

  /**
   * 다른 커넥션에서 같은 행을 {@code for update nowait}로 잡아 본다 — 지금 누가 잠그고 있으면 true.
   * {@code for update}는 모든 행 잠금 모드와 충돌하므로 Hibernate가 어떤 잠금 절을 내든 잡힌다.
   */
  public boolean isRowLockedElsewhere(String table, Object id) {
    try (Connection c = bean(DataSource.class).getConnection();
        PreparedStatement ps =
            c.prepareStatement("select 1 from " + table + " where id = ? for update nowait")) {
      ps.setObject(1, id);
      ps.executeQuery().close();
      return false;
    } catch (SQLException e) {
      if ("55P03".equals(e.getSQLState())) return true; // lock_not_available
      throw new IllegalStateException(e);
    }
  }

  /**
   * 진행 중인 {@link #inTx} 바깥의 별도 커넥션에서 한 문장을 바로 커밋한다 — "그 사이 다른 요청이
   * 커밋했다"를 흉내 낸다. {@link #jdbc()}는 트랜잭션 안에서 부르면 그 트랜잭션에 합류하므로 못 쓴다.
   */
  public int updateElsewhere(String sql, Object... args) {
    try (Connection c = bean(DataSource.class).getConnection();
        PreparedStatement ps = c.prepareStatement(sql)) {
      c.setAutoCommit(true);
      for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
      return ps.executeUpdate();
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }

  /** 지정 테이블과 이를 참조하는 테이블까지 비운다(cascade). */
  public void truncate(String... tables) {
    jdbc().execute("truncate table " + String.join(", ", tables) + " restart identity cascade");
  }

  private synchronized void close() {
    try {
      context.close();
    } finally {
      adminExecute("drop database if exists " + dbName + " with (force)");
    }
  }

  private void adminExecute(String sql) {
    try (Connection c = DriverManager.getConnection(adminUrl, user, password);
        Statement s = c.createStatement()) {
      s.execute(sql);
    } catch (Exception e) {
      throw new IllegalStateException("관리 SQL 실패: " + sql, e);
    }
  }
}
