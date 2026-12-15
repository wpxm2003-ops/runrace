package com.runrace.backend.workout.controller;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.workout.service.WorkoutExplorationService;
import com.runrace.backend.workout.service.WorkoutExplorationService.Exploration;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequiredArgsConstructor
public class WorkoutExplorationController {
  private final WorkoutExplorationService exploration;

  @GetMapping("/api/workouts/exploration")
  public ResponseEntity<Exploration> get(AuthPrincipal principal,
      @RequestParam(required = false) Long workoutId,
      @RequestParam(defaultValue = "false") boolean summary) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore())
        .body(exploration.forUser(principal.userId(), workoutId, summary));
  }
}
