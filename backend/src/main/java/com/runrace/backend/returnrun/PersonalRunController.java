package com.runrace.backend.returnrun;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.returnrun.PersonalRunService.Overview;
import com.runrace.backend.returnrun.PersonalRunService.PlanRequest;
import com.runrace.backend.returnrun.PersonalRunning.Badge;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/personal-running")
public class PersonalRunController {
  private final PersonalRunService service;

  @GetMapping
  public ResponseEntity<Overview> get(AuthPrincipal principal,
                                     @RequestParam(defaultValue = "FULL") PersonalRunService.View view) {
    return privateResponse(service.get(principal.userId(), view));
  }

  @PostMapping("/restart")
  public ResponseEntity<Overview> restart(AuthPrincipal principal) {
    return privateResponse(service.restart(principal.userId()));
  }

  @PostMapping("/badges/{workoutId}")
  public ResponseEntity<List<Badge>> claim(AuthPrincipal principal, @PathVariable long workoutId,
                                          @RequestParam(defaultValue = "false") boolean receipt) {
    return privateResponse(service.claim(principal.userId(), workoutId, receipt));
  }

  @PostMapping("/badges/{workoutId}/acknowledge")
  public ResponseEntity<Void> acknowledge(AuthPrincipal principal, @PathVariable long workoutId) {
    service.acknowledgeBadges(principal.userId(), workoutId);
    return ResponseEntity.noContent().build();
  }

  @PutMapping("/plan")
  public ResponseEntity<Overview> savePlan(AuthPrincipal principal, @RequestBody PlanRequest request) {
    return privateResponse(service.savePlan(principal.userId(), request));
  }

  @PostMapping("/plan/{revision}/cancel")
  public ResponseEntity<Overview> cancelPlan(AuthPrincipal principal, @PathVariable UUID revision) {
    return privateResponse(service.cancelPlan(principal.userId(), revision));
  }

  private static <T> ResponseEntity<T> privateResponse(T result) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate()).body(result);
  }
}
