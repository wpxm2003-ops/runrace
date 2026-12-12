package com.runrace.backend.training.dto;

/** Only the changes the owner sees in the sharing preview. */
public record NsmSharedReportResponse(int paceChangeSec, int vdotChangeTenths) {}
