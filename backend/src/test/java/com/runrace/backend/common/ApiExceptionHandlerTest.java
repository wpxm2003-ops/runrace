package com.runrace.backend.common;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.verifyNoInteractions;

import com.runrace.backend.observability.service.ErrorLogService;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.support.MissingServletRequestPartException;

/** Spring MVC 요청 단계 거절은 4xx로 응답하고 error_log(내부 결함)에 남기지 않는다. */
@ExtendWith(MockitoExtension.class)
class ApiExceptionHandlerTest {

  @Mock ErrorLogService errorLogService;
  @InjectMocks ApiExceptionHandler handler;

  @Test
  void uploadOverMultipartLimitIs413UploadTooLarge() {
    var res = handler.handleUploadTooLarge(new MaxUploadSizeExceededException(10));
    assertEquals(HttpStatus.PAYLOAD_TOO_LARGE, res.getStatusCode());
    assertEquals("upload_too_large", res.getBody().error());
    verifyNoInteractions(errorLogService);
  }

  @Test
  void missingParameterOrPartIs400() {
    var param = handler.handleMissingParameter(
        new MissingServletRequestParameterException("page", "int"));
    var part = handler.handleMissingParameter(new MissingServletRequestPartException("file"));
    assertEquals(HttpStatus.BAD_REQUEST, param.getStatusCode());
    assertEquals("missing_parameter", param.getBody().error());
    assertEquals("missing_parameter", part.getBody().error());
    verifyNoInteractions(errorLogService);
  }

  @Test
  void wrongMethodAndMediaTypeAre405And415() {
    var method = handler.handleMethodNotSupported(
        new HttpRequestMethodNotSupportedException("PATCH", List.of("GET")));
    var media = handler.handleMediaTypeNotSupported(
        new HttpMediaTypeNotSupportedException("text/plain"));
    assertEquals(HttpStatus.METHOD_NOT_ALLOWED, method.getStatusCode());
    assertEquals(HttpStatus.UNSUPPORTED_MEDIA_TYPE, media.getStatusCode());
    verifyNoInteractions(errorLogService);
  }
}
