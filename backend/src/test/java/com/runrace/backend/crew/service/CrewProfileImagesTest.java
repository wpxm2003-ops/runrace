package com.runrace.backend.crew.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.crew.domain.Crew;
import com.runrace.backend.upload.ImageUploadService;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
class CrewProfileImagesTest {

  private static final String OURS = "https://bucket.s3.ap-northeast-2.amazonaws.com/uploads/";

  @Mock ImageUploadService imageUploadService;
  private CrewProfileImages images;

  @BeforeEach
  void setUp() {
    images = new CrewProfileImages(imageUploadService, JsonMapper.builder().build());
    lenient().when(imageUploadService.isStoredUrl(anyString()))
        .thenAnswer(inv -> inv.<String>getArgument(0).startsWith(OURS));
  }

  private static Crew crew(String imageUrl, String imageUrlsJson) {
    return Crew.builder().id(1L).imageUrl(imageUrl).imageUrlsJson(imageUrlsJson).build();
  }

  /** 저장값에 우리 버킷이 아닌 URL이 섞여도 읽기는 실패하지 않고 그 값만 건너뛴다. */
  @Test
  void readingSkipsForeignUrlsInsteadOfThrowing() {
    Crew c = crew(OURS + "a.jpg",
        "[\"" + OURS + "a.jpg\", \"https://elsewhere.com/x.jpg\", \"" + OURS + "a.jpg\", \"\"]");

    assertEquals(List.of(OURS + "a.jpg"), images.from(c));
  }

  @Test
  void readingFallsBackToSingleImageWhenJsonIsMissingOrBroken() {
    assertEquals(List.of(OURS + "b.jpg"), images.from(crew(OURS + "b.jpg", null)));
    assertEquals(List.of(OURS + "b.jpg"), images.from(crew(OURS + "b.jpg", "{not json")));
    assertEquals(List.of(), images.from(crew(null, null)));
  }

  /** 쓰기 경로는 여전히 외부 URL을 거절한다. */
  @Test
  void writingStillRejectsForeignUrls() {
    ApiException ex = assertThrows(ApiException.class,
        () -> images.validate(List.of("https://elsewhere.com/x.jpg"), null, 4));
    assertEquals("invalid_image_url", ex.code());
  }
}
