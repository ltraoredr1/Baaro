package com.baaro.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/** Affiche l'écran d'appel entrant quand BAARO est fermé ou en arrière-plan. */
public class BaaroMessagingService extends MessagingService {
    static final int INCOMING_ID = 4101;
    private static final String CHANNEL = "baaro_calls_v1";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String callId = data.get("call_id");
        if (!"incoming_call".equals(data.get("kind")) || callId == null || callId.isEmpty() || MainActivity.visible) {
            super.onMessageReceived(message);
            return;
        }
        showIncoming(callId, data.get("caller_name"), "video".equals(data.get("call_type")));
    }

    private void showIncoming(String callId, String name, boolean video) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL) == null) {
            manager.createNotificationChannel(
                new NotificationChannel(CHANNEL, "Appels BAARO", NotificationManager.IMPORTANCE_HIGH));
        }
        String caller = name == null || name.isEmpty() ? "BAARO" : name;
        PendingIntent screen = intent(1, callId, caller, video, null);
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(caller)
            .setContentText(video ? "Appel vidéo entrant" : "Appel vocal entrant")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(true)
            .setTimeoutAfter(45_000)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
            .addAction(0, "Refuser", intent(2, callId, caller, video, "reject"))
            .addAction(0, "Accepter", intent(3, callId, caller, video, "accept"))
            .build();
        notification.flags |= Notification.FLAG_INSISTENT; // sonne en boucle
        manager.notify(INCOMING_ID, notification);
    }

    private PendingIntent intent(int code, String callId, String name, boolean video, String action) {
        Intent intent = new Intent(this, IncomingCallActivity.class)
            .putExtra("callId", callId)
            .putExtra("name", name)
            .putExtra("video", video)
            .putExtra("action", action)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, code, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
