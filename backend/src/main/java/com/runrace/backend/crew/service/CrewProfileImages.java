package com.runrace.backend.crew.service;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.crew.domain.Crew;
import com.runrace.backend.upload.ImageUploadService;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** 크루 프로필 이미지의 URL 검증과 JSON 표현을 한곳에서 관리한다. */
@Component
@RequiredArgsConstructor
class CrewProfileImages {
  private static final Logger log = LoggerFactory.getLogger(CrewProfileImages.class);

  private final ImageUploadService imageUploadService;
  private final ObjectMapper objectMapper;

  List<String> validate(List<String> rawImageUrls, String fallbackImageUrl, int maxImages) {
    List<String> rawList = rawImageUrls != null
        ? rawImageUrls
        : (fallbackImageUrl == null ? List.of() : List.of(fallbackImageUrl));
    List<String> urls = new ArrayList<>();
    for (String raw : rawList) {
      String url = validateUrl(raw);
      if (url == null || urls.contains(url)) continue;
      urls.add(url);
      if (urls.size() > maxImages) throw ApiException.badRequest("too_many_images");
    }
    return urls;
  }

  /**
   * 저장된 이미지 목록을 읽는다. 쓰기 경로({@link #validate})와 달리 던지지 않는다 — 버킷 이전이나
   * 수기 수정으로 저장값에 우리 URL이 아닌 값이 섞여도 크루 상세·수정·삭제가 막히지 않게, 그런 값은
   * 건너뛴다(정리 대상에서도 빠져 외부 객체를 지우려 하지 않는다). JSON이 깨졌으면 단일 image_url로
   * 대신한다.
   */
  List<String> from(Crew crew) {
    String json = crew.getImageUrlsJson();
    List<String> stored = null;
    if (json != null && !json.isBlank()) {
      try {
        stored = objectMapper.readValue(
            json, objectMapper.getTypeFactory().constructCollectionType(List.class, String.class));
      } catch (JacksonException e) {
        log.warn("크루 이미지 목록 해석 실패, 대표 이미지로 대신함: crewId={}", crew.getId(), e);
      }
    }
    if (stored == null) {
      stored = crew.getImageUrl() == null ? List.of() : List.of(crew.getImageUrl());
    }
    List<String> urls = new ArrayList<>();
    for (String raw : stored) {
      if (raw == null || raw.isBlank()) continue;
      String url = raw.trim();
      if (!imageUploadService.isStoredUrl(url) || urls.contains(url)) continue;
      urls.add(url);
    }
    return urls;
  }

  String toJson(List<String> imageUrls) {
    if (imageUrls == null || imageUrls.isEmpty()) return null;
    try {
      return objectMapper.writeValueAsString(imageUrls);
    } catch (JacksonException e) {
      throw new IllegalStateException("crew_image_urls_encode_failed", e);
    }
  }

  private String validateUrl(String raw) {
    if (raw == null || raw.isBlank()) return null;
    String url = raw.trim();
    if (!imageUploadService.isStoredUrl(url)) throw ApiException.badRequest("invalid_image_url");
    return url;
  }
}
