package com.runrace.backend.upload;

import com.runrace.backend.auth.AuthPrincipal;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/**
 * 이미지 업로드(인증 필요). 세 엔드포인트 모두 같은 검증({@link ImageUploadService#validate})을 거치며
 * 크기 한도(공개·비공개 10MB, 피드백 첨부 5MB)와 형식 검사(피드백 첨부만)가 다르다.
 */
@RestController
@RequestMapping("/api/uploads")
public class ImageUploadController {

  private final ImageUploadService imageUploadService;

  public ImageUploadController(ImageUploadService imageUploadService) {
    this.imageUploadService = imageUploadService;
  }

  /** 이미지 업로드. 반환: { "url": "https://...s3...amazonaws.com/uploads/xxx.jpg" } */
  @PostMapping("/image")
  public ResponseEntity<ImageUploadResponse> upload(
      AuthPrincipal principal,
      @RequestParam("file") MultipartFile file) {
    imageUploadService.validate(file, ImageUploadService.IMAGE_MAX_BYTES, false);
    return ResponseEntity.ok(new ImageUploadResponse(imageUploadService.store(file)));
  }

  @PostMapping("/feedback-image")
  public ResponseEntity<ImageUploadResponse> uploadFeedbackImage(
      AuthPrincipal principal,
      @RequestParam("file") MultipartFile file) {
    imageUploadService.validate(file, ImageUploadService.FEEDBACK_IMAGE_MAX_BYTES, true);
    return ResponseEntity.ok(new ImageUploadResponse(imageUploadService.store(file)));
  }

  /**
   * 비공개 이미지 업로드 — 경품 이미지 등. 공개 URL이 아니라 객체 키만 반환한다.
   * 반환: { "key": "prizes/xxx.jpg" } — 이후 게이트 엔드포인트로만 열람 가능.
   */
  @PostMapping("/private-image")
  public ResponseEntity<PrivateImageResponse> uploadPrivate(
      AuthPrincipal principal,
      @RequestParam("file") MultipartFile file) {
    imageUploadService.validate(file, ImageUploadService.IMAGE_MAX_BYTES, false);
    return ResponseEntity.ok(new PrivateImageResponse(imageUploadService.storePrivate(file)));
  }

  public record ImageUploadResponse(String url) {}

  public record PrivateImageResponse(String key) {}
}
