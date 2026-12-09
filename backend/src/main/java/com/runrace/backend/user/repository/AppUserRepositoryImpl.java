package com.runrace.backend.user.repository;

import com.runrace.backend.user.domain.QAppUser;
import com.querydsl.core.Tuple;
import com.querydsl.jpa.impl.JPAQueryFactory;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;

@RequiredArgsConstructor
public class AppUserRepositoryImpl implements AppUserRepositoryCustom {

  private static final QAppUser appUser = QAppUser.appUser;

  private final JPAQueryFactory query;

  @Override
  public Optional<Boolean> findPushEnabledById(UUID id) {
    return Optional.ofNullable(
        query.select(appUser.pushEnabled)
            .from(appUser)
            .where(appUser.id.eq(id))
            .fetchOne());
  }

  @Override
  public Optional<PushRecipient> findPushRecipient(UUID id) {
    Tuple row = query.select(appUser.pushEnabled, appUser.langCd, appUser.distanceUnit)
        .from(appUser)
        .where(appUser.id.eq(id))
        .fetchOne();
    if (row == null) return Optional.empty();
    return Optional.of(new PushRecipient(
        Boolean.TRUE.equals(row.get(appUser.pushEnabled)), row.get(appUser.langCd),
        row.get(appUser.distanceUnit)));
  }
}
