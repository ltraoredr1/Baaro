package com.baaro.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;

/** Service de premier plan : garde le micro actif quand l'app passe en arrière-plan. */
public class BaaroCallService extends Service {
    private static final String CHANNEL = "baaro_call_ongoing";
    private static final String ACTION_HANGUP = "com.baaro.app.HANGUP";
    private static final long MAX_PROXIMITY_MS = 4L * 60L * 60L * 1000L;

    private static BaaroCallService running;
    private static boolean speakerOn;
    private static volatile String peerName;
    private static volatile long connectedAt;
    private PowerManager.WakeLock proximity;
    private boolean videoCall;
    private boolean directCall;

    /** Appel 1:1 en cours (les salons vocaux de groupe ne comptent pas). */
    static boolean isDirectCall() {
        return running != null && running.directCall;
    }

    static boolean isDirectVideoCall() {
        return isDirectCall() && running.videoCall;
    }

    /** Haut-parleur actif : l'écran ne doit plus s'éteindre près de l'oreille. */
    static void setSpeaker(boolean enabled) {
        speakerOn = enabled;
        if (running != null) running.updateProximity();
    }

    private void updateProximity() {
        boolean wanted = !videoCall && !speakerOn;
        if (!wanted) {
            releaseProximity();
            return;
        }
        if (proximity == null) {
            PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
            if (power == null || !power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return;
            proximity = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "baaro:call-proximity");
            proximity.setReferenceCounted(false);
        }
        if (!proximity.isHeld()) proximity.acquire(MAX_PROXIMITY_MS);
    }

    private void releaseProximity() {
        if (proximity != null && proximity.isHeld()) proximity.release();
    }

    private Notification buildNotification() {
        PendingIntent open = PendingIntent.getActivity(this, 0,
            new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE);
        PendingIntent hangup = PendingIntent.getService(this, 1,
            new Intent(this, BaaroCallService.class).setAction(ACTION_HANGUP),
            PendingIntent.FLAG_IMMUTABLE);
        String name = peerName == null || peerName.isEmpty() ? "BAARO" : peerName;
        long since = connectedAt;
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle("Appel BAARO")
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(
                new Person.Builder().setName(name).setImportant(true).build(), hangup))
            .setContentText("Touche pour revenir à l'appel")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open);
        if (since > 0) builder.setWhen(since).setShowWhen(true).setUsesChronometer(true);
        else builder.setShowWhen(false);
        return builder.build();
    }

    /** Nom et état de l'appel : met la notification à jour sans relancer le service. */
    static void update(String name, boolean connected) {
        if (name != null) peerName = name;
        if (connected && connectedAt == 0) connectedAt = System.currentTimeMillis();
        BaaroCallService service = running;
        if (service == null) return;
        NotificationManager manager = (NotificationManager) service.getSystemService(NOTIFICATION_SERVICE);
        try {
            if (manager != null) manager.notify(4102, service.buildNotification());
        } catch (Exception error) {
            Log.w("BAARO", "Notification d'appel non mise à jour", error);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_HANGUP.equals(intent.getAction())) {
            BaaroCallPlugin.requestHangup();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            NotificationChannel ongoing =
                new NotificationChannel(CHANNEL, "Appel en cours", NotificationManager.IMPORTANCE_LOW);
            ongoing.setShowBadge(false);
            manager.createNotificationChannel(ongoing);
        }
        // Un salon de groupe est connecté dès son ouverture.
        if (intent != null && !intent.getBooleanExtra("direct", false) && connectedAt == 0) {
            connectedAt = System.currentTimeMillis();
        }
        Notification notification = buildNotification();
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                if (intent != null && intent.getBooleanExtra("video", false)
                    && ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                        == PackageManager.PERMISSION_GRANTED) {
                    type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                }
                startForeground(4102, notification, type);
            } else {
                startForeground(4102, notification);
            }
            videoCall = intent != null && intent.getBooleanExtra("video", false);
            directCall = intent != null && intent.getBooleanExtra("direct", false);
            running = this;
            updateProximity();
        } catch (Exception error) {
            Log.w("BAARO", "Service d'appel impossible", error);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        releaseProximity();
        if (running == this) running = null;
        peerName = null;
        connectedAt = 0;
        super.onDestroy();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
