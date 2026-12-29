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
import androidx.core.app.Person;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Collections;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/** Affiche l'écran d'appel entrant quand BAARO est fermé ou en arrière-plan. */
public class BaaroMessagingService extends MessagingService {
    static final int INCOMING_ID = 4101;
    /** Seul canal d'appel : créé au démarrage par MainActivity, ou ici en secours. */
    static final String CHANNEL = "baaro_calls_v2";
    private static final String LEGACY_CHANNEL = "baaro_calls_v1";
    /** Appel qui sonne actuellement ; null si inconnu (processus redémarré). */
    private static volatile String ringingCallId;
    /** Appels annulés : un push « appel entrant » arrivé en retard ne doit plus sonner. */
    private static final Set<String> cancelled = Collections.synchronizedSet(new HashSet<>());

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String callId = data.get("call_id");
        if ("call_cancelled".equals(data.get("kind"))) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            // Une annulation tardive ne doit pas couper la sonnerie d'un appel plus récent.
            String ringing = ringingCallId;
            if (nm != null && (callId == null || ringing == null || ringing.equals(callId))) {
                nm.cancel(INCOMING_ID);
            }
            // L'appelant a raccroché : l'écran plein format ne doit plus proposer « Accepter ».
            IncomingCallActivity.dismiss(callId);
            if (callId != null && !callId.isEmpty()) cancelled.add(callId);
            return;
        }
        if ("incoming_call".equals(data.get("kind")) && callId != null && cancelled.contains(callId)) return;
        if (!"incoming_call".equals(data.get("kind")) || callId == null || callId.isEmpty() || MainActivity.visible
            || BaaroCallService.isDirectCall()) { // occupé : l'interface web refuse l'appel
            super.onMessageReceived(message);
            return;
        }
        showIncoming(callId, data.get("caller_name"), "video".equals(data.get("call_type")));
    }

    /**
     * Crée le canal des appels (sonnerie du téléphone) et supprime l'ancien
     * « baaro_calls_v1 » : sans cela, les réglages Android affichaient deux
     * canaux « Appels BAARO ». Un canal existant garde les choix de l'utilisateur.
     */
    static void ensureCallChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < 26 || manager == null) return;
        if (manager.getNotificationChannel(LEGACY_CHANNEL) != null) {
            manager.deleteNotificationChannel(LEGACY_CHANNEL);
        }
        if (manager.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel channel =
            new NotificationChannel(CHANNEL, "Appels BAARO", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Appels vocaux et vidéo entrants");
        channel.setSound(
            android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE),
            new android.media.AudioAttributes.Builder()
                .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 700, 400, 700 });
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    private void showIncoming(String callId, String name, boolean video) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        ensureCallChannel(manager);
        ringingCallId = callId;
        String caller = name == null || name.isEmpty() ? "BAARO" : name;
        PendingIntent screen = intent(1, callId, caller, video, null);
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(
                new Person.Builder().setName(caller).setImportant(true).build(),
                intent(2, callId, caller, video, "reject"),
                intent(3, callId, caller, video, "accept")))
            .setContentText(video ? "Appel vidéo entrant" : "Appel vocal entrant")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(true)
            .setTimeoutAfter(45_000)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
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
