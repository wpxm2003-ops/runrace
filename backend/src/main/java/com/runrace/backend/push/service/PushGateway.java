package com.runrace.backend.push.service;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingException;
import com.google.firebase.messaging.Message;
import org.springframework.stereotype.Component;

@Component
public class PushGateway {
  public boolean available() {
    return !FirebaseApp.getApps().isEmpty();
  }

  public void send(Message message) throws FirebaseMessagingException {
    FirebaseMessaging.getInstance().send(message);
  }
}
