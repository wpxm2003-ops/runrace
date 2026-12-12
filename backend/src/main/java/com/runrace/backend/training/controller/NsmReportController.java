package com.runrace.backend.training.controller;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.training.dto.NsmBlockReportResponse;
import com.runrace.backend.training.dto.NsmMyReportResponse;
import com.runrace.backend.training.dto.NsmSharedReportResponse;
import com.runrace.backend.training.service.NsmReportService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(NsmReportController.PATH)
@RequiredArgsConstructor
public class NsmReportController {

  public static final String PATH = "/api/training-plan/report";
  public static final String LOOKUP_PATH = PATH + "/shared";

  private final NsmReportService reports;

  @GetMapping
  public NsmMyReportResponse myReport(AuthPrincipal principal) {
    return reports.myReport(principal.userId());
  }

  @GetMapping("/block")
  public NsmBlockReportResponse blockReport(AuthPrincipal principal, @RequestParam("id") long id) {
    return reports.blockReport(principal.userId(), id);
  }

  @PostMapping("/share")
  public ShareLink issue(AuthPrincipal principal, @RequestParam("id") long id,
      @RequestBody ShareConfirmation body) {
    if (body.paceChangeSec() == null || body.vdotChangeTenths() == null) {
      throw ApiException.badRequest("report_confirmation_required");
    }
    var confirmed = new NsmSharedReportResponse(body.paceChangeSec(), body.vdotChangeTenths());
    return new ShareLink(reports.issueShare(principal.userId(), id, confirmed));
  }

  @PostMapping("/revoke")
  public ResponseEntity<Void> revoke(AuthPrincipal principal, @RequestParam("id") long id) {
    reports.revokeShare(principal.userId(), id);
    return ResponseEntity.noContent().build();
  }

  // The fragment from the share URL travels in the request body, outside URLs and referrers.
  @PostMapping("/shared")
  public NsmSharedReportResponse lookup(@RequestBody ShareLink body) {
    return reports.sharedReport(body.token());
  }

  record ShareLink(String token) {}
  record ShareConfirmation(Integer paceChangeSec, Integer vdotChangeTenths) {}
}
