package com.runrace.backend.upload;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.crew.repository.CrewRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;

/**
 * S3Client는 생성자 안에서 직접 만들어져(DI 아님) Mockito로 주입할 수 없다 —
 * ReflectionTestUtils로 실제 인스턴스를 목으로 바꿔치기한다.
 */
@ExtendWith(MockitoExtension.class)
class ImageUploadServiceTest {

  @Mock WorkoutSessionRepository workoutSessionRepository;
  @Mock CrewRepository crewRepository;

  private final S3Client s3Client = mock(S3Client.class);
  private ImageUploadService service;

  private static final String BUCKET = "test-bucket";
  private static final String REGION = "ap-northeast-2";
  private static final String URL =
      "https://" + BUCKET + ".s3." + REGION + ".amazonaws.com/uploads/abc-123.jpg";

  @BeforeEach
  void setUp() {
    service = new ImageUploadService(
        "fake-access-key", "fake-secret-key", REGION, BUCKET, BUCKET,
        workoutSessionRepository, crewRepository);
    ReflectionTestUtils.setField(service, "s3", s3Client);
  }

  @Test void 다른_운동이_아직_참조중이면_S3에서_지우지_않는다() {
    when(workoutSessionRepository.existsByImageUrl(URL)).thenReturn(true);

    service.delete(URL);

    verify(s3Client, never()).deleteObject(any(DeleteObjectRequest.class));
  }

  @Test void 다른_크루가_아직_참조중이면_S3에서_지우지_않는다() {
    when(workoutSessionRepository.existsByImageUrl(URL)).thenReturn(false);
    when(crewRepository.existsByImageUrlsJsonContaining(URL)).thenReturn(true);

    service.delete(URL);

    verify(s3Client, never()).deleteObject(any(DeleteObjectRequest.class));
  }

  @Test void 아무데도_참조가_없으면_S3에서_실제로_지운다() {
    when(workoutSessionRepository.existsByImageUrl(URL)).thenReturn(false);
    when(crewRepository.existsByImageUrlsJsonContaining(URL)).thenReturn(false);

    service.delete(URL);

    ArgumentCaptor<DeleteObjectRequest> captor = ArgumentCaptor.forClass(DeleteObjectRequest.class);
    verify(s3Client).deleteObject(captor.capture());
    assertEquals(BUCKET, captor.getValue().bucket());
    assertEquals("uploads/abc-123.jpg", captor.getValue().key());
  }

  @Test void 우리_버킷_URL이_아니면_참조검사도_없이_건너뛴다() {
    service.delete("https://evil.example.com/steal.jpg");

    verifyNoInteractions(workoutSessionRepository, crewRepository, s3Client);
  }

  @Test void null이거나_빈문자열이면_아무_동작도_안한다() {
    service.delete(null);
    service.delete("");
    service.delete("   ");

    verifyNoInteractions(workoutSessionRepository, crewRepository, s3Client);
  }

  // ── 업로드 검증(validate) ─────────────────────────────────────────

  private static MockMultipartFile file(String name, String type, int size) {
    return new MockMultipartFile("file", name, type, new byte[size]);
  }

  private String validateCode(MockMultipartFile f, long max) {
    return assertThrows(ApiException.class, () -> service.validate(f, max, true)).code();
  }

  @Test void 검증_정상_이미지는_통과() {
    service.validate(file("a.JPG", "image/jpeg", 10), 100, true);
    service.validate(file("b.webp", "image/webp", 10), 100, true);
    service.validate(file("c.gif", "image/gif", 10), 100, true);
  }

  @Test void 검증_빈_파일은_file_empty() {
    assertEquals("file_empty", validateCode(file("a.jpg", "image/jpeg", 0), 100));
  }

  @Test void 검증_한도_초과는_upload_too_large() {
    assertEquals("upload_too_large", validateCode(file("a.jpg", "image/jpeg", 101), 100));
  }

  @Test void 검증_이미지가_아닌_형식은_upload_invalid_type() {
    assertEquals("upload_invalid_type", validateCode(file("a.html", "text/html", 10), 100));
    assertEquals("upload_invalid_type", validateCode(file("a.jpg", "text/html", 10), 100));
    assertEquals("upload_invalid_type", validateCode(file("a.svg", "image/jpeg", 10), 100));
    assertEquals("upload_invalid_type", validateCode(file("a.jpg", null, 10), 100));
  }

  @Test void 검증_형식을_묻지_않으면_HEIC도_통과() {
    service.validate(file("IMG_0001.HEIC", "image/heic", 10), 100, false);
  }
}
