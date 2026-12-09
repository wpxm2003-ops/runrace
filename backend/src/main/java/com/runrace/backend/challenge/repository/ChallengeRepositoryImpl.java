package com.runrace.backend.challenge.repository;

import com.querydsl.core.types.dsl.BooleanExpression;
import com.querydsl.core.types.dsl.CaseBuilder;
import com.querydsl.core.types.dsl.Expressions;
import com.querydsl.core.types.dsl.NumberExpression;
import com.querydsl.jpa.JPAExpressions;
import com.querydsl.jpa.impl.JPAQueryFactory;
import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.QChallenge;
import com.runrace.backend.challenge.domain.QChallengeMember;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.data.domain.SliceImpl;

@RequiredArgsConstructor
public class ChallengeRepositoryImpl implements ChallengeRepositoryCustom {

  private static final QChallenge challenge = QChallenge.challenge;
  private static final QChallengeMember member = QChallengeMember.challengeMember;

  private final JPAQueryFactory query;

  @Override
  public Optional<Challenge> findByIdWithDetails(Long id) {
    return Optional.ofNullable(
        query.selectFrom(challenge)
            .join(challenge.creator).fetchJoin()
            .leftJoin(challenge.winner).fetchJoin()
            .where(challenge.id.eq(id))
            .fetchOne());
  }

  @Override
  public long countActiveByCreator(UUID creatorId, OffsetDateTime now) {
    Long count = query.select(challenge.count())
        .from(challenge)
        .where(
            challenge.creator.id.eq(creatorId),
            challenge.isEnded.isFalse(),
            challenge.endAt.isNull().or(challenge.endAt.gt(now)))
        .fetchOne();
    return count == null ? 0L : count;
  }

  @Override
  public List<Long> findStartedNotEndedIds(OffsetDateTime now) {
    return query.select(challenge.id)
        .from(challenge)
        .where(challenge.isEnded.isFalse(), challenge.startAt.loe(now))
        .fetch();
  }

  @Override
  public boolean existsOpenPublicRace(OffsetDateTime now, String langCd) {
    Integer found = query.selectOne()
        .from(challenge)
        .where(
            challenge.crewId.isNull(), // 공개 레이스만(크루 내부 제외)
            challenge.langCd.eq(langCd),
            // 정원이 찬 레이스는 참가할 수 없다(joinRoom의 room_full) — 모집 중으로 치지 않는다.
            challenge.maxMembers.gt(memberCount()),
            challenge.isEnded.isFalse(),
            challenge.startAt.gt(now)) // 아직 시작 전 = 참가 가능
        .fetchFirst();
    return found != null;
  }

  @Override
  public Slice<Challenge> findPublicPage(
      String lang, String phase, OffsetDateTime now, Pageable pageable) {
    List<Challenge> rows = query.selectFrom(challenge)
        .join(challenge.creator).fetchJoin()
        .where(
            lang == null ? null : challenge.langCd.in(listedLanguages(lang)),
            phaseFilter(phase, now),
            notSoloEnded(now),
            // 크루 내부 레이스는 공개 목록에서 제외(크루 홈에서만 노출)
            challenge.crewId.isNull())
        .orderBy(orderBy(phase, now, false))
        .offset(pageable.getOffset())
        .limit(pageable.getPageSize() + 1L)
        .fetch();
    return toSlice(rows, pageable);
  }

  @Override
  public Slice<Challenge> findMinePage(
      UUID userId, String phase, OffsetDateTime now, Pageable pageable) {
    List<Challenge> rows = query.selectFrom(challenge)
        .join(challenge.creator).fetchJoin()
        .where(
            JPAExpressions.selectOne()
                .from(member)
                .where(member.challenge.eq(challenge), member.user.id.eq(userId))
                .exists(),
            phaseFilter(phase, now))
        .orderBy(orderBy(phase, now, false))
        .offset(pageable.getOffset())
        .limit(pageable.getPageSize() + 1L)
        .fetch();
    return toSlice(rows, pageable);
  }

  @Override
  public Slice<Challenge> findCrewPage(
      Long crewId, String phase, OffsetDateTime now, Pageable pageable) {
    List<Challenge> rows = query.selectFrom(challenge)
        .join(challenge.creator).fetchJoin()
        .where(challenge.crewId.eq(crewId), phaseFilter(phase, now))
        .orderBy(orderBy(phase, now, true))
        .offset(pageable.getOffset())
        .limit(pageable.getPageSize() + 1L)
        .fetch();
    return toSlice(rows, pageable);
  }

  private static Slice<Challenge> toSlice(List<Challenge> rows, Pageable pageable) {
    boolean hasNext = rows.size() > pageable.getPageSize();
    if (hasNext) {
      rows.remove(rows.size() - 1);
    }
    return new SliceImpl<>(rows, pageable, hasNext);
  }

  /** 종료됨 = isEnded 플래그 또는 endAt 경과. */
  private static BooleanExpression endedCond(OffsetDateTime now) {
    return challenge.isEnded.isTrue()
        .or(challenge.endAt.isNotNull().and(challenge.endAt.lt(now)));
  }

  /** phase 필터(null = 전체). */
  private static BooleanExpression phaseFilter(String phase, OffsetDateTime now) {
    if (phase == null) return null;
    return switch (phase) {
      case "active" -> challenge.isEnded.isFalse()
          .and(challenge.endAt.isNull().or(challenge.endAt.goe(now)));
      case "scheduled" -> challenge.isEnded.isFalse().and(challenge.startAt.gt(now));
      case "in_progress" -> challenge.isEnded.isFalse()
          .and(challenge.startAt.loe(now))
          .and(challenge.endAt.isNull().or(challenge.endAt.goe(now)));
      case "ended" -> endedCond(now);
      default -> null;
    };
  }

  /**
   * 참여자 1명 이하인 종료방 숨김 = NOT(종료됨 AND 페이서 없음 AND 멤버수<=1).
   * 페이서가 붙은 1인 레이스는 시작해도 지우지 않는 정상 레이스라(ChallengeLifecycleService.deleteIfSolo)
   * 끝난 뒤에도 숨기지 않는다.
   */
  private static BooleanExpression notSoloEnded(OffsetDateTime now) {
    return endedCond(now)
        .and(challenge.pacerPaceSec.isNull())
        .and(memberCount().loe(1L))
        .not();
  }

  /** 레이스의 현재 참가자 수(서브쿼리). */
  private static NumberExpression<Long> memberCount() {
    return Expressions.asNumber(
        JPAExpressions.select(member.count())
            .from(member)
            .where(member.challenge.id.eq(challenge.id)));
  }

  /**
   * 공개 목록의 언어 필터 — 화면 언어의 레이스. 스페인어·일본어·중국어는 아직 레이스가 적어
   * 영어 레이스(글로벌 온램프 포함)도 함께 보여 준다. 한국어·영어는 그 언어만.
   */
  static List<String> listedLanguages(String lang) {
    return switch (lang) {
      case "es", "ja", "zh" -> List.of(lang, "en");
      default -> List.of(lang);
    };
  }

  /**
   * 탭별 정렬의 단일 출처. 종료탭은 종료일 내림차순(공통).
   * active탭은 예정(0)→진행중(1) 버킷 후 — 공개·내 레이스는 시작일 오름차순
   * ({@code recentFirst=false}), 크루 홈/전체보기는 최근 시작 순({@code recentFirst=true}).
   */
  private static com.querydsl.core.types.OrderSpecifier<?>[] orderBy(
      String phase, OffsetDateTime now, boolean recentFirst) {
    if ("ended".equals(phase)) {
      return new com.querydsl.core.types.OrderSpecifier<?>[] {
          challenge.endAt.desc().nullsLast(),
          challenge.id.desc()
      };
    }
    var bucket = new CaseBuilder()
        .when(challenge.startAt.gt(now)).then(0)
        .otherwise(1);
    return new com.querydsl.core.types.OrderSpecifier<?>[] {
        bucket.asc(),
        recentFirst ? challenge.startAt.desc() : challenge.startAt.asc(),
        recentFirst ? challenge.id.desc() : challenge.id.asc()
    };
  }
}
