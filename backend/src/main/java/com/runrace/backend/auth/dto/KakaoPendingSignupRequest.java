package com.runrace.backend.auth.dto;

/** 카카오 같은 이메일 안내(409)에서 받은 보류 가입 토큰으로 "새 계정으로 시작"·"원래 방법으로" 처리. */
public record KakaoPendingSignupRequest(String pendingSignupToken) {}
