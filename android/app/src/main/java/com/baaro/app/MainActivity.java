package com.baaro.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;

import com.baaro.nearby.NearbyChatPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * Canal historique : utilisé par le serveur tant que l'app n'a pas
     * synchronisé le son choisi. Même id que ANDROID_CHANNEL_ID dans
     * src/lib/pushNotifications.js et FCM_ANDROID_CHANNEL_ID côté serveur.
     */
    private static final String LEGACY_CHANNEL_ID = "baaro_notifications_v2";

    /**
     * Android 8+ : le son appartient au canal et ne peut plus changer après
     * sa création. Un canal par son : baaro_notifications_v3_<son>, plus un
     * canal muet. Ces ids et ces noms de fichiers (res/raw/<son>.wav) doivent
     * rester identiques à src/lib/notificationSounds.js et
     * api/_lib/push-sounds.js.
     */
    private static final String CHANNEL_PREFIX = "baaro_notifications_v3_";
    private static final String SILENT_CHANNEL_ID = CHANNEL_PREFIX + "silent";

    private static final String[][] SOUND_CHANNELS = {
        { "baaro_pulse", "Baaro Pulse" },
        { "sahel_beat", "Sahel Beat" },
        { "nko_glow", "N'Ko Glow" },
        { "market_hustle", "Market Hustle" },
        { "live_drop", "Live Drop" },
        { "creator_rise", "Creator Rise" },
        { "baaro_signature", "Baaro Signature" },
    };

    private static final String PREFS_NAME = "baaro_native_prefs";
    private static final String KEY_LAST_VERSION_CODE = "last_version_code";

    /** Vrai quand l'app est à l'écran : l'appel est alors géré par l'interface web. */
    static volatile boolean visible = false;

    @Override
    public void onResume() {
        super.onResume();
        visible = true;
    }

    @Override
    public void onPause() {
        visible = false;
        super.onPause();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BaaroSmsPlugin.class);
        registerPlugin(BaaroUpdaterPlugin.class);
        registerPlugin(BaaroCastPlugin.class);
        registerPlugin(BaaroCallAudioPlugin.class);
        registerPlugin(BaaroCallPlugin.class);
        registerPlugin(NearbyChatPlugin.class);
        super.onCreate(savedInstanceState);
        createBaaroNotificationChannels();
        clearWebCachesIfVersionChanged();
    }

    /**
     * Après une mise à jour APK, le WebView et le Cache API peuvent encore
     * servir l'ancien JS/CSS. On purge uniquement les caches web quand le
     * versionCode change — sans toucher aux données utilisateur.
     */
    private void clearWebCachesIfVersionChanged() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            long currentCode = Build.VERSION.SDK_INT >= 28
                ? info.getLongVersionCode()
                : info.versionCode;

            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            long lastCode = prefs.getLong(KEY_LAST_VERSION_CODE, -1L);

            if (lastCode == currentCode) {
                return;
            }

            // Cache HTTP / disque du WebView
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                webView.clearCache(true);
                webView.clearHistory();
            }

            // Cookies de la WebView (pas les tokens app stockés ailleurs)
            try {
                android.webkit.CookieManager cookieManager =
                    android.webkit.CookieManager.getInstance();
                cookieManager.removeAllCookies(null);
                cookieManager.flush();
            } catch (Exception ignored) {
                // ignore
            }

            prefs.edit().putLong(KEY_LAST_VERSION_CODE, currentCode).apply();

            android.util.Log.i(
                "BAARO",
                "Caches WebView purgés après passage versionCode "
                    + lastCode + " -> " + currentCode
            );
        } catch (Exception error) {
            android.util.Log.w("BAARO", "Purge cache WebView impossible", error);
        }
    }

    private void createBaaroNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }

        NotificationManager manager =
            getSystemService(NotificationManager.class);

        if (manager == null) {
            return;
        }

        AudioAttributes audioAttributes =
            new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        // Canal historique (son baaro_pulse).
        createSoundChannel(
            manager,
            audioAttributes,
            LEGACY_CHANNEL_ID,
            "Notifications BAARO",
            "baaro_pulse"
        );

        // Canal réservé aux appels entrants.
        // Créé nativement pour rester disponible même lorsque l'app est fermée.
        createIncomingCallChannel(manager);

        // Un canal par son.
        for (String[] sound : SOUND_CHANNELS) {
            createSoundChannel(
                manager,
                audioAttributes,
                CHANNEL_PREFIX + sound[0],
                "Notifications BAARO — " + sound[1],
                sound[0]
            );
        }

        // Canal muet : aucun son, aucune vibration.
        // Ne pas recréer un canal existant : Android conserve les choix de
        // l'utilisateur dans les réglages système.
        if (manager.getNotificationChannel(SILENT_CHANNEL_ID) == null) {
            NotificationChannel silent = new NotificationChannel(
                SILENT_CHANNEL_ID,
                "Notifications BAARO — Silencieux",
                NotificationManager.IMPORTANCE_LOW
            );

            silent.setDescription("Notifications sans son");
            silent.setSound(null, null);
            silent.enableVibration(false);

            manager.createNotificationChannel(silent);
        }
    }


    private void createIncomingCallChannel(NotificationManager manager) {
        final String channelId = "baaro_calls_v1";

        // Android conserve les réglages d'un canal déjà créé.
        if (manager.getNotificationChannel(channelId) != null) {
            return;
        }

        int rawId = getResources().getIdentifier(
            "baaro_pulse",
            "raw",
            getPackageName()
        );

        Uri soundUri = rawId == 0
            ? null
            : Uri.parse(
                "android.resource://" + getPackageName() + "/raw/baaro_pulse"
            );

        AudioAttributes callAudio = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        NotificationChannel channel = new NotificationChannel(
            channelId,
            "Appels BAARO",
            NotificationManager.IMPORTANCE_MAX
        );

        channel.setDescription("Appels vocaux et vidéo entrants");
        channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 500, 300, 500, 300, 900 });
        channel.enableLights(true);
        channel.setShowBadge(true);

        if (soundUri != null) {
            channel.setSound(soundUri, callAudio);
        }

        manager.createNotificationChannel(channel);
    }

    private void createSoundChannel(
        NotificationManager manager,
        AudioAttributes audioAttributes,
        String channelId,
        String channelName,
        String rawResourceName
    ) {
        // Ne pas recréer le canal s'il existe déjà :
        // Android conserve les préférences de l'utilisateur.
        if (manager.getNotificationChannel(channelId) != null) {
            return;
        }

        int rawId = getResources().getIdentifier(
            rawResourceName,
            "raw",
            getPackageName()
        );

        if (rawId == 0) {
            // Fichier son absent de res/raw : on n'invente pas de canal sans son.
            return;
        }

        Uri soundUri = Uri.parse(
            "android.resource://" + getPackageName() + "/raw/" + rawResourceName
        );

        NotificationChannel channel = new NotificationChannel(
            channelId,
            channelName,
            NotificationManager.IMPORTANCE_HIGH
        );

        channel.setDescription(
            "Messages, alertes et notifications de BAARO"
        );

        channel.setSound(soundUri, audioAttributes);
        channel.enableVibration(true);

        manager.createNotificationChannel(channel);
    }
}
