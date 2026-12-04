package com.runrace.backend.workout.domain;

/**
 * 운동 기록의 종류.
 *
 * <ul>
 *   <li>{@link #GPS}: 앱이 실시간으로 추적한 야외 러닝. 경로가 있다.
 *   <li>{@link #INDOOR}: 사용자가 직접 입력한 실내 러닝(러닝머신). 경로가 없다.
 *   <li>{@link #IMPORTED}: Health Connect 같은 외부 건강 허브에서 가져온 러닝. 경로가 없고,
 *       출처는 {@code WorkoutSession#externalSource}·{@code externalApp}에 남는다.
 * </ul>
 */
public enum WorkoutType {
    GPS,
    INDOOR,
    IMPORTED
}
